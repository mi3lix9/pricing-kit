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

type Operations = { readonly price: typeof Order.price; readonly check: typeof Order.check; readonly refund: typeof Order.refund; readonly split: typeof Order.split }
type Args<F> = F extends (...args: [...infer P, options?: infer _O]) => unknown ? P : never
type Client = PricingClient

type Parity = {
  [K in keyof Operations]: {
    input: [Args<Client[K]>] extends [Parameters<Operations[K]>]
      ? [Parameters<Operations[K]>] extends [Args<Client[K]>] ? true : false
      : false
    output: [Awaited<ReturnType<Client[K]>>] extends [Effect.Success<ReturnType<Operations[K]>>]
      ? [Effect.Success<ReturnType<Operations[K]>>] extends [Awaited<ReturnType<Client[K]>>] ? true : false
      : false
    // every Effect failure is a pricing error a Promise caller can match by `_tag`
    errors: [Effect.Error<ReturnType<Operations[K]>>] extends [PricingError] ? true : false
    // the twin takes `{ signal }` as an optional second argument
    signal: [...Parameters<Client[K]>] extends [...Parameters<Operations[K]>, (infer O)?] ? O extends { readonly signal?: AbortSignal | undefined } | undefined ? true : false : false
  }
}

it("every Effect operation has a Promise twin with the same input and output", () => {
  expectTypeOf<Parity["price"]>().toEqualTypeOf<{ input: true; output: true; errors: true; signal: true }>()
  expectTypeOf<Parity["check"]>().toEqualTypeOf<{ input: true; output: true; errors: true; signal: true }>()
  expectTypeOf<Parity["refund"]>().toEqualTypeOf<{ input: true; output: true; errors: true; signal: true }>()
  expectTypeOf<Parity["split"]>().toEqualTypeOf<{ input: true; output: true; errors: true; signal: true }>()
  expectTypeOf<keyof Client>().toEqualTypeOf<keyof Operations | "dispose" | typeof Symbol.asyncDispose>()
})
