import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer } from "effect"
import { Currency, InvalidInput, Order, Preset, TaxesNotConfigured } from "../../src/index.js"
import { PricingClient } from "../../src/promise.js"

const input = {
  currency: Currency.SAR,
  lines: [{ id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n }]
} satisfies Order.Input

/** A layer that counts how many times it is built. */
const counted = () => {
  const state = { builds: 0 }
  const layer = Layer.effectDiscard(Effect.sync(() => void state.builds++)).pipe(Layer.provideMerge(Preset.Ksa))
  return { state, layer }
}

describe("pricing-kit/promise", () => {
  it("prices like Order.price", async () => {
    await using pricing = PricingClient.make({ layer: Preset.Ksa })
    const at = { ...input, at: DateTime.makeUnsafe("2027-01-03T10:00:00Z") } // pricedAt comes from the clock otherwise
    const viaClient = await pricing.price(at)
    const viaEffect = await Effect.runPromise(Order.price(at).pipe(Effect.provide(Preset.Ksa)))
    expect(viaClient).toEqual(viaEffect)
    expect(typeof viaClient.totals.payable).toBe("bigint")
  })

  it("refunds and splits like the Effect API", async () => {
    await using pricing = PricingClient.make({ layer: Preset.Ksa })
    const priced = await pricing.price(input)
    const refund = await pricing.refund(priced, { lines: [{ id: "l1", quantity: 1 }] })
    const viaEffect = await Effect.runPromise(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] }))
    expect(refund).toEqual(viaEffect)
    const parts = await pricing.split(priced, { ways: 3 }, { signal: new AbortController().signal })
    expect(parts.shares.reduce((s, p) => s + p.amount, 0n)).toBe(priced.totals.payable)
  })

  it("rejects with an Error after dispose", async () => {
    const pricing = PricingClient.make({ layer: Preset.Ksa })
    await pricing.dispose()
    await expect(pricing.price(input)).rejects.toThrow("PricingClient is disposed")
  })

  it("builds the runtime lazily and only once", async () => {
    const { state, layer } = counted()
    const pricing = PricingClient.make({ layer })
    expect(state.builds).toBe(0)
    await pricing.price(input)
    await Promise.all([pricing.price(input), pricing.price(input)])
    expect(state.builds).toBe(1)
    await pricing.dispose()
  })

  it("rejects with the tagged error class, _tag and fix", async () => {
    await using pricing = PricingClient.make({ layer: Layer.empty })
    const e = await pricing.price(input).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(TaxesNotConfigured)
    expect((e as TaxesNotConfigured)._tag).toBe("TaxesNotConfigured")
    expect((e as TaxesNotConfigured).fix).toMatch(/Preset\.Ksa/)

    await using ksa = PricingClient.make({ layer: Preset.Ksa })
    const bad = await ksa.price({ ...input, lines: [{ id: "l1", name: "x", quantity: 1.5, unitPrice: 100n }] } as never).catch((x: unknown) => x)
    expect(bad).toBeInstanceOf(InvalidInput)
    expect((bad as InvalidInput)._tag).toBe("InvalidInput")
    expect((bad as InvalidInput).issues.length).toBeGreaterThan(0)
    expect((bad as InvalidInput).fix).toBeTypeOf("string")
  })

  it("an aborted signal rejects with its reason", async () => {
    await using pricing = PricingClient.make({ layer: Preset.Ksa })
    const controller = new AbortController()
    controller.abort(new Error("stop"))
    await expect(pricing.price(input, { signal: controller.signal })).rejects.toThrow("stop")
  })

  it("aborting mid-flight interrupts the fiber", async () => {
    let interrupted = false
    const slow = Layer.effectDiscard(Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => void (interrupted = true)))))
    const pricing = PricingClient.make({ layer: slow.pipe(Layer.provideMerge(Preset.Ksa)) })
    const controller = new AbortController()
    const call = pricing.price(input, { signal: controller.signal }).catch((x: unknown) => x)
    await new Promise((r) => setTimeout(r, 20))
    controller.abort()
    expect(await call).toBeInstanceOf(DOMException)
    await pricing.dispose()
    expect(interrupted).toBe(true)
  })

  it("dispose is idempotent and later calls reject", async () => {
    const pricing = PricingClient.make({ layer: Preset.Ksa })
    await pricing.price(input)
    await pricing.dispose()
    await pricing.dispose()
    await expect(pricing.price(input)).rejects.toBeDefined()
  })

  it("await using disposes at scope exit", async () => {
    const { state, layer } = counted()
    let closed = 0
    const withFinalizer = Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => void closed++))).pipe(Layer.provideMerge(layer))
    {
      await using pricing = PricingClient.make({ layer: withFinalizer })
      await pricing.price(input)
      expect(closed).toBe(0)
    }
    expect(state.builds).toBe(1)
    expect(closed).toBe(1)
  })
})
