/**
 * Scenarios worth keeping from an earlier calculator's tests, rewritten against this
 * API. Expected values are derived by hand in the comments, not read from the engine.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Charge, Currency, Discount, Order, Pricing, Tax, Taxes, Unit } from "../../src/index.js"

const vat = Tax.vat({ bps: 1500 })
const Policy = Layer.mergeAll(Pricing.layer({}), Taxes.layer([vat]))
const price = (input: Order.Input) => Effect.runSync(Order.price(input).pipe(Effect.provide(Policy)))
const SAR = Currency.SAR
const line = (id: string, unitPrice: bigint, over: Partial<Order.Line> = {}): Order.Line => ({ id, quantity: 1, unitPrice, tax: vat, priceIncludesTax: false, ...over })

describe("ported scenarios", () => {
  it("quantity multiplies before VAT rounds half-up: 3 × 2.50 → VAT 1.125 → 1.13", () => {
    const p = price({ currency: SAR, lines: [line("a", 250n, { quantity: 3 })] })
    expect(p.totals).toMatchObject({ taxExclusive: 750n, vat: 113n, payable: 863n })
  })

  it("groups VAT by (category, rate): S 59.00 → 8.85 and E 30.00 → 0", () => {
    // lines 50.00 S, 30.00 E, 8.00 S; document charge 2.00 S; document allowance 1.00 S taken only from the S lines
    const p = price({
      currency: SAR,
      lines: [line("1", 5000n), line("2", 3000n, { tax: Tax.exempt() }), line("3", 800n)],
      discounts: [Discount.amount({ id: "allow", amount: 100n, basis: "exclusive", per: "order", eligible: ["1", "3"] })],
      charges: [Charge.amount({ id: "fee", amount: 200n, basis: "exclusive", per: "order", tax: vat })]
    })
    expect(p.taxes.map((b) => [b.tax.category, b.net, b.vat])).toEqual([["E", 3000n, 0n], ["S", 5900n, 885n]])
  })

  it("line net is quantity × price − allowance + charge: 10 × 1.00 − 1.00 + 0.25 = 9.25", () => {
    const p = price({
      currency: SAR,
      lines: [line("1", 100n, { quantity: 10, discounts: [Discount.amount({ id: "a", amount: 100n, basis: "exclusive" })], charges: [Charge.amount({ id: "c", amount: 25n, basis: "exclusive" })] })]
    })
    expect(p.line("1").invoiceNet).toBe(925n)
  })

  it("keeps quantity precision beyond three decimals until the line is rounded: 0.00005 × 100.00 → 0.01", () => {
    const p = price({ currency: SAR, lines: [line("m", 10000n, { quantity: 5, unit: Unit.withPrecision(Unit.piece, 5) })] })
    expect(p.line("m").merchandiseNet).toBe(1n) // 0.5 halala rounds half-up
    expect(p.totals.taxInclusive).toBe(1n)
  })

  const a = line("a", 3900n, { priceIncludesTax: true })
  const b = line("b", 3900n, { tax: Tax.zero() })

  it("a gross item discount on a zero-rated product leaves the standard-rated VAT alone", () => {
    // a: 39.00 gross → net 33.91; b: 39.00 − 11.00 = 28.00. S VAT = 33.91 × 15% = 5.0865 → 5.09
    const p = price({ currency: SAR, lines: [a, { ...b, discounts: [Discount.amount({ id: "d", amount: 1100n, basis: "inclusive" })] }] })
    expect(p.totals.vat).toBe(509n)
    expect(p.totals.payable).toBe(6700n)
  })

  it("a targeted gross coupon is reported against the accepted quote instead of being fixed silently", () => {
    // coupon 11.00 gross on a only: net 9.57 → S net 33.91 − 9.57 = 24.34, VAT 3.65, total 27.99 + 39.00 = 66.99 vs quoted 67.00
    const p = price({
      currency: SAR, lines: [a, b], quotedPayable: 6700n,
      discounts: [Discount.amount({ id: "c", amount: 1100n, basis: "inclusive", per: "order", eligible: ["a"] })]
    })
    expect(p.totals.vat).toBe(365n)
    expect(p.totals.payable).toBe(6699n)
    expect(p.quote).toEqual({ quotedPayable: 6700n, difference: -1n, canCapture: false })
  })

  it("an all-items gross coupon splits over standard and zero-rated lines; an untaxed fee stays untaxed", () => {
    // 23.00 gross → 11.50 each; a net 10.00 → S 23.91, VAT 3.5865 → 3.59; b 39.00 − 11.50 = 27.50; fee 10.00 outside scope
    const p = price({
      currency: SAR, lines: [a, b],
      discounts: [Discount.amount({ id: "c", amount: 2300n, basis: "inclusive", per: "order" })],
      charges: [Charge.amount({ id: "fee", amount: 1000n, basis: "exclusive", per: "order", tax: Tax.outOfScope() })]
    })
    expect(p.totals.vat).toBe(359n)
    expect(p.totals.payable).toBe(6500n)
  })

  it("unit conversion: 250 g of saffron at 45.00 per 100 g is 112.50; 500 g at 12.00 per kg is 6.00", () => {
    const saffron = line("s", 4500n, { quantity: 250, unit: Unit.g, per: { quantity: 100, unit: Unit.g } })
    const rice = line("r", 1200n, { quantity: 500, unit: Unit.g, per: { quantity: 1, unit: Unit.kg } })
    const p = price({ currency: SAR, lines: [saffron, rice] })
    expect([p.line("s").merchandiseNet, p.line("r").merchandiseNet]).toEqual([11250n, 600n])
  })

  it("a three-decimal currency: 3 × 2.850 KWD at 5% VAT", () => {
    const kwd5 = Tax.vat({ bps: 500 })
    const p = Effect.runSync(Order.price({ currency: Currency.KWD, lines: [{ id: "a", quantity: 3, unitPrice: 2850n, tax: kwd5, priceIncludesTax: false }] })
      .pipe(Effect.provide(Layer.mergeAll(Pricing.layer({}), Taxes.layer([kwd5])))))
    // 8.550 KWD net; VAT 0.4275 → 0.428
    expect(p.totals).toMatchObject({ taxExclusive: 8550n, vat: 428n, payable: 8978n })
  })
})
