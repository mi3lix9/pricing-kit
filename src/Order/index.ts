/**
 * `Order.price(input)`: the Effect shell around the pure engine. It validates the
 * input shape, reads policy (`Pricing.Options`, `Taxes`) from the context, runs
 * `Engine.compute` and returns a `Priced`.
 */
import { Effect, Schema, SchemaIssue } from "effect"
import type { Currency } from "../Currency.js"
import * as Engine from "../Engine.js"
import { InvalidInput, issue } from "../Errors.js"
import * as Currencies from "../Currencies.js"
import * as FxRates from "../FxRates.js"
import * as Fx from "../internal/Fx.js"
import * as Pricing from "../Pricing.js"
import * as Taxes from "../Taxes.js"
import { Input } from "./Model.js"

export * from "./Model.js"
export * from "./Refund.js"
export * from "./Split.js"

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
  const taxes = yield* Taxes.Service
  const currencies = yield* Currencies.Service
  const fx = yield* FxRates.Service
  const checked = yield* checkShape(input)
  const rates = yield* loadRates(checked, currencies, fx)
  return yield* Effect.fromResult(Engine.compute(checked, { options, taxes, rates, currencies }))
})

