/**
 * `Order.price(input)`: the Effect shell around the pure engine. It validates the
 * input shape, reads policy (`Pricing.Options`, `Taxes`) from the context, runs
 * `Engine.compute` and returns a `Priced`.
 */
import { DateTime, Effect, Schema, SchemaIssue } from "effect"
import * as Catalog from "../Catalog.js"
import * as Engine from "../Engine.js"
import { InvalidInput, issue } from "../Errors.js"
import { resolveCatalog } from "../internal/CatalogResolve.js"
import * as Pricing from "../Pricing.js"
import * as Rules from "../Rules.js"
import * as Taxes from "../Taxes.js"
import { Input } from "./Model.js"

export * from "./Model.js"

const format = SchemaIssue.makeFormatterStandardSchemaV1()

/** Every shape problem of `input`, as `InvalidInput` issues (`input.invalid`). */
const checkShape = (input: Input) =>
  Schema.decodeUnknownEffect(Schema.toType(Input))(input).pipe(
    Effect.mapError((e) =>
      new InvalidInput({
        issues: format(e.issue).issues.map((i) =>
          issue("input.invalid", (i.path ?? []).map((p) => (typeof p === "number" ? p : String(p))), i.message,
            "Check the input against Order.Input: money is bigint, counts are integers")
        )
      })
    )
  )

export const price = Effect.fn("Order.price")(function*(input: Input) {
  const options = yield* Pricing.Service
  const checked = yield* checkShape(input)
  const state = yield* Rules.Service
  const at = checked.at ?? (yield* DateTime.now)
  const who = {
    ...(checked.merchant === undefined ? {} : { merchant: checked.merchant }),
    ...(checked.channel === undefined ? {} : { channel: checked.channel }),
    ...(checked.customer === undefined ? {} : { customer: checked.customer }),
    at
  }
  const ids = [...new Set(checked.lines.flatMap((l) => (l.item === undefined ? [] : [l.item.id])))]
  const loadRules = state._tag === "none" ? Effect.succeed([])
    : state._tag === "provided" ? Effect.succeed(state.rules)
    : state.load({ merchant: checked.merchant, channel: checked.channel, customer: checked.customer, at })
  const [taxes, items, rules] = yield* Effect.all(
    [Taxes.resolve(who), Catalog.load({ ...who, ids, currency: checked.currency }), loadRules],
    { concurrency: "unbounded" }
  )
  const resolved = yield* Effect.fromResult(resolveCatalog(checked, items, options))
  const cat = resolved.catalog
  // Orders that touched no catalog fact stay byte-identical to the pure engine's result.
  const used = cat.provided || Object.keys(cat.lines).length > 0
  return yield* Effect.fromResult(Engine.compute(resolved.input, {
    options,
    taxes,
    rules: { rules, pricedAt: at, source: state._tag === "none" ? "none" : "provided" },
    ...(used ? { catalog: cat } : {})
  }))
})
