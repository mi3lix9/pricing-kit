/**
 * Non-VAT taxes (municipality, tourism, ...) stacked on a line or an order charge, as JSON-safe data.
 * VAT stays the line's `tax`; levies never enter the VAT breakdown or ZATCA invoices.
 *
 * Each levy is `bps` of the line's net (after item and order discounts, plus item charges). Levies do not
 * compound: none is taxed by another or by VAT. `basis` says whether the price already contains it:
 * `"inclusive"` levies are backed out of the price together with an inclusive VAT
 * (`net = price / (1 + sum of inclusive rates)`); `"additive"` ones are added on top of the net.
 * On an order charge, `basis` is not read: the charge's net is taxed.
 */
import { Schema } from "effect"
import { Match } from "./Match.js"

export const Basis = Schema.Literals(["additive", "inclusive"])
export type Basis = typeof Basis.Type

export const Levy = Schema.Struct({
  /** Names the levy's bucket in the result: same `id` and `bps` share one. */
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  /** Rate in basis points: 500 = 5%. Above 0. */
  bps: Schema.Int,
  basis: Basis,
  /** Only read on `Taxes.layer(taxes, levies)`: the lines the levy is added to (default: every line). */
  on: Schema.optionalKey(Match),
  exclude: Schema.optionalKey(Match)
})
export interface Levy extends Schema.Schema.Type<typeof Levy> {}

type Input = { readonly id: string; readonly bps: number; readonly name?: string; readonly on?: Match; readonly exclude?: Match }

/** Added on top of the net. */
export const additive = (input: Input): Levy => ({ ...input, basis: "additive" })
/** Already in the price: backed out of it together with an inclusive VAT. */
export const inclusive = (input: Input): Levy => ({ ...input, basis: "inclusive" })

export const key = (l: { readonly id: string; readonly bps: number }): string => `${l.id}:${l.bps}`
