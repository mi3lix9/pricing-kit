import { describe, expect, it } from "@effect/vitest"
import { Clock, DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"
import { Currency, Order, Tax } from "../../src/index.js"
import { PricingClient } from "../../src/promise.js"
import { PricingTest } from "../../src/testing.js"

const input = { currency: Currency.SAR, lines: [{ id: "l1", name: "Burger", quantity: 1, unitPrice: 11500n }] } satisfies Order.Input
const price = (layer = PricingTest.layer()) => Order.price(input).pipe(Effect.provide(layer))

describe("PricingTest.layer", () => {
  it.effect("is KSA-like: prices include 15% VAT", () =>
    Effect.gen(function*() {
      const priced = yield* price()
      expect(priced.totals.payable).toBe(11500n)
      expect(priced.totals.vat).toBe(1500n)
    }))

  it.effect("taxes replace the VAT set", () =>
    Effect.gen(function*() {
      const priced = yield* price(PricingTest.layer({ taxes: [Tax.vat({ bps: 500 })] }))
      expect(priced.totals.vat).toBe(548n) // 115.00 incl. 5% → 5.48 rounded half up
    }))

  it.effect("options patch the preset", () =>
    Effect.gen(function*() {
      const priced = yield* price(PricingTest.layer({ options: { pricesIncludeTax: false } }))
      expect(priced.totals.payable).toBe(13225n)
    }))

  it("now is a fixed clock that stands still", async () => {
    const read = Clock.currentTimeMillis.pipe(Effect.provide(PricingTest.layer({ now: "2026-12-09T09:00:00Z" })))
    const expected = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-09T09:00:00Z"))
    expect(await Effect.runPromise(read)).toBe(expected)
    expect(await Effect.runPromise(read)).toBe(expected)
  })

  it("works as the Promise client layer", async () => {
    await using pricing = PricingClient.make({ layer: PricingTest.layer() })
    expect((await pricing.price(input)).totals.vat).toBe(1500n)
  })
})

describe("PricingTest.layer clock", () => {
  it.effect("without now, TestClock stays in charge", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(5_000)
      expect(yield* Clock.currentTimeMillis).toBe(5_000)
    }).pipe(Effect.provide(PricingTest.layer())))
})
