/**
 * Builders for the `FxRates` service: `Fx.fixed` for a table of integer ratios,
 * `Fx.layer` for any source of your own (a database, a rates API).
 */
import { Effect, Layer } from "effect"
import type { Currency } from "./Currency.js"
import * as FxRates from "./FxRates.js"
import type { RoundingMode } from "./Pricing.js"

/**
 * Fixed rates against a base currency: `rates: { USD: { from: 100, to: 375 } }` means
 * 100 USD minor units = 375 `base` minor units. The inverse pair works too.
 * `fee` is a margin in basis points on converted prices; `rounding` picks the
 * rounding mode of a converted line amount by the currency it is converted from.
 */
export const fixed = (options: {
  readonly base: Currency
  readonly rates: Readonly<Record<string, { readonly from: number; readonly to: number }>>
  readonly fee?: number
  readonly rounding?: Readonly<Record<string, RoundingMode>>
  readonly source?: string
}): Layer.Layer<never> =>
  layer({
    rate: (from, to) => {
      const extra = {
        feeBps: options.fee ?? 0,
        source: options.source ?? "fixed",
        ...(options.rounding?.[from.code] === undefined ? {} : { rounding: options.rounding[from.code]! })
      }
      const direct = to.code === options.base.code ? options.rates[from.code] : undefined
      if (direct) return Effect.succeed({ ...direct, ...extra })
      const inverse = from.code === options.base.code ? options.rates[to.code] : undefined
      return Effect.succeed(inverse ? { from: inverse.to, to: inverse.from, ...extra } : undefined)
    }
  })

/** Any rate source, e.g. one that reads a database or calls an API. */
export const layer = (source: FxRates.Source): Layer.Layer<never> => Layer.succeed(FxRates.Service, source)
