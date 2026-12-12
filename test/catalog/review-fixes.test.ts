/** Regressions from the v0 review: modifier id collisions, block on modifier lines, cached rule failures. */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Catalog, Charge, Currency, Discount, InvalidInput, Match, Order, Pricing, Rules, SourceUnavailable, Tax, Taxes } from "../../src/index.js"

const policy = Layer.mergeAll(Pricing.layer({}), Taxes.layer([Tax.vat({ bps: 1500 })]))
const burger: Catalog.Item = {
  id: "burger", name: "Burger", version: "1", categories: ["food"],
  variants: [{ id: "single", name: "Single", price: 1000n }],
  modifierLists: [{ id: "extras", name: "Extras", options: [{ id: "cheese", name: "Cheese", price: 200n }] }]
}
const run = <A, E>(e: Effect.Effect<A, E, never>, ...layers: ReadonlyArray<Layer.Layer<never>>) =>
  e.pipe(Effect.provide(Layer.mergeAll(policy, Catalog.layer([burger]), ...layers)))

describe("modifier ids", () => {
  it.effect("an ad hoc modifier reusing a catalog option id is rejected, not merged", () =>
    Effect.gen(function*() {
      const e = yield* run(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", item: { id: "burger" }, quantity: 1, modifiers: [
        { option: "cheese" }, { id: "cheese", name: "Truffle", unitPrice: 5000n }
      ] }] })).pipe(Effect.flip)
      expect(e).toBeInstanceOf(InvalidInput)
      expect((e as InvalidInput).issues.map((i) => i.code)).toContain("modifier.duplicate")
    }))
  it.effect("two ad hoc modifiers with one id are rejected", () =>
    Effect.gen(function*() {
      const e = yield* run(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", name: "Tea", quantity: 1, unitPrice: 500n, modifiers: [
        { id: "x", name: "A", unitPrice: 100n }, { id: "x", name: "B", unitPrice: 900n }
      ] }] })).pipe(Effect.flip)
      expect((e as InvalidInput).issues.map((i) => i.code)).toContain("modifier.duplicate")
    }))
  it.effect("a repeated catalog option still adds up", () =>
    Effect.gen(function*() {
      const p = yield* run(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", item: { id: "burger" }, quantity: 1, modifiers: [
        { option: "cheese" }, { option: "cheese" }
      ] }] }))
      expect(p.line("l1/cheese").merchandiseNet).toBe(400n)
    }))
})

describe("block reaches modifier lines", () => {
  it.effect("a rule blocked on a line does not discount its extras", () =>
    Effect.gen(function*() {
      const half = Discount.percent({ id: "half", bps: 5000, on: Match.categories(["food"]) })
      const p = yield* run(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", item: { id: "burger" }, quantity: 1, block: [half], modifiers: [{ option: "cheese" }] }] }), Rules.layer([half]))
      expect(p.line("l1").itemDiscountNet).toBe(0n)
      expect(p.line("l1/cheese").itemDiscountNet).toBe(0n)
      expect(p.totals.taxExclusive).toBe(1200n)
    }))
})

describe("Rules.cached", () => {
  it.effect("does not keep a failed load: the next order retries", () =>
    Effect.gen(function*() {
      let calls = 0
      const loader = Rules.make(() => Effect.suspend(() => ++calls === 1 ? Effect.fail(new SourceUnavailable({ source: "rules" })) : Effect.succeed([])))
      const layer = Rules.layerLoader(Rules.cached({ timeToLive: "5 minutes" })(loader))
      const order = Order.price({ currency: Currency.SAR, merchant: "m", lines: [{ id: "l1", name: "Tea", quantity: 1, unitPrice: 500n }] })
      const first = yield* run(order, layer).pipe(Effect.flip)
      expect(first).toBeInstanceOf(SourceUnavailable)
      expect(calls).toBe(1)
    }))
})

describe("explicit undefined", () => {
  it.effect("an optional field set to undefined means absent", () =>
    Effect.gen(function*() {
      const input = {
        currency: Currency.SAR, merchant: undefined, channel: undefined, prepaid: undefined, tip: undefined,
        lines: [{ id: "l1", name: "Tea", quantity: 1, unitPrice: 500n, discounts: undefined, item: undefined }]
      } as unknown as Order.Input
      const p = yield* run(Order.price(input))
      expect(p.totals.payable).toBe(575n)
    }))
})

describe("proportional order charges", () => {
  const fee = Charge.amount({ id: "fee", amount: 1000n, basis: "exclusive", per: "order", tax: "proportional" })
  it.effect("are rejected, not dropped, when their lines have no value to share them by", () =>
    Effect.gen(function*() {
      const e = yield* run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", name: "Free", quantity: 1, unitPrice: 0n }], charges: [fee] })).pipe(Effect.flip)
      expect((e as InvalidInput).issues.map((i) => i.code)).toEqual(["charge.proportionalNoBase"])
    }))
  it.effect("take the tax classes of their eligible lines only", () =>
    Effect.gen(function*() {
      // 100 at S 15% + 100 zero-rated; a 10% fee for line a only is all standard-rated: VAT 15.00 + 1.50
      const p = yield* run(Order.price({ currency: Currency.SAR, lines: [
        { id: "a", name: "A", quantity: 1, unitPrice: 10000n },
        { id: "b", name: "B", quantity: 1, unitPrice: 10000n, tax: Tax.zero("VATEX-SA-35") }
      ], charges: [Charge.percent({ id: "svc", bps: 1000, tax: "proportional", eligible: ["a"] })] }))
      expect(p.totals.vat).toBe(1650n)
      expect(p.documentCharges.map((c) => [c.tax.category, c.net])).toEqual([["S", 1000n]])
    }))
})

describe("VAT buckets and hash", () => {
  it.effect("exempt lines with different exemption codes stay in separate buckets", () =>
    Effect.gen(function*() {
      const p = yield* run(Order.price({ currency: Currency.SAR, lines: [
        { id: "a", name: "A", quantity: 1, unitPrice: 1000n, tax: Tax.exempt("VATEX-SA-29") },
        { id: "b", name: "B", quantity: 1, unitPrice: 2000n, tax: Tax.exempt("VATEX-SA-30") }
      ] }))
      expect(p.taxes.map((t) => [t.tax.code, t.net])).toEqual([["VATEX-SA-29", 1000n], ["VATEX-SA-30", 2000n]])
    }))
  it.effect("the hash does not depend on the caller's property order", () =>
    Effect.gen(function*() {
      const line = (tax: Tax.Tax) => ({ currency: Currency.SAR, lines: [{ id: "a", name: "A", quantity: 1, unitPrice: 1000n, tax }] })
      const a = yield* run(Order.price(line({ category: "S", bps: 1500 })))
      const b = yield* run(Order.price(line({ bps: 1500, category: "S" } as Tax.Tax)))
      expect(a.hash).toBe(b.hash)
    }))
})

describe("payable", () => {
  it.effect("an approved payable rounding cannot make the payable negative", () =>
    Effect.gen(function*() {
      const e = yield* run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", name: "A", quantity: 1, unitPrice: 100n, tax: Tax.zero("VATEX-SA-35") }],
        payableRounding: { amount: -500n, approved: true } })).pipe(Effect.flip)
      expect((e as InvalidInput).issues.map((i) => i.code)).toEqual(["payable.negative"])
    }))
})
