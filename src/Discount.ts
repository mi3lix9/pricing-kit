/**
 * Discounts as JSON-safe data, defined once and referenced by value:
 *
 * ```ts
 * const lunch = Discount.percent({ id: "lunch", bps: 1250 })
 * const staff = Discount.amount({ id: "staff", amount: 500n, basis: "exclusive", per: "order" })
 * ```
 *
 * `basis` says what the amount means: `"exclusive"` is net of tax, `"inclusive"` is
 * the gross the customer sees. It is required, because 11.50 gross and 11.50 net
 * are different discounts. `per` is `"line"` (once per line), `"unit"` (per unit,
 * multiplied by the quantity before rounding) or `"order"`.
 */
import { Schema } from "effect"
import * as Rule from "./Rule.js"

export const Basis = Schema.Literals(["exclusive", "inclusive"])
export type Basis = typeof Basis.Type

export const Per = Schema.Literals(["line", "unit", "order"])
export type Per = typeof Per.Type

const common = {
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  /** Cap on the net amount this discount may take, in minor units. */
  maxNet: Schema.optionalKey(Schema.BigIntFromString),
  /** Order discounts only: the line ids it may touch. Absent = every line; `[]` = none. */
  eligible: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Set by the constructors: tells a discount from a charge in a `Rules` list. */
  kind: Schema.optionalKey(Schema.Literal("discount")),
  ...Rule.fields
}

export const Percent = Schema.Struct({ _tag: Schema.Literal("Percent"), ...common, bps: Schema.Int })
export const Amount = Schema.Struct({
  _tag: Schema.Literal("Amount"),
  ...common,
  amount: Schema.BigIntFromString,
  basis: Basis,
  per: Per
})
export const Discount = Schema.Union([Percent, Amount])
export type Discount = typeof Discount.Type
export type Percent = typeof Percent.Type
export type Amount = typeof Amount.Type

type Extras = { readonly name?: string; readonly maxNet?: bigint; readonly eligible?: ReadonlyArray<string> } & Rule.Extras

/** Percentage of the remaining base, in basis points (1250 = 12.5%). */
export const percent = (input: { readonly id: string; readonly bps: number } & Extras): Percent => ({ _tag: "Percent", kind: "discount", ...input })

/** Fixed amount in minor units. `per` defaults to `"line"` on a line and `"order"` on the order. */
export const amount = (
  input: { readonly id: string; readonly amount: bigint; readonly basis: Basis; readonly per?: Per } & Extras
): Amount => ({ _tag: "Amount", kind: "discount", per: "line", ...input })

/** A fixed amount taken off every unit. */
export const perUnit = (input: { readonly id: string; readonly amount: bigint; readonly basis: Basis } & Extras): Amount =>
  amount({ ...input, per: "unit" })
