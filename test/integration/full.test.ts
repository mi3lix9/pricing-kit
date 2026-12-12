/**
 * A whole order, end to end (design example sections 1–6): a catalog, rules with hours and a code, taxes
 * with a zero-rated category, an FX line, a POS price override, a tip, cash rounding, refunds and a split.
 * Every expected number is worked out by hand in the comments and asserted exactly.
 */
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Schema } from "effect"
import { Catalog, Currency, Discount, Match, Money, Order, Tax, Unit } from "../../src/index.js"
import { PricingClient } from "../../src/promise.js"
import { PricingTest } from "../../src/testing.js"

// ─── 1. Menu ────────────────────────────────────────────────────────────────────────────────────
// The lines below never carry a category: `mains` comes from the catalog.
const menu: ReadonlyArray<Catalog.Item> = [
  {
    id: "burger", name: "Burger", version: "41", categories: ["mains"],
    variants: [{ id: "double", name: "Double", price: 2800n }],
    // one cheese per burger is free
    modifierLists: [{ id: "extras", name: "Extras", included: 1, options: [{ id: "cheese", name: "Cheese", price: 200n }] }]
  },
  { id: "rice", name: "Rice", version: "3", unit: Unit.kg, categories: ["sides"], variants: [{ id: "std", name: "Std", price: 1200n }] }, // 12.00 per kg
  { id: "aspirin", name: "Aspirin", version: "9", categories: ["pharmacy"], tax: Tax.zero("VATEX-SA-35"), variants: [{ id: "std", name: "Std", price: 1000n }] },
  { id: "tea", name: "Tea", version: "2", categories: ["drinks"], variants: [{ id: "std", name: "Std", price: 500n }] }
]

// ─── 2. Rules ───────────────────────────────────────────────────────────────────────────────────
const lunch = Discount.percent({
  id: "lunch", bps: 1000, on: Match.categories(["mains"]),
  hours: [{ days: ["SU", "MO", "TU", "WE", "TH"], from: "12:00", until: "15:00" }] // Asia/Riyadh
})
const ramadan = Discount.percent({
  id: "ramadan", bps: 1000, trigger: { code: "RAMADAN10" },
  valid: { from: DateTime.makeUnsafe("2027-02-08T00:00:00Z"), until: DateTime.makeUnsafe("2027-03-10T00:00:00Z") },
  conditions: { minSubtotal: 5000n }
})

const policy = PricingTest.layer({
  options: { pricesIncludeTax: false, priceOverrides: { channels: ["pos"], requireReason: true } },
  taxes: [Tax.vat({ bps: 1500 }), Tax.zero("VATEX-SA-35")],
  catalog: menu,
  rules: [lunch, ramadan],
  fx: { base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } } // 1 USD = 3.75 SAR
})

// ─── 3. One order ───────────────────────────────────────────────────────────────────────────────
// 2027-02-09 is a Tuesday; 10:00Z is 13:00 in Riyadh: inside the lunch window.
const input: Order.Input = {
  currency: Currency.SAR,
  channel: "pos",
  at: DateTime.makeUnsafe("2027-02-09T10:00:00Z"),
  codes: ["ramadan10"], // case-insensitive
  payment: { method: "cash" },
  lines: [
    { id: "l1", item: { id: "burger", variant: "double" }, quantity: 2, modifiers: [{ option: "cheese", quantity: 3 }] },
    { id: "l2", item: { id: "rice" }, quantity: 1250 }, // 1.250 kg
    { id: "l3", item: { id: "aspirin" }, quantity: 1 },
    { id: "l4", item: { id: "tea" }, quantity: 1, priceOverride: { unitPrice: 300n, reason: "regular customer", by: "staff_7" } },
    { id: "l5", name: "Gift card", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) } // 10.00 USD
  ],
  tip: { amount: 500n },
  cashRounding: { increment: 5n, mode: "nearest", only: ["cash"] }
}

/*
 * Net amounts (prices exclude VAT; every value in halalas):
 *   l1        2 burgers × 2800                       = 5600
 *   l1/cheese 3 per burger, 1 free → 2 × 2 charged   = 4 × 200 = 800     (own line, parent's categories)
 *   l2        1.250 kg × 1200                        = 1500
 *   l3        aspirin                                = 1000   zero-rated
 *   l4        tea, price overridden 500 → 300        = 300
 *   l5        10.00 USD × 375/100                    = 3750
 * Lunch 10% (category "mains" from the catalog, Tuesday 13:00): l1 560, l1/cheese 80.
 *   invoice nets: l1 5040, cheese 720, l2 1500, l3 1000, l4 300, l5 3750 → lineNetTotal 12310
 * Ramadan 10% (code, minSubtotal 50.00 ≤ 123.10): 1231, shared by net: l1 504, cheese 72, l2 150, l3 100, l4 30, l5 375
 *   effective nets: l1 4536, cheese 648, l2 1350, l3 900, l4 270, l5 3375 → taxExclusive 11079
 * VAT: S bucket 4536+648+1350+270+3375 = 10179 × 15% = 1526.85 → 1527; Z bucket 900 → 0. taxInclusive 12606
 * Cash rounding: 12606 → nearest 0.05 is 12605 (−1). Tip 500. Payable 12606 − 1 + 500 = 13105
 * Line shares of the 1527 (largest remainder of 680.4, 97.2, 202.5, 40.5, 506.25): l1 680, cheese 97, l2 203, l4 41, l5 506
 */
const priced = Effect.runSync(Order.price(input).pipe(Effect.provide(policy)))

describe("full order", () => {
  it("prices from the catalog, rules, taxes and fx", () => {
    expect(priced.lines.map((l) => [l.id, l.merchandiseNet, l.itemDiscountNet, l.orderDiscountNet, l.effectiveNet])).toEqual([
      ["l1", 5600n, 560n, 504n, 4536n],
      ["l1/cheese", 800n, 80n, 72n, 648n],
      ["l2", 1500n, 0n, 150n, 1350n],
      ["l3", 1000n, 0n, 100n, 900n],
      ["l4", 300n, 0n, 30n, 270n],
      ["l5", 3750n, 0n, 375n, 3375n]
    ])
    expect(priced.line("l1/cheese").relatedTo).toBe("l1")
    expect(priced.line("l1").modifiers).toEqual([{ id: "cheese", name: "Cheese", quantity: 6, free: 2, charged: 4, line: "l1/cheese" }])
    expect(priced.discount("lunch").amount).toBe(-640n)
    expect(priced.discount("ramadan").amount).toBe(-1231n)
    expect(priced.taxes.map((b) => [b.tax.category, b.net, b.vat])).toEqual([["S", 10179n, 1527n], ["Z", 900n, 0n]])
    expect(priced.totals).toEqual({
      lineNetTotal: 12310n, documentDiscountNet: 1231n, documentChargeNet: 0n, taxExclusive: 11079n, vat: 1527n,
      taxInclusive: 12606n, prepaid: 0n, payableRounding: 0n, cashRounding: -1n, tip: 500n, payable: 13105n
    })
    expect(["l1", "l1/cheese", "l2", "l3", "l4", "l5"].map((id) => priced.line(id).attributedVat)).toEqual([680n, 97n, 203n, 0n, 41n, 506n])
  })

  it("freezes the catalog facts, the override and the fx rate", () => {
    expect(priced.line("l1").item).toMatchObject({ id: "burger", variant: "double", price: 2800n, categories: ["mains"], version: "41" })
    expect(priced.line("l4").override).toEqual({ from: 500n, to: 300n, reason: "regular customer", by: "staff_7" })
    expect(priced.fx?.rates).toMatchObject([{ from: Currency.USD, to: Currency.SAR, ratio: { from: 100, to: 375 }, lines: ["l5"] }])
    expect(priced.line("l3").tax).toEqual(Tax.zero("VATEX-SA-35"))
    expect(priced.policy.source.catalog?.versions).toEqual({ burger: "41", rice: "3", aspirin: "9", tea: "2" })
  })

  it("explains the rules that did not apply when the clock is outside lunch", () => {
    // 07:00Z is 10:00 in Riyadh: before the window
    const early = Effect.runSync(Order.price({ ...input, at: DateTime.makeUnsafe("2027-02-09T07:00:00Z") }).pipe(Effect.provide(policy)))
    expect(early.explain).toContainEqual({ id: "lunch", kind: "discount", reason: "outsideHours", lines: ["l1", "l1/cheese"] })
    // no lunch: lineNetTotal 5600+800+1500+1000+300+3750 = 12950
    expect(early.totals.lineNetTotal).toBe(12950n)
  })

  it("round-trips through JSON and keeps its hash", () => {
    const encoded = Schema.encodeSync(Order.Priced)(priced)
    const text = JSON.stringify(encoded)
    expect(text).toContain('"payable":"13105"')
    const back = Schema.decodeUnknownSync(Order.Priced)(JSON.parse(text))
    expect(back).toEqual(priced)
    expect(back.hash).toBe(priced.hash)
    expect(Schema.encodeSync(Order.Priced)(back)).toEqual(encoded)
  })

  /*
   * Refund one burger from l1 (qty 2): half of net 4536 = 2268, VAT half of 680 = 340,
   * discounts half of 560+504 = 532; gross 2268 + 340 = 2608. A credit note for just that net: 2268 × 15% = 340.2 → 340.
   * The second refund takes the rest: net 4536 − 2268 = 2268, VAT 680 − 340 = 340.
   */
  it("refunds one burger from the frozen result, then the other, and the refund round-trips JSON", () => {
    const first = Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] }))
    expect(first.lines).toEqual([{ id: "l1", quantity: 1, net: 2268n, discount: 532n, charge: 0n, vat: 340n, gross: 2608n }])
    expect(first.returnAmounts).toEqual({ goods: 2608n, fees: 0n, total: 2608n })
    expect(first.standaloneVat).toBe(340n)
    expect(first.original).toBe(priced.hash)
    const second = Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }], previous: [first] }))
    expect(second.lines[0]).toMatchObject({ net: 2268n, vat: 340n, discount: 532n })
    expect(second.cumulative).toMatchObject({ net: 4536n, vat: 680n, gross: 5216n })
    expect(second.remaining.net).toBe(6543n) // 11079 − 4536
    expect(() => Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }], previous: [first, second] }))).toThrow()

    const encoded = Schema.encodeSync(Order.Refund)(first)
    const back = Schema.decodeUnknownSync(Order.Refund)(JSON.parse(JSON.stringify(encoded)))
    expect(back).toEqual(first)
    expect(JSON.stringify(encoded)).toContain('"gross":"2608"')
  })

  /*
   * Split three ways: 13105 = 3 × 4368 + 1, the extra halala goes to the lowest index → 4369, 4368, 4368.
   * By lines: payer 0 pays l1 + cheese = (4536+680) + (648+97) = 5961, payer 1 the rest = 1553 + 900 + 311 + 3881 = 6645.
   * The rest, 13105 − 12606 = 499 (tip and rounding), shared 5961 : 6645 → 235.96 / 263.04 → 236 and 263.
   */
  it("splits the payable exactly", () => {
    const ways = Effect.runSync(Order.split(priced, { ways: 3 }))
    expect(ways.shares.map((s) => s.amount)).toEqual([4369n, 4368n, 4368n])
    const byLines = Effect.runSync(Order.split(priced, { byLines: [["l1", "l1/cheese"], ["l2", "l3", "l4", "l5"]] }))
    expect(byLines.shares.map((s) => s.amount)).toEqual([6197n, 6908n])
    expect(byLines.shares.reduce((s, x) => s + x.amount, 0n)).toBe(13105n)
  })

  it("the Promise client gives the same order", async () => {
    await using pricing = PricingClient.make({ layer: policy })
    const again = await pricing.price(input)
    expect(again.hash).toBe(priced.hash)
    expect((await pricing.split(again, { ways: 3 })).shares[0]?.amount).toBe(4369n)
  })
})
