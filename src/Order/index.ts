/**
 * `Order.price(input)`: the Effect shell around the pure engine. It validates the
 * input shape, reads policy (`Pricing.Options`, `Taxes`) from the context, runs
 * `Engine.compute` and returns a `Priced`.
 */
import { DateTime, Effect, Schema, SchemaIssue } from "effect"
import * as Engine from "../Engine.js"
import { InvalidInput, issue } from "../Errors.js"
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
  const taxes = yield* Taxes.Service
  const state = yield* Rules.Service
  const checked = yield* checkShape(input)
  const pricedAt = checked.at ?? (yield* DateTime.now)
  const rules = state._tag === "none" ? []
    : state._tag === "provided" ? state.rules
    : yield* state.load({ merchant: checked.merchant, channel: checked.channel, customer: checked.customer, at: pricedAt })
  return yield* Effect.fromResult(Engine.compute(checked, {
    options, taxes, rules: { rules, pricedAt, source: state._tag === "none" ? "none" : "provided" }
  }))
})

