import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Catalog, Currency, Order, Pricing, Tax, Taxes, Unit } from "../../src/index.js"

const burger: Catalog.Item = {
  id: "burger", name: "Burger", version: "41", unit: Unit.piece, categories: ["mains"], tags: ["grill"],
  variants: [
    { id: "single", name: "Single", price: 2200n },
    { id: "double", name: "Double", prices: [
      { amount: 2800n },
      { amount: 3100n, channel: "delivery" },
      { amount: 2700n, currency: Currency.AED },
      { amount: 2600n, customerGroup: "staff" }
    ] }
  ],
  modifierLists: [{ id: "extras", name: "Extras", min: 0, max: 5, included: 1,
    options: [{ id: "cheese", name: "Cheese", price: 200n }, { id: "bacon", name: "Bacon", price: 300n, tax: Tax.zero() }] }]
}

const Base = Layer.mergeAll(Pricing.layer({}), Taxes.layer([Tax.vat({ bps: 1500 })]))
const price = (input: Order.Input, items: ReadonlyArray<Catalog.Item> = [burger]) =>
  Order.price(input).pipe(Catalog.with(items), Effect.provide(Base))

const order = (lines: Order.Input["lines"], extra: Partial<Order.Input> = {}): Order.Input =>
  ({ currency: Currency.SAR, lines, ...extra })

describe("price selection", () => {
  it.effect("a variant with one price is priced from the catalog", () =>
    Effect.gen(function*() {
      const p = yield* price(order([{ id: "l1", item: { id: "burger", variant: "single" }, quantity: 2 }]))
      expect(p.line("l1").merchandiseNet).toBe(4400n)
      expect(p.line("l1").name).toBe("Burger (Single)")
    }))
})
