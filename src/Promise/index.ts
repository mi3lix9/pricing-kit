/**
 * `PricingClient.make({ layer })`: the Effect operations as Promise functions.
 *
 * One `ManagedRuntime` per client, built on the first call and released by
 * `dispose()` (or `await using`). Failures reject with the same tagged error
 * classes the Effect API fails with (`InvalidInput`, `TaxesNotConfigured`, ...),
 * so `e._tag`, `e.fix` and `instanceof` work. A defect rejects with the thrown
 * value; an aborted `signal` rejects with `signal.reason`.
 */
import { Cause, type Effect, Layer, ManagedRuntime } from "effect"
import * as Order from "../Order/index.js"

/** Every Effect operation the client exposes. Adding one here adds its Promise twin. */
/** Each operation with its argument count; the twin takes `CallOptions` after them. */
const operations = {
  price: [Order.price, 1],
  check: [Order.check, 1],
  refund: [Order.refund, 2],
  split: [Order.split, 2]
} as const

type Operations = typeof operations

/** Options of every call. */
export interface CallOptions {
  /** Aborting interrupts the running fiber; the call rejects with `signal.reason`. */
  readonly signal?: AbortSignal | undefined
}

/** The Promise twin of an Effect operation: same input and output, plus `CallOptions`. */
export type Twin<F> = F extends (...args: infer P) => Effect.Effect<infer A, any, any>
  ? (...args: [...P, options?: CallOptions]) => Promise<A>
  : never

/** Services the operations need from the layer (none today: policy services have defaults). */
export type Services = Effect.Services<ReturnType<Operations[keyof Operations][0]>>

export type PricingClient =
  & { readonly [K in keyof Operations]: Twin<Operations[K][0]> }
  & AsyncDisposable
  & {
    /** Release the runtime and the layer's resources. Idempotent. */
    dispose(): Promise<void>
  }

export interface Options {
  /** Policy and services, e.g. `Preset.Ksa`. */
  readonly layer: Layer.Layer<Services, any, never>
}

const make = (options: Options): PricingClient => {
  const runtime = ManagedRuntime.make(options.layer)
  let disposed: Promise<void> | undefined

  const twin = <P extends ReadonlyArray<unknown>, A>(
    [operation, arity]: readonly [(...args: P) => Effect.Effect<A, any, Services>, number]
  ) =>
  async (...all: [...P, options?: CallOptions]): Promise<A> => {
    const { signal } = (all[arity] ?? {}) as CallOptions
    if (disposed !== undefined) throw new Error("PricingClient is disposed: make a new client")
    signal?.throwIfAborted() // a synchronous pricing run would finish before the fiber saw the abort
    const exit = await runtime.runPromiseExit(operation(...(all.slice(0, arity) as unknown as P)), { signal })
    if (exit._tag === "Success") return exit.value
    if (signal?.aborted && Cause.hasInterruptsOnly(exit.cause)) throw signal.reason
    const failure = Cause.findErrorOption(exit.cause)
    throw failure._tag === "Some" ? failure.value : Cause.squash(exit.cause)
  }

  const dispose = () => (disposed ??= runtime.dispose())

  return {
    price: twin(operations.price) as PricingClient["price"],
    check: twin(operations.check) as PricingClient["check"],
    refund: twin(operations.refund) as PricingClient["refund"],
    split: twin(operations.split) as PricingClient["split"],
    dispose,
    [Symbol.asyncDispose]: dispose
  }
}

export const PricingClient = { make }
