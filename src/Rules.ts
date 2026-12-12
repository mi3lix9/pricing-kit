/**
 * The merchant's rules: discounts and charges plus when they apply. Like taxes
 * they are policy, so they live in the context; the order carries only facts
 * (`codes`, `apply`, `block`). The default is `Rules.none`.
 *
 * ```ts
 * Rules.layer([lunch, happyHour])                                   // one merchant
 * Rules.make((q) => db.activeRules(q.merchant))                      // per order
 * Rules.cached({ timeToLive: "5 minutes" })(Rules.make(load))       // → Effect<Loader>, keyed by merchant
 * Order.price(input).pipe(Rules.with([staffMeal]))                   // one call
 * ```
 */
import { Cache, Context, type DateTime, type Duration, Effect, Layer, Option } from "effect"
import type { SourceUnavailable } from "./Errors.js"
import type { Rule } from "./RuleRef.js"

export type { Rule }

/** What a per-order loader is asked. */
export interface Query {
  readonly merchant?: string | undefined
  readonly channel?: string | undefined
  readonly customer?: { readonly id?: string; readonly groups?: ReadonlyArray<string> } | undefined
  readonly at: DateTime.Utc
}

/** Loads the rules for one order. A failure it cannot recover from is `SourceUnavailable({ source: "rules" })`. */
export interface Loader {
  readonly _tag: "loader"
  readonly load: (q: Query) => Effect.Effect<ReadonlyArray<Rule>, SourceUnavailable>
}

export type State =
  | { readonly _tag: "none" }
  | { readonly _tag: "provided"; readonly rules: ReadonlyArray<Rule> }
  | Loader

export const Service: Context.Reference<State> = Context.Reference<State>("@pricing-kit/Rules", { defaultValue: () => ({ _tag: "none" }) })

/** No rules (the default). */
export const none: Layer.Layer<never> = Layer.succeed(Service, { _tag: "none" })

/** The same rules for every order. */
export const layer = (rules: ReadonlyArray<Rule>): Layer.Layer<never> => Layer.succeed(Service, { _tag: "provided", rules })

/** Build the rules once from your own services. */
export const layerEffect = <E, R>(build: Effect.Effect<ReadonlyArray<Rule>, E, R>): Layer.Layer<never, E, R> =>
  Layer.effect(Service, Effect.map(build, (rules): State => ({ _tag: "provided", rules })))

/** A loader that runs for every order: one layer serves every merchant. */
export const make = (load: Loader["load"]): Loader => ({ _tag: "loader", load })

/** Provide a loader, or an effect that builds one (e.g. `cached(...)`). */
export const layerLoader = <E = never, R = never>(loader: Loader | Effect.Effect<Loader, E, R>): Layer.Layer<never, E, R> =>
  Layer.effect(Service, Effect.isEffect(loader) ? loader : Effect.succeed(loader))

/**
 * Cache a loader per `merchant` (an `Effect` `Cache`). The query of the call that
 * misses is the one the loader sees, so a cached loader should depend on the
 * merchant only.
 */
export const cached = (options: { readonly timeToLive: Duration.Input; readonly capacity?: number }) =>
  (self: Loader): Effect.Effect<Loader> =>
    Effect.gen(function*() {
      // Only successes are stored: a failed load is retried on the next order, never cached for the TTL.
      const cache = yield* Cache.make<string, ReadonlyArray<Rule>>({
        capacity: options.capacity ?? 1000,
        timeToLive: options.timeToLive,
        lookup: (key) => Effect.die(`Rules.cached: no entry ${key}`)
      })
      return make((q) =>
        Effect.gen(function*() {
          const key = q.merchant ?? ""
          const hit = yield* Cache.getOption(cache, key)
          if (Option.isSome(hit)) return hit.value
          const rules = yield* self.load(q)
          yield* Cache.set(cache, key, rules)
          return rules
        })
      )
    })

/** Rules for one effect. */
export const withRules = (rules: ReadonlyArray<Rule>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(self, Service, { _tag: "provided", rules })

export { withRules as with }
