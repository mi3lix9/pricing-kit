import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import { Charge, Currency, Discount, Match, Order } from "../../src/index.js"
import { PricingTest } from "../../src/testing.js"

// Neither line names a category: they come from the catalog rows.
const menu = [
  { id: "burger", name: "Burger", version: "1", categories: ["mains"], tags: ["grill"], variants: [{ id: "v", name: "V", price: 2000n }] },
  { id: "cola", name: "Cola", version: "1", categories: ["drinks"], variants: [{ id: "v", name: "V", price: 1000n }] }
]
const input: Order.Input = {
  currency: Currency.SAR,
  at: DateTime.makeUnsafe("2027-02-09T10:00:00Z"),
  lines: [{ id: "a", item: { id: "burger" }, quantity: 1 }, { id: "b", item: { id: "cola" }, quantity: 1 }]
}
const price = (rules: ReadonlyArray<Discount.Discount | Charge.Charge>, i: Order.Input = input) =>
  Order.price(i).pipe(Effect.provide(PricingTest.layer({ options: { pricesIncludeTax: false }, catalog: menu, rules })))

describe("rules match on catalog categories and tags", () => {
  it.effect("on: categories discounts only the lines whose catalog item is in one", () =>
    Effect.gen(function*() {
      // 10% of the burger's 20.00 = 2.00; the cola is untouched
      const p = yield* price([Discount.percent({ id: "mains10", bps: 1000, on: Match.categories(["mains"]) })])
      expect(p.line("a").itemDiscountNet).toBe(200n)
      expect(p.line("b").itemDiscountNet).toBe(0n)
    }))
  it.effect("exclude and tags read the catalog too", () =>
    Effect.gen(function*() {
      const p = yield* price([
        Discount.percent({ id: "grill", bps: 5000, on: Match.tags(["grill"]) }),
        Charge.percent({ id: "svc", bps: 1000, on: Match.all, exclude: Match.categories(["drinks"]), tax: { category: "S", bps: 1500 } })
      ])
      expect(p.line("a").itemDiscountNet).toBe(1000n) // 50% of 20.00
      expect(p.line("a").itemChargeNet).toBe(100n) // 10% of the discounted 10.00
      expect(p.line("b").itemChargeNet).toBe(0n) // drinks excluded
    }))
  it.effect("a line cannot claim a category the catalog does not give it", () =>
    Effect.gen(function*() {
      const p = yield* price([Discount.percent({ id: "promo", bps: 1000, on: Match.categories(["promo"]) })], {
        ...input, lines: [{ id: "a", item: { id: "burger", categories: ["promo"] }, quantity: 1 }, input.lines[1]!]
      })
      expect(p.line("a").itemDiscountNet).toBe(0n)
      expect(p.line("b").itemDiscountNet).toBe(0n)
    }))
  it.effect("a rule on a category the catalog does not give matches nothing", () =>
    Effect.gen(function*() {
      const p = yield* price([Discount.percent({ id: "none", bps: 1000, on: Match.categories(["desserts"]) })])
      expect(p.totals.documentDiscountNet + p.line("a").itemDiscountNet + p.line("b").itemDiscountNet).toBe(0n)
    }))
})
