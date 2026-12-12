/**
 * Type-level parity, checked by `bun run typecheck`: every Effect operation has a
 * Promise twin with the same input and output, and the Effect error channel is
 * what a Promise caller can see rejected. Add a name to `Parity` with each new
 * operation (`refund`, `split`, `check`).
 */
import { expectTypeOf, it } from "vitest"
import type { Effect } from "effect"
import type { Order, PricingError } from "../../src/index.js"
import type { PricingClient } from "../../src/promise.js"

type Operations = { readonly price: typeof Order.price }
type Client = PricingClient

type Parity = {
  [K in keyof Operations]: {
    input: [Parameters<Client[K]>[0]] extends [Parameters<Operations[K]>[0]]
      ? [Parameters<Operations[K]>[0]] extends [Parameters<Client[K]>[0]] ? true : false
      : false
    output: [Awaited<ReturnType<Client[K]>>] extends [Effect.Success<ReturnType<Operations[K]>>]
      ? [Effect.Success<ReturnType<Operations[K]>>] extends [Awaited<ReturnType<Client[K]>>] ? true : false
      : false
    // every Effect failure is a pricing error a Promise caller can match by `_tag`
    errors: [Effect.Error<ReturnType<Operations[K]>>] extends [PricingError] ? true : false
    // the twin takes `{ signal }` as an optional second argument
    signal: Client[K] extends (input: never, options?: { readonly signal?: AbortSignal | undefined }) => Promise<unknown> ? true : false
  }
}

it("every Effect operation has a Promise twin with the same input and output", () => {
  expectTypeOf<Parity["price"]>().toEqualTypeOf<{ input: true; output: true; errors: true; signal: true }>()
  expectTypeOf<keyof Client>().toEqualTypeOf<keyof Operations | "dispose" | typeof Symbol.asyncDispose>()
})
