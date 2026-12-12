/**
 * Charges (service, delivery, fees) as JSON-safe data. Like discounts they carry
 * a `basis` and a `per`; percentage charges choose what they are a percentage of
 * with `of`:
 *
 * | `of` | base |
 * |---|---|
 * | `"afterDiscounts"` (default) | the eligible merchandise after item and order discounts |
 * | `"beforeDiscounts"` | the original merchandise |
 * | `"afterItemCharges"` | order charges only: after discounts plus every item charge |
 * | `"afterCharges"` | after discounts plus every earlier charge (compounding) |
 *
 * An order charge must say how it is taxed: a `Tax` of its own, or `"proportional"`
 * to split it across the tax classes of the items.
 */
import { Schema } from "effect"
import { Basis, Per } from "./Discount.js"
import { Levy } from "./Levy.js"
import * as Rule from "./Rule.js"
import { Tax } from "./Tax.js"

export const Of = Schema.Literals(["afterDiscounts", "beforeDiscounts", "afterItemCharges", "afterCharges"])
export type Of = typeof Of.Type

const common = {
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  eligible: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Order charges only. */
  tax: Schema.optionalKey(Schema.Union([Tax, Schema.Literal("proportional")])),
  /** Order charges only: non-VAT taxes on the charge's net (`Levy`). With `"proportional"` they tax the whole charge. */
  levies: Schema.optionalKey(Schema.Array(Levy)),
  minNet: Schema.optionalKey(Schema.BigIntFromString),
  maxNet: Schema.optionalKey(Schema.BigIntFromString),
  /** Set by the constructors: tells a discount from a charge in a `Rules` list. */
  kind: Schema.optionalKey(Schema.Literal("charge")),
  ...Rule.fields
}

export const Percent = Schema.Struct({
  _tag: Schema.Literal("Percent"),
  ...common,
  bps: Schema.Int,
  of: Schema.optionalKey(Of)
})
export const Amount = Schema.Struct({
  _tag: Schema.Literal("Amount"),
  ...common,
  amount: Schema.BigIntFromString,
  basis: Basis,
  per: Per
})
export const Charge = Schema.Union([Percent, Amount])
export type Charge = typeof Charge.Type
export type Percent = typeof Percent.Type
export type Amount = typeof Amount.Type

type Extras = {
  readonly name?: string
  readonly eligible?: ReadonlyArray<string>
  readonly tax?: Tax | "proportional"
  readonly levies?: ReadonlyArray<Levy>
  readonly minNet?: bigint
  readonly maxNet?: bigint
} & Rule.Extras

export const percent = (input: { readonly id: string; readonly bps: number; readonly of?: Of } & Extras): Percent => ({
  _tag: "Percent",
  kind: "charge",
  ...input
})

/** Fixed amount in minor units. `per` defaults to `"line"` on a line and `"order"` on the order. */
export const amount = (
  input: { readonly id: string; readonly amount: bigint; readonly basis: Basis; readonly per?: Per } & Extras
): Amount => ({ _tag: "Amount", kind: "charge", per: "line", ...input })

/** A fixed amount per unit. */
export const perUnit = (input: { readonly id: string; readonly amount: bigint; readonly basis: Basis } & Extras): Amount =>
  amount({ ...input, per: "unit" })
