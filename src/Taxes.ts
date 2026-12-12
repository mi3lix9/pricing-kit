/**
 * The merchant's tax set. Unlike the other policy services it has no safe
 * default: pricing without taxes silently changes money, so an unconfigured
 * `Taxes` fails `TaxesNotConfigured`. Waive it on purpose with `Taxes.none`.
 */
import { Context, Effect, Layer } from "effect"
import type { Tax } from "./Tax.js"

export type State =
  | { readonly _tag: "unconfigured" }
  | { readonly _tag: "none" }
  | { readonly _tag: "provided"; readonly taxes: ReadonlyArray<Tax> }

export const Service = Context.Reference<State>("@pricing-kit/Taxes", { defaultValue: () => ({ _tag: "unconfigured" }) })

/** The tax set for every order. A line without its own `tax` uses the standard-rated (`S`) entry. */
export const layer = (taxes: ReadonlyArray<Tax>): Layer.Layer<never> =>
  Layer.succeed(Service, { _tag: "provided", taxes })

/** Explicitly price without taxes: lines without a `tax` are outside scope (`O`, 0%). */
export const none: Layer.Layer<never> = Layer.succeed(Service, { _tag: "none" })

/** Taxes for one effect: a branch in another country inside the same app. */
export const withTaxes = (taxes: ReadonlyArray<Tax>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(self, Service, { _tag: "provided", taxes })

export { withTaxes as with }
