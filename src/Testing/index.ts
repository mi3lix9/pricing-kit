/**
 * `PricingTest`: everything an app needs to price orders in a test.
 *
 * ```ts
 * it.effect("prices a burger", () =>
 *   Order.price(input).pipe(Effect.provide(PricingTest.layer())))
 * ```
 *
 * `PricingTest.layer()` is `Preset.Ksa`: prices include 15% VAT, half-up
 * rounding, `Asia/Riyadh` hours. Pass `taxes` to replace the VAT set and
 * `options` to patch the policy (`Preset.ksa(options)`). It needs nothing and
 * works as `PricingClient.make({ layer: PricingTest.layer() })`.
 *
 * Time: `now` freezes the `Clock` at that instant (plain `Effect.runPromise`,
 * the Promise client). Without `now` the ambient clock is untouched, so inside
 * `@effect/vitest`'s `it.effect` the `TestClock` stays in charge: move it with
 * `TestClock.setTime` / `TestClock.adjust`.
 */
import { Clock, DateTime, Effect, Layer } from "effect"
import * as Preset from "../Preset.js"
import type * as Pricing from "../Pricing.js"
import * as Taxes from "../Taxes.js"
import type { Tax } from "../Tax.js"

/** Options of `PricingTest.layer`. */
export interface Options {
  /** Freeze the `Clock` at this instant (ISO string, epoch millis or Date). Default: leave the clock alone. */
  readonly now?: string | number | Date
  /** A deep patch over the KSA options, as in `Preset.ksa(options)`. */
  readonly options?: Pricing.Patch
  /** The tax set. Default: VAT 15%. */
  readonly taxes?: ReadonlyArray<Tax>
}

const frozenClock = (millis: number): Clock.Clock => ({
  currentTimeMillisUnsafe: () => millis,
  currentTimeMillis: Effect.succeed(millis),
  currentTimeNanosUnsafe: () => BigInt(millis) * 1_000_000n,
  currentTimeNanos: Effect.succeed(BigInt(millis) * 1_000_000n),
  monotonicTimeNanosUnsafe: () => BigInt(Math.round(performance.now() * 1_000_000)),
  monotonicTimeNanos: Effect.sync(() => BigInt(Math.round(performance.now() * 1_000_000))),
  sleep: (duration) => Effect.sleep(duration).pipe(Effect.provideService(Clock.Clock, Clock.Clock.defaultValue()))
})

/** A complete test policy. Needs nothing. */
export const layer = (options: Options = {}): Layer.Layer<never> =>
  Layer.mergeAll(
    Preset.ksa(options.options),
    ...(options.taxes === undefined ? [] : [Taxes.layer(options.taxes)]),
    ...(options.now === undefined ? [] : [Layer.succeed(Clock.Clock, frozenClock(DateTime.toEpochMillis(DateTime.makeUnsafe(options.now))))])
  )
