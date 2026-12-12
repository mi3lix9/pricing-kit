/**
 * The seam between resolution and arithmetic. Resolvers (taxes today; catalog and
 * rules in later rounds) turn an `Order.Input` into a `ResolvedOrder`: every line
 * has its price, unit, tax and the adjustments attached to it, and nothing is left
 * to look up. `calculate` is pure arithmetic over this type.
 */
import type { Charge } from "../Charge.js"
import type { Currency } from "../Currency.js"
import type { Discount } from "../Discount.js"
import type { Levy } from "../Levy.js"
import type { Input } from "../Order/Model.js"
import type { Options, RoundingMode } from "../Pricing.js"
import type { Tax } from "../Tax.js"
import type { Unit } from "../Unit.js"

export interface ResolvedLine {
  readonly id: string
  readonly name?: string
  readonly quantity: number
  readonly unit: Unit
  readonly unitPrice: bigint
  readonly per: { readonly quantity: number; readonly unit: Unit }
  readonly tax: Tax
  readonly levies: ReadonlyArray<Levy>
  readonly priceIncludesTax: boolean
  /** `unitPrice` is in another currency: multiply by `num / den` (rate and fee) before rounding the line. */
  readonly fx?: { readonly num: bigint; readonly den: bigint; readonly rounding?: RoundingMode }
  readonly discounts: ReadonlyArray<Discount>
  readonly charges: ReadonlyArray<Charge>
}

export interface ResolvedOrder {
  readonly currency: Currency
  readonly merchant?: string
  readonly lines: ReadonlyArray<ResolvedLine>
  readonly discounts: ReadonlyArray<Discount>
  readonly charges: ReadonlyArray<Charge>
  readonly prepaid: bigint
  readonly payableRounding: bigint
  readonly quotedPayable?: bigint
  readonly cashRounding?: NonNullable<Input["cashRounding"]>
  readonly tip?: NonNullable<Input["tip"]>
  readonly paymentMethod?: string
  readonly options: Options
  readonly taxSource: "provided" | "none"
}
