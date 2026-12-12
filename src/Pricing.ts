/**
 * Pricing policy that is safe to default: rounding modes and the price basis.
 * Override order, innermost wins: default → `Pricing.layer(...)` app-wide →
 * `Pricing.withOptions(...)` for one call.
 */
import { Context, Effect, Layer, Schema } from "effect"

export const RoundingMode = Schema.Literals([
  "ceil", "floor", "to-zero", "from-zero",
  "half-ceil", "half-floor", "half-to-zero", "half-from-zero", "half-even", "half-odd"
])
export type RoundingMode = typeof RoundingMode.Type

export const Rounding = Schema.Struct({
  /** Line amounts and charge amounts. */
  price: RoundingMode,
  /** VAT per (category, rate) bucket. */
  tax: RoundingMode,
  /** Percentage and gross-basis discount amounts. */
  discount: RoundingMode
})

export const Options = Schema.Struct({
  /** IANA zone for rule hours (rules arrive in a later round; recorded on the policy snapshot). */
  timeZone: Schema.String,
  /** Whether a line's `unitPrice` includes tax when the line does not say. */
  pricesIncludeTax: Schema.Boolean,
  rounding: Rounding,
  /** Channels where a line may carry `priceOverride`; absent = none. `requireReason` demands a reason. */
  priceOverrides: Schema.optionalKey(Schema.Struct({ channels: Schema.Array(Schema.String), requireReason: Schema.Boolean }))
})
export interface Options extends Schema.Schema.Type<typeof Options> {}

/** `"half-from-zero"` everywhere: ZATCA HALF_UP on non-negative amounts. */
export const defaults: Options = {
  timeZone: "UTC",
  pricesIncludeTax: false,
  rounding: { price: "half-from-zero", tax: "half-from-zero", discount: "half-from-zero" }
}

export type Patch = {
  readonly timeZone?: string
  readonly pricesIncludeTax?: boolean
  readonly rounding?: Partial<Options["rounding"]>
  readonly priceOverrides?: NonNullable<Options["priceOverrides"]>
}

/** One deep merge, validated: patching `rounding.tax` keeps `rounding.price`. */
export const merge = (base: Options, patch: Patch): Options =>
  Schema.decodeUnknownSync(Options)({
    ...base,
    ...(patch.timeZone === undefined ? {} : { timeZone: patch.timeZone }),
    ...(patch.pricesIncludeTax === undefined ? {} : { pricesIncludeTax: patch.pricesIncludeTax }),
    ...(patch.priceOverrides === undefined ? {} : { priceOverrides: patch.priceOverrides }),
    rounding: { ...base.rounding, ...patch.rounding }
  })

export const Service = Context.Reference<Options>("@pricing-kit/Pricing/Options", { defaultValue: () => defaults })

/** App-wide options: defaults + `patch`. To change one setting of a preset, use `Preset.ksa(patch)`. */
export const layer = (patch: Patch): Layer.Layer<never> => Layer.succeed(Service, merge(defaults, patch))

/** Options for one effect. */
export const withOptions = (patch: Patch) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(self, Service, (o) => merge(o, patch))
