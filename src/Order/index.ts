/**
 * `Order.price(input)`: the Effect shell around the pure engine. It validates the
 * input shape, reads policy (`Pricing.Options`, `Taxes`) from the context, runs
 * `Engine.compute` and returns a `Priced`.
 */
import { DateTime, Effect, Schema, SchemaIssue } from "effect"
import * as Catalog from "../Catalog.js"
import type { Currency } from "../Currency.js"
import * as Engine from "../Engine.js"
import { InvalidInput, issue, type Issue } from "../Errors.js"
import * as Currencies from "../Currencies.js"
import * as FxRates from "../FxRates.js"
import { resolveCatalog } from "../internal/CatalogResolve.js"
import * as Fx from "../internal/Fx.js"
import * as Pricing from "../Pricing.js"
import * as Rules from "../Rules.js"
import * as Taxes from "../Taxes.js"
import { type Checked, Input } from "./Model.js"

export * from "./Model.js"
export * from "./Refund.js"
export * from "./Split.js"

const format = SchemaIssue.makeFormatterStandardSchemaV1()

/**
 * An optional field set to `undefined` (common in JavaScript and without `exactOptionalPropertyTypes`)
 * means "absent": drop such keys from plain objects, at any depth, before the shape check.
 */
const dropUndefined = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(dropUndefined)
  if (v === null || typeof v !== "object") return v
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return v
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, dropUndefined(x)]))
}

/** Every shape problem of `input`, as `InvalidInput` issues (`input.invalid`). */
const checkShape = (input: Input) =>
  Schema.decodeUnknownEffect(Schema.toType(Input))(dropUndefined(input)).pipe(
    Effect.mapError((e) =>
      new InvalidInput({
        issues: format(e.issue).issues.map((i) =>
          issue("input.invalid", (i.path ?? []).map((p) => (typeof p === "number" ? p : String(p))), i.message,
            "Check the input against Order.Input: money is bigint, counts are integers")
        )
      })
    )
  )

/** Ask `FxRates` once for every pair the order needs; pairs it has no rate for stay out of the map (the engine fails them `FxRateMissing`). */
const loadRates = (input: Input, currencies: ReadonlyArray<Currency>, source: FxRates.Source) => {
  const norm = Fx.normalize(input, currencies)
  if (norm._tag === "Failure") return Effect.succeed(new Map<string, FxRates.Rate>())
  return Effect.forEach(
    Fx.pairs(norm.success),
    (p) => Effect.map(source.rate(p.from, p.to), (rate) => [Fx.pairKey(p.from.code, p.to.code), rate] as const),
    { concurrency: "unbounded" }
  ).pipe(Effect.map((found) => new Map(found.flatMap(([k, r]) => (r ? [[k, r] as const] : [])))))
}

export const price = Effect.fn("Order.price")(function*(input: Input) {
  const options = yield* Pricing.Service
  const checked = yield* checkShape(input)
  const currencies = yield* Currencies.Service
  const fx = yield* FxRates.Service
  const state = yield* Rules.Service
  const at = checked.at ?? (yield* DateTime.now)
  // A JSON code ("SAR") is resolved here for the catalog; an unknown one is left for the engine to report.
  const currency = typeof checked.currency === "string"
    ? currencies.find((c) => c.code === checked.currency)
    : checked.currency
  const who = {
    ...(checked.merchant === undefined ? {} : { merchant: checked.merchant }),
    ...(checked.channel === undefined ? {} : { channel: checked.channel }),
    ...(checked.customer === undefined ? {} : { customer: checked.customer }),
    at
  }
  const ids = currency === undefined ? [] : [...new Set(checked.lines.flatMap((l) => (l.item === undefined ? [] : [l.item.id])))]
  const loadRules = state._tag === "none" ? Effect.succeed([])
    : state._tag === "provided" ? Effect.succeed(state.rules)
    : state.load({ merchant: checked.merchant, channel: checked.channel, customer: checked.customer, at })
  const [taxes, items, rules] = yield* Effect.all(
    [Taxes.resolve(who), Catalog.load({ ...who, ids, currency: currency ?? currencies[0]! }), loadRules],
    { concurrency: "unbounded" }
  )
  const resolved = currency === undefined
    ? { input: checked, catalog: undefined }
    : yield* Effect.fromResult(resolveCatalog({ ...checked, currency }, items, options))
  const cat = resolved.catalog
  // Orders that touched no catalog fact stay byte-identical to the pure engine's result.
  const used = cat !== undefined && (cat.provided || Object.keys(cat.lines).length > 0)
  const rates = yield* loadRates(resolved.input, currencies, fx)
  return yield* Effect.fromResult(Engine.compute(resolved.input, {
    options,
    taxes,
    rates,
    currencies,
    rules: { rules, pricedAt: at, source: state._tag === "none" ? "none" : "provided" },
    ...(used && cat !== undefined ? { catalog: cat } : {})
  }))
})

const failed = (issues: ReadonlyArray<Issue>): Checked => ({ ok: false, issues, available: [], explain: [] })

/**
 * The same resolution as `price` (catalog, rules, schedules, conditions), asked before checkout: which
 * manual rules staff could still apply (`available`), which rules matched but did not apply and why
 * (`explain`), and the input problems that would stop `price`. A rejected rule is data, never a failure;
 * an input problem, a rule conflict, a missing rate or a unit mismatch comes back as an issue. It fails
 * only when the deployment is wrong (`TaxesNotConfigured`) or a source is down.
 */
export const check = (input: Input) =>
  price(input).pipe(
    Effect.map((p): Checked => ({ ok: true, issues: [], available: p.available, explain: p.explain })),
    Effect.catchTags({
      InvalidInput: (e) => Effect.succeed(failed(e.issues)),
      RuleConflict: (e) => Effect.succeed(failed([issue("rule.conflict", [], e.message, e.fix)])),
      UnitMismatch: (e) => Effect.succeed(failed([issue("unit.mismatch", [...e.path], e.message, e.fix)])),
      FxRateMissing: (e) => Effect.succeed(failed([issue("fx.rateMissing", [...e.path], e.message, e.fix)]))
    })
  )
