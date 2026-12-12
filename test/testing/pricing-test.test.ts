import { describe, expect, it } from "@effect/vitest"
import { Clock, DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"
import { Currency, Discount, Match, Money, Order, Tax } from "../../src/index.js"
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

describe("PricingTest.layer services", () => {
  it.effect("rules, catalog and fx price one order together", () =>
    Effect.gen(function*() {
      const priced = yield* Order.price({
        currency: Currency.SAR,
        lines: [
          { id: "l1", item: { id: "tea" }, quantity: 2 },
          { id: "l2", name: "Gift card", quantity: 1, unitPrice: Money.make(1000n, Currency.USD), tax: Tax.outOfScope() }
        ]
      })
      // tea: 2 × 10.00 incl. 15% VAT = 20.00 → net 17.39; 10% off = 1.74 (17.39 × 0.1 = 1.739 half up)
      // gift card: 10.00 USD × 3.75 = 37.50 SAR, outside scope so no VAT to take out
      expect(priced.line("l1").item?.id).toBe("tea")
      expect(priced.discount("ten").amount).toBe(-174n)
      expect(priced.line("l1").effectiveNet).toBe(1565n)
      expect(priced.line("l2").merchandiseNet).toBe(3750n)
    }).pipe(Effect.provide(PricingTest.layer({
      catalog: [{ id: "tea", name: "Tea", version: "1", variants: [{ id: "v", name: "Regular", price: 1000n }] }],
      rules: [Discount.percent({ id: "ten", bps: 1000, on: Match.items(["tea"]) })],
      fx: { base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } }
    }))))
})

describe("PricingTest.layer clock", () => {
  it.effect("without now, TestClock stays in charge", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(5_000)
      expect(yield* Clock.currentTimeMillis).toBe(5_000)
    }).pipe(Effect.provide(PricingTest.layer())))
})
