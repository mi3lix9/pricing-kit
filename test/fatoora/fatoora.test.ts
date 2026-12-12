import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Charge, Currency, Discount, Money, Order, Tax } from "../../src/index.js"
import { Fatoora } from "../../src/fatoora.js"
import { PricingTest } from "../../src/testing.js"

/*
 * l1  2 × 28.00, item discount 10% (5.60)            → invoice net 50.40
 * l2  1 × 10.00 zero-rated (VATEX-SA-35)             → 10.00
 * order discount 10% of 60.40 = 6.04: l1 5.04, l2 1.00; delivery charge 9.00 (15%)
 * effective: l1 45.36, l2 9.00, delivery 9.00 → S bucket 54.36 × 15% = 8.154 → 8.15 (l1 6.80, delivery 1.35); Z bucket 9.00, no VAT
 * taxExclusive 60.40 − 6.04 + 9.00 = 63.36; VAT 8.15; taxInclusive 71.51; prepaid 5.00; payable 66.51
 */
const input: Order.Input = {
  currency: Currency.SAR,
  lines: [
    { id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n, discounts: [Discount.percent({ id: "staff", bps: 1000 })] },
    { id: "l2", name: "Aspirin", quantity: 1, unitPrice: 1000n, tax: Tax.zero("VATEX-SA-35") }
  ],
  discounts: [Discount.percent({ id: "promo", bps: 1000 })],
  charges: [Charge.amount({ id: "delivery", amount: 900n, basis: "exclusive", tax: Tax.vat({ bps: 1500 }) })],
  prepaid: 500n
}
const policy = PricingTest.layer({ options: { pricesIncludeTax: false }, taxes: [Tax.vat({ bps: 1500 }), Tax.zero("VATEX-SA-35")] })
const priced = Effect.runSync(Order.price(input).pipe(Effect.provide(policy)))
const fixed = { number: "INV-1", uuid: "u-1", issueDate: "2026-12-12", issueTime: "10:00:00" }

describe("Fatoora.simplified / standard", () => {
  it("maps lines, allowances, charges, categories and prepaid", () => {
    expect(priced.totals.payable).toBe(6651n)
    const out = Effect.runSync(Fatoora.simplified(priced, { ...fixed, reasonCodes: { byId: { delivery: "FC" } }, payment: { means: "card" } }))
    expect(out).toEqual({
      ...fixed, payment: { means: "card" },
      lines: [
        { id: "l1", name: "Burger", quantity: "2", unitPrice: "28.00", unitCode: "H87", vat: { category: "S", rate: "15" },
          discount: { amount: "5.60", reason: "staff", reasonCode: "95" } },
        { id: "l2", name: "Aspirin", quantity: "1", unitPrice: "10.00", unitCode: "H87",
          vat: { category: "Z", rate: "0", exemptionCode: "VATEX-SA-35", exemptionReason: "Medicines and medical equipment | الأدوية والمعدات الطبية" } }
      ],
      allowances: [
        { amount: "5.04", reason: "promo", reasonCode: "95", vat: { category: "S", rate: "15" } },
        { amount: "1.00", reason: "promo", reasonCode: "95", vat: { category: "Z", rate: "0", exemptionCode: "VATEX-SA-35", exemptionReason: "Medicines and medical equipment | الأدوية والمعدات الطبية" } }
      ],
      charges: [{ amount: "9.00", reason: "delivery", reasonCode: "FC", vat: { category: "S", rate: "15" } }],
      paid: "5.00"
    })
    expect(Fatoora.totals(out)).toEqual({
      lineExtension: "60.40", allowances: "6.04", charges: "9.00", taxExclusive: "63.36", vat: "8.15",
      taxInclusive: "71.51", prepaid: "5.00", rounding: "0.00", payable: "66.51"
    })
  })

  it("standard adds the buyer; the tip and cash rounding stay off the invoice", () => {
    const tipped = Effect.runSync(Order.price({ ...input, tip: { amount: 500n }, cashRounding: { increment: 5n, mode: "up" }, payment: { method: "cash" } }).pipe(Effect.provide(policy)))
    expect(tipped.totals.tip).toBe(500n)
    const out = Effect.runSync(Fatoora.standard(tipped, { ...fixed, buyer: { name: "Acme", vatNumber: "399999999800003" }, supplyDate: "2026-12-12" }))
    expect(out.buyer?.name).toBe("Acme")
    expect(out.supplyDate).toBe("2026-12-12")
    expect(Fatoora.totals(out).payable).toBe("66.51")
  })

  it("payable rounding is BT-114", () => {
    const rounded = Effect.runSync(Order.price({ ...input, payableRounding: { amount: -1n, approved: true } }).pipe(Effect.provide(policy)))
    const out = Effect.runSync(Fatoora.simplified(rounded, fixed))
    expect(out.rounding).toBe("-0.01")
    expect(Fatoora.totals(out).payable).toBe("66.50")
  })

  it("writes a weighed line with its exact quantity and price", () => {
    const rice = Effect.runSync(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "r", name: "Rice", quantity: 1250, unit: { code: "KGM", dimension: "mass", precision: 3, factor: 1000 }, unitPrice: 1200n }]
    }).pipe(Effect.provide(policy)))
    const out = Effect.runSync(Fatoora.simplified(rice, fixed))
    expect(out.lines[0]).toMatchObject({ quantity: "1.250", unitPrice: "12.00", unitCode: "KGM" })
  })

  it("falls back to one unit at the whole amount when no 6-decimal price reproduces the line", () => {
    // 100000 pieces for 100.01: 0.0010001 each, which 6 decimals cannot hold
    const bulk = Effect.runSync(Order.price({ currency: Currency.SAR, lines: [{ id: "b", name: "Bulk", quantity: 100000, unitPrice: 10001n, per: { quantity: 100000 } }] }).pipe(Effect.provide(policy)))
    const out = Effect.runSync(Fatoora.simplified(bulk, fixed))
    expect(out.lines[0]).toMatchObject({ quantity: "1", unitPrice: "100.01" })
    expect(Fatoora.totals(out).taxExclusive).toBe("100.01")
  })

  it("category O defaults to VATEX-SA-OOS; Z and E need a code", () => {
    const oos = Effect.runSync(Order.price({ currency: Currency.SAR, lines: [{ id: "o", name: "Fee", quantity: 1, unitPrice: 1000n, tax: Tax.outOfScope() }] }).pipe(Effect.provide(policy)))
    expect(Effect.runSync(Fatoora.simplified(oos, fixed)).lines[0]?.vat).toMatchObject({ category: "O", exemptionCode: "VATEX-SA-OOS" })
    const bare = Effect.runSync(Order.price({ currency: Currency.SAR, lines: [{ id: "z", name: "X", quantity: 1, unitPrice: 1000n, tax: Tax.zero() }] }).pipe(Effect.provide(policy)))
    const e = Effect.runSync(Fatoora.simplified(bare, fixed).pipe(Effect.flip))
    expect(e).toMatchObject({ _tag: "ExemptionCodeInvalid", category: "Z", path: ["lines", 0, "tax"] })
    const wrong = Effect.runSync(Order.price({ currency: Currency.SAR, lines: [{ id: "z", name: "X", quantity: 1, unitPrice: 1000n, tax: Tax.zero("VATEX-SA-30") }] }).pipe(Effect.provide(policy)))
    expect((Effect.runSync(Fatoora.simplified(wrong, fixed).pipe(Effect.flip)) as { code?: string }).code).toBe("VATEX-SA-30")
  })

  it("other currencies need the SAR rate; a currency without 2 decimals is not expressible", () => {
    const usd = Effect.runSync(Order.price({ currency: Currency.USD, lines: [{ id: "u", name: "U", quantity: 1, unitPrice: 1000n }] }).pipe(Effect.provide(policy)))
    expect(Effect.runSync(Fatoora.simplified(usd, fixed).pipe(Effect.flip))._tag).toBe("NotExpressible")
    expect(Effect.runSync(Fatoora.simplified(usd, { ...fixed, rate: "3.75" })).currency).toEqual({ code: "USD", rate: "3.75" })
    const kwd = Effect.runSync(Order.price({ currency: Currency.KWD, lines: [{ id: "k", name: "K", quantity: 1, unitPrice: 1000n }] }).pipe(Effect.provide(policy)))
    expect(Effect.runSync(Fatoora.simplified(kwd, { ...fixed, rate: "12" }).pipe(Effect.flip)).message).toContain("KWD has 3")
  })

  it("an empty preview is not expressible", () => {
    const empty = Effect.runSync(Order.price({ currency: Currency.SAR, mode: "preview", lines: [] }).pipe(Effect.provide(policy)))
    expect(Effect.runSync(Fatoora.simplified(empty, fixed).pipe(Effect.flip))._tag).toBe("NotExpressible")
  })
})

describe("Fatoora.creditNote", () => {
  const original = { number: "INV-1", uuid: "u-1", issueDate: "2026-12-12", issueTime: "10:00:00" }
  const note = { ...fixed, number: "CN-1", original, reason: "Returned", priced }

  /*
   * one burger back: effective net 45.36 / 2 = 22.68, VAT 6.80 / 2 = 3.40, discounts (5.60 + 5.04) / 2 = 5.32
   * goods 22.68 + 5.32 = 28.00 → 1 × 28.00 with allowance 5.32 → net 22.68; VAT 22.68 × 15% = 3.402 → 3.40; payable 26.08
   */
  it("writes the refunded quantity at its price with the discount share as the line allowance", () => {
    const refund = Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] }))
    const out = Effect.runSync(Fatoora.creditNote(refund, note))
    expect(out).toMatchObject({ type: "credit-note", number: "CN-1", original, reason: "Returned" })
    expect("priced" in out).toBe(false) // the input is plain JSON for fatoora-kit
    expect(() => JSON.stringify(out)).not.toThrow()
    expect(out.lines).toEqual([{
      id: "l1", name: "Burger", quantity: "1", unitPrice: "28.00", unitCode: "H87", vat: { category: "S", rate: "15" },
      discount: { amount: "5.32", reason: "staff", reasonCode: "95" }
    }])
    expect(Fatoora.totals(out)).toMatchObject({ lineExtension: "22.68", taxExclusive: "22.68", vat: "3.40", taxInclusive: "26.08", payable: "26.08" })
  })

  it("a full refund with fees reverses the whole invoice", () => {
    const refund = Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 2 }, { id: "l2", quantity: 1 }], fees: "refund" }))
    const out = Effect.runSync(Fatoora.creditNote(refund, { ...note, reasonCodes: { byId: { delivery: "FC" } } }))
    expect(out.charges).toEqual([{ amount: "9.00", reason: "delivery", reasonCode: "FC", vat: { category: "S", rate: "15" } }])
    expect(Fatoora.totals(out)).toMatchObject({ taxExclusive: "63.36", vat: "8.15", taxInclusive: "71.51" })
  })

  it("a flat amount refund lists each reached line as one unit", () => {
    const refund = Effect.runSync(Order.refund(priced, { amount: 2000n }))
    const out = Effect.runSync(Fatoora.creditNote(refund, note))
    expect(out.lines.every((l) => l.quantity === "1")).toBe(true)
    expect(Fatoora.totals(out).taxExclusive).toBe(Money.toDecimal(refund.netAmounts.net, Currency.SAR))
  })

  it("rounds a credit note's VAT once per category, like the invoice", () => {
    // two lines of 0.03 net: 0.0045 VAT each would round to 0, but one S bucket of 0.06 × 15% = 0.009 rounds to 0.01
    const tiny = Effect.runSync(Order.price({ currency: Currency.SAR, lines: [
      { id: "a", name: "A", quantity: 1, unitPrice: 3n }, { id: "b", name: "B", quantity: 1, unitPrice: 3n }
    ] }).pipe(Effect.provide(policy)))
    const refund = Effect.runSync(Order.refund(tiny, { lines: [{ id: "a", quantity: 1 }, { id: "b", quantity: 1 }] }))
    expect(refund.standaloneVat).toBe(tiny.totals.vat)
    expect(Fatoora.totals(Effect.runSync(Fatoora.creditNote(refund, { ...note, priced: tiny }))).vat).toBe("0.01")
  })

  it("fails TotalsMismatch when the refund's totals are not what the credit note computes", () => {
    const refund = Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] }))
    const tampered = new Order.Refund({ ...refund, standaloneVat: refund.standaloneVat + 1n })
    const e = Effect.runSync(Fatoora.creditNote(tampered, note).pipe(Effect.flip))
    expect(e).toMatchObject({ _tag: "TotalsMismatch" })
  })

  it("rejects a refund of another order", () => {
    const refund = Effect.runSync(Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] }))
    const other = Effect.runSync(Order.price({ ...input, prepaid: 0n }).pipe(Effect.provide(policy)))
    expect(Effect.runSync(Fatoora.creditNote(refund, { ...note, priced: other }).pipe(Effect.flip))._tag).toBe("NotExpressible")
  })
})
