/**
 * Presets are plain Layers: policy only, never currency.
 *
 * `Preset.Ksa` is KSA VAT: prices include 15% VAT, half-up rounding. To change
 * one setting app-wide, patch the preset: `Preset.ksa({ rounding: { tax: "half-even" } })`.
 * `Layer.mergeAll(Preset.Ksa, Pricing.layer(patch))` would replace the preset's
 * options with defaults + patch instead.
 */
import { Layer } from "effect"
import * as Pricing from "./Pricing.js"
import * as Tax from "./Tax.js"
import * as Taxes from "./Taxes.js"

const ksaOptions: Pricing.Options = Pricing.merge(Pricing.defaults, { timeZone: "Asia/Riyadh", pricesIncludeTax: true })

/** KSA preset with a deep patch over its options. */
export const ksa = (patch: Pricing.Patch = {}): Layer.Layer<never> =>
  Layer.mergeAll(
    Layer.succeed(Pricing.Service, Pricing.merge(ksaOptions, patch)),
    Taxes.layer([Tax.vat({ bps: 1500 })])
  )

export const Ksa: Layer.Layer<never> = ksa()

/** Generic: default options, no taxes. */
export const Generic: Layer.Layer<never> = Layer.mergeAll(Pricing.layer({}), Taxes.none)
