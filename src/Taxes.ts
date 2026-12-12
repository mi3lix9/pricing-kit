/**
 * The merchant's tax set. Unlike the other policy services it has no safe
 * default: pricing without taxes silently changes money, so an unconfigured
 * `Taxes` fails `TaxesNotConfigured`. Waive it on purpose with `Taxes.none`.
 */
import { Cache, Context, DateTime, Duration, Effect, Layer, Option } from "effect"
import type { SourceUnavailable } from "./Errors.js"
import type { Levy } from "./Levy.js"
import type { Tax } from "./Tax.js"

export type State =
  | { readonly _tag: "unconfigured" }
  | { readonly _tag: "none" }
  | { readonly _tag: "provided"; readonly taxes: ReadonlyArray<Tax>; readonly levies?: ReadonlyArray<Levy> }

export const Service = Context.Reference<State>("@pricing-kit/Taxes", { defaultValue: () => ({ _tag: "unconfigured" }) })

/**
 * The tax set for every order. A line without its own `tax` uses the standard-rated (`S`) entry.
 * `levies` are non-VAT taxes added to every line their `on` / `exclude` matchers accept (default: all lines),
 * unless the line sets its own `levies`. Only this layer and `withTaxes` carry them: a `Taxes.make` loader sets VAT only.
 */
export const layer = (taxes: ReadonlyArray<Tax>, levies?: ReadonlyArray<Levy>): Layer.Layer<never> =>
  Layer.succeed(Service, { _tag: "provided", taxes, ...(levies === undefined ? {} : { levies }) })

/** Explicitly price without taxes: lines without a `tax` are outside scope (`O`, 0%). */
export const none: Layer.Layer<never> = Layer.succeed(Service, { _tag: "none" })

/** Taxes for one effect: a branch in another country inside the same app. */
export const withTaxes = (taxes: ReadonlyArray<Tax>, levies?: ReadonlyArray<Levy>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(self, Service, { _tag: "provided", taxes, ...(levies === undefined ? {} : { levies }) })

export { withTaxes as with }

/** What a per-order loader may depend on. `at` is the pricing instant. */
export interface Query {
  readonly merchant?: string
  readonly channel?: string
  readonly customer?: { readonly id?: string; readonly groups?: ReadonlyArray<string> }
  readonly at: DateTime.Utc
}
/** A failure the loader cannot recover from is `SourceUnavailable({ source: "taxes" })`. */
export type Load = (q: Query) => Effect.Effect<ReadonlyArray<Tax>, SourceUnavailable>

/** The per-order loader set by `Taxes.make`. It is read only while `Service` is `unconfigured`. */
export const Loader = Context.Reference<Load | undefined>("@pricing-kit/Taxes/Loader", { defaultValue: () => undefined })

/** One layer for every merchant: `Taxes.make((q) => db.taxes({ merchant: q.merchant }))`. */
export const make = (load: Load): Layer.Layer<never> =>
  Layer.mergeAll(Layer.succeed(Loader, load), Layer.succeed(Service, { _tag: "unconfigured" }))

/**
 * Cache a loader layer. The key is merchant + channel + customer groups, never `at` or the customer id:
 * a loader that depends on those must not be cached.
 */
export const cached = (options: { readonly timeToLive: Duration.Input; readonly capacity?: number }) =>
  <E, R>(layer: Layer.Layer<never, E, R>): Layer.Layer<never, E, R> =>
    Layer.effectContext(Effect.gen(function*() {
      const inner = yield* Loader
      if (inner === undefined) return Context.make(Loader, undefined)
      const cache = yield* Cache.make<string, ReadonlyArray<Tax>>({
        capacity: options.capacity ?? 1024, timeToLive: options.timeToLive,
        lookup: (key) => Effect.die(`Taxes.cached: no entry ${key}`)
      })
      const load: Load = Effect.fnUntraced(function*(q) {
        const key = JSON.stringify([q.merchant, q.channel, [...(q.customer?.groups ?? [])].sort()])
        const hit = yield* Cache.getOption(cache, key)
        if (Option.isSome(hit)) return hit.value
        const taxes = yield* inner(q)
        yield* Cache.set(cache, key, taxes)
        return taxes
      })
      return Context.make(Loader, load)
    })).pipe(Layer.provideMerge(layer))

/** The tax state for this order: a loader runs only while `Service` is `unconfigured`. */
export const resolve = Effect.fnUntraced(function*(q: Query) {
  const state = yield* Service
  const load = yield* Loader
  if (state._tag !== "unconfigured" || load === undefined) return state
  return { _tag: "provided", taxes: yield* load(q) } satisfies State
})
