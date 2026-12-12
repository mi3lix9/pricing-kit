/**
 * The `FxRates` service: where pricing-kit asks for an exchange rate. The default
 * has no rates, so converting without one fails `FxRateMissing` instead of
 * guessing. Build a source with `Fx.fixed` or `Fx.layer`.
 */
import { Context, Effect } from "effect"
import type { Currency } from "./Currency.js"
import type { SourceUnavailable } from "./Errors.js"
import type { RoundingMode } from "./Pricing.js"

/**
 * An integer ratio between minor units: `from` minor units of the source
 * currency are worth `to` minor units of the target (100 USD cents = 375 SAR halalas).
 */
export interface Rate {
  readonly from: number
  readonly to: number
  /** Margin in basis points added to the rate when converting a price: `rate × (1 + fee)`. Default 0. */
  readonly feeBps?: number
  /** Where the rate came from, recorded on `priced.fx`. */
  readonly source?: string
  /** How the converted line amount is rounded; default `Pricing.Options.rounding.price`. */
  readonly rounding?: RoundingMode
}

export interface Source {
  /** The rate to convert `from` into `to`; `undefined` when there is none. Asked once per pair per order. Fails `SourceUnavailable({ source: "fx" })` when the source is down. */
  readonly rate: (from: Currency, to: Currency) => Effect.Effect<Rate | undefined, SourceUnavailable>
}

export const Service = Context.Reference<Source>("@pricing-kit/FxRates", {
  defaultValue: () => ({ rate: () => Effect.succeed(undefined) })
})
