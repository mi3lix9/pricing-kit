/**
 * Property tests PR-01..PR-23 over generated carts (PR-24, refunds, is a later round).
 * Fixed seed and run count: a failure prints the counterexample and is reproducible.
 * Oracles are plain `bigint` integer formulas, independent of the engine's Rational code.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import fc from "fast-check"
import { Charge, Currency, Discount, Money, Order, Pricing, Tax, Taxes, Unit } from "../../src/index.js"
import { deepFreeze, orderArb, plainArb, price, RUNS, SEED } from "./gen.js"

const run = { seed: SEED, numRuns: RUNS }
const prop = <T>(arb: fc.Arbitrary<T>, f: (x: T) => void) => fc.assert(fc.property(arb, (x) => { f(x) }), run)
const sum = (xs: Iterable<bigint>) => { let s = 0n; for (const x of xs) s += x; return s }
/** HALF_UP of net × bps / 10000 for non-negative integers, without Rational. */
const halfUp = (net: bigint, bps: number) => (2n * net * BigInt(bps) + 10000n) / 20000n
const same = (a: Tax.Tax, b: Tax.Tax) => a.category === b.category && a.bps === b.bps

describe("property tests", () => {
  it("PR-01 every line reconciles", () => prop(orderArb, (o) => {
    for (const l of price(o).lines) {
      expect(l.invoiceNet).toBe(l.merchandiseNet - l.itemDiscountNet + l.itemChargeNet)
      expect(l.effectiveNet).toBe(l.invoiceNet - l.orderDiscountNet)
    }
  }))

  it("PR-02 invoice net reconciles", () => prop(orderArb, (o) => {
    const p = price(o)
    const t = p.totals
    expect(t.lineNetTotal).toBe(sum(p.lines.map((l) => l.invoiceNet)))
    expect(t.lineNetTotal - t.documentDiscountNet + t.documentChargeNet).toBe(t.taxExclusive)
    expect(t.taxExclusive).toBe(sum(p.taxes.map((b) => b.net)))
  }))

  it("PR-03 bucket bases reconcile", () => prop(orderArb, (o) => {
    const p = price(o)
    for (const b of p.taxes) {
      const lines = sum(p.lines.filter((l) => same(l.tax, b.tax)).map((l) => l.invoiceNet))
      const disc = sum(p.documentDiscounts.filter((d) => same(d.tax, b.tax)).map((d) => d.net))
      const chg = sum(p.documentCharges.filter((c) => same(c.tax, b.tax)).map((c) => c.net))
      expect(b.net).toBe(lines - disc + chg)
    }
  }))

  it("PR-04 each bucket's VAT is HALF_UP of its own net, never a sum of rounded lines", () => prop(orderArb, (o) => {
    for (const b of price(o).taxes) expect(b.vat).toBe(halfUp(b.net, b.tax.bps))
  }))

  it("PR-05 invoice VAT is the sum of bucket VAT", () => prop(orderArb, (o) => {
    const p = price(o)
    expect(p.totals.vat).toBe(sum(p.taxes.map((b) => b.vat)))
  }))

  it("PR-06 gross and payable reconcile", () => prop(fc.tuple(orderArb, fc.double({ min: 0, max: 1, noNaN: true })), ([o, frac]) => {
    const total = price(o).totals.taxInclusive
    const prepaid = (total * BigInt(Math.round(frac * 1000))) / 1000n
    const p = price({ ...o, prepaid, payableRounding: { amount: 0n } })
    const t = p.totals
    expect(t.taxExclusive + t.vat).toBe(t.taxInclusive)
    expect(t.taxInclusive - t.prepaid + t.payableRounding + t.cashRounding + t.tip).toBe(t.payable)
  }))

  it("PR-07 discount allocation conserves net money", () => prop(orderArb, (o) => {
    const p = price(o)
    for (const a of p.adjustments.filter((x) => x.scope === "order" && x.kind === "discount")) {
      expect(a.appliedNet).toBe(sum(a.allocations!.map((x) => x.net)))
      expect(a.appliedNet).toBe(sum(p.documentDiscounts.filter((d) => d.id === a.id).map((d) => d.net)))
    }
    expect(p.totals.documentDiscountNet).toBe(sum(p.lines.map((l) => l.orderDiscountNet)))
  }))

  it("PR-08 a gross coupon's allocated gross equals the capped gross requested", () =>
    prop(fc.tuple(plainArb, fc.bigInt({ min: 0n, max: 400000n })), ([o, gross]) => {
      const p = price({ ...o, discounts: [Discount.amount({ id: "g", amount: gross, basis: "inclusive", per: "order" })] })
      const adj = p.adjustments.find((a) => a.id === "g")!
      const exactCap = sum(o.lines.map((l) => (l.unitPrice as bigint) * 115n)) / 100n // floor of the exact gross capacity
      expect(adj.appliedGross).toBe(gross < exactCap ? gross : exactCap)
    }))

  it("PR-09 attributed VAT conserves invoice VAT", () => prop(orderArb, (o) => {
    const p = price(o)
    expect(sum(p.lines.map((l) => l.attributedVat)) + sum(p.documentCharges.map((c) => c.attributedVat))).toBe(p.totals.vat)
  }))

  it("PR-10 no negative sale line, charge or bucket", () => prop(orderArb, (o) => {
    const p = price(o)
    for (const l of p.lines) for (const v of [l.effectiveNet, l.itemDiscountNet, l.orderDiscountNet, l.itemChargeNet, l.invoiceNet, l.lineVat, l.attributedVat]) expect(v >= 0n).toBe(true)
    for (const b of p.taxes) expect(b.net >= 0n && b.vat >= 0n).toBe(true)
    for (const c of p.documentCharges) expect(c.net >= 0n).toBe(true)
  }))

  it("PR-11 ineligible and zero-weight lines receive nothing", () => prop(orderArb, (o) => {
    const p = price(o)
    for (const d of o.discounts ?? []) {
      const a = p.adjustments.find((x) => x.scope === "order" && x.id === d.id)!
      const got = new Map(a.allocations!.map((x) => [x.lineId, x.net]))
      for (const l of o.lines) {
        if (d.eligible !== undefined && !d.eligible.includes(l.id)) expect(got.has(l.id)).toBe(false)
      }
      for (const l of p.lines) if (l.invoiceNet - l.orderDiscountNet < 0n) throw new Error("negative remainder")
    }
    const zero = price({ ...o, lines: [...o.lines, { id: "Z0", quantity: 1, unitPrice: 0n, tax: Tax.vat({ bps: 1500 }) }], discounts: [Discount.amount({ id: "z", amount: 777n, basis: "exclusive", per: "order" })], charges: [] })
    expect(zero.line("Z0").orderDiscountNet).toBe(0n)
  }))

  it("PR-12 repeatability: same input and policy give the same result and hash", () => prop(orderArb, (o) => {
    const a = price(o)
    const b = price(structuredClone(o))
    expect(b).toEqual(a)
    expect(b.hash).toBe(a.hash)
  }))

  it("PR-13 the input is left deeply unchanged", () => prop(orderArb, (o) => {
    const before = JSON.stringify(o, (_, v) => (typeof v === "bigint" ? `${v}n` : v))
    price(deepFreeze(structuredClone(o))) // a write to a frozen input throws in strict mode
    expect(JSON.stringify(o, (_, v) => (typeof v === "bigint" ? `${v}n` : v))).toBe(before)
  }))

  it("PR-14 line order does not matter, adjustment order does", () => prop(fc.tuple(orderArb, fc.integer()), ([o, k]) => {
    const rotated = o.lines.length === 0 ? o : { ...o, lines: [...o.lines.slice(k % o.lines.length), ...o.lines.slice(0, k % o.lines.length)] }
    expect(price(rotated)).toEqual(price(o))
  }))

  it("PR-15 zero discounts and zero charges change nothing", () => prop(orderArb, (o) => {
    const base = price(o)
    const padded = price({
      ...o,
      lines: o.lines.map((l) => ({ ...l, discounts: [...(l.discounts ?? []), Discount.percent({ id: "zero-d", bps: 0 })], charges: [...(l.charges ?? []), Charge.percent({ id: "zero-c", bps: 0 })] })),
      discounts: [...(o.discounts ?? []), Discount.amount({ id: "zero-od", amount: 0n, basis: "exclusive", per: "order" })],
      charges: [...(o.charges ?? []), Charge.amount({ id: "zero-oc", amount: 0n, basis: "exclusive", per: "order", tax: Tax.vat({ bps: 1500 }) })]
    })
    expect(padded.totals).toEqual(base.totals)
  }))

  it("PR-16 a bigger fixed discount never raises the payable (same-rate basket)", () =>
    prop(fc.tuple(plainArb, fc.bigInt({ min: 0n, max: 200000n }), fc.bigInt({ min: 0n, max: 200000n })), ([o, a, b]) => {
      const [lo, hi] = a < b ? [a, b] : [b, a]
      const pay = (x: bigint) => price({ ...o, discounts: [Discount.amount({ id: "d", amount: x, basis: "exclusive", per: "order" })] }).totals.payable
      expect(pay(hi) <= pay(lo)).toBe(true)
    }))

  it("PR-17 a bigger fixed same-category charge never lowers the total", () =>
    prop(fc.tuple(plainArb, fc.bigInt({ min: 0n, max: 50000n }), fc.bigInt({ min: 0n, max: 50000n })), ([o, a, b]) => {
      const [lo, hi] = a < b ? [a, b] : [b, a]
      const pay = (x: bigint) => price({ ...o, charges: [Charge.amount({ id: "c", amount: x, basis: "exclusive", per: "order", tax: Tax.vat({ bps: 1500 }) })] }).totals.payable
      expect(pay(hi) >= pay(lo)).toBe(true)
    }))

  it("PR-18 representable inclusive and exclusive prices price identically", () =>
    prop(fc.tuple(fc.bigInt({ min: 1n, max: 5000n }), fc.integer({ min: 1, max: 9 })), ([k, qty]) => {
      const net = k * 20n // a multiple of 20 minor units makes ×1.15 exact
      const mk = (unitPrice: bigint, priceIncludesTax: boolean): Order.Input => ({
        currency: Currency.SAR, lines: [{ id: "A", quantity: qty, unitPrice, tax: Tax.vat({ bps: 1500 }), priceIncludesTax }]
      })
      const a = price(mk(net, false)).totals
      const b = price(mk((net * 115n) / 100n, true)).totals
      expect(b).toEqual(a)
    }))

  it("PR-19 money formats as a fixed two-decimal string and survives JSON exactly", () => prop(orderArb, (o) => {
    const p = price(o)
    for (const v of Object.values(p.totals)) expect(Money.toDecimal(v, Currency.SAR)).toMatch(/^-?\d+\.\d{2}$/)
    expect(Money.toDecimal(0n, Currency.SAR)).toBe("0.00")
    const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p)))
    expect(wire.totals.payable).toBe(p.totals.payable.toString())
    expect(Schema.decodeUnknownSync(Order.Priced)(wire)).toEqual(p)
  }))

  it("PR-20 the Effect shell and the pure engine agree exactly", () => {
    const layer = Layer.mergeAll(Pricing.layer({}), Taxes.layer([Tax.vat({ bps: 1500 })]))
    prop(orderArb, (o) => {
      const viaEffect = Effect.runSync(Order.price(o).pipe(Effect.provide(layer)))
      const { pricedAt, ...rest } = viaEffect // the shell records the Clock's instant; the pure engine has none
      expect(pricedAt).toBeDefined()
      expect({ ...rest }).toEqual({ ...price(o) })
    })
  })

  it("PR-21 exempt, zero-rated and outside-scope never merge at 0%", () => prop(plainArb, (o) => {
    const p = price({
      ...o,
      lines: [...o.lines, { id: "Ze", quantity: 1, unitPrice: 100n, tax: Tax.zero() }, { id: "Ex", quantity: 1, unitPrice: 100n, tax: Tax.exempt() }, { id: "Oo", quantity: 1, unitPrice: 100n, tax: Tax.outOfScope() }]
    })
    expect(p.taxes.map((b) => b.tax.category)).toEqual(["E", "O", "S", "Z"])
  }))

  it("PR-22 large values and fine prices match an independent bigint oracle", () =>
    prop(fc.tuple(fc.bigInt({ min: 0n, max: 10n ** 18n }), fc.integer({ min: 1, max: 99999 }), fc.constantFrom(1, 100, 10000, 1000000)), ([unitPrice, steps, per]) => {
      const p = price({ currency: Currency.SAR, lines: [{ id: "A", quantity: steps, unit: Unit.kg, unitPrice, per: { quantity: per, unit: Unit.kg }, tax: Tax.vat({ bps: 1500 }), priceIncludesTax: false }] })
      // unitPrice × (steps ÷ 10^3 kg) ÷ per kg, rounded half-up once
      const num = unitPrice * BigInt(steps)
      const den = 1000n * BigInt(per)
      expect(p.line("A").merchandiseNet).toBe((2n * num + den) / (2n * den))
      expect(p.totals.vat).toBe(halfUp(p.totals.taxExclusive, 1500))
    }))

  it("PR-23 split equals merged only where rounding boundaries are unchanged; R-17 vs R-18 is the counterexample", () => {
    const vat = Tax.vat({ bps: 1500 })
    const merged = price({ currency: Currency.SAR, lines: [{ id: "A", quantity: 10, unitPrice: 1n, tax: vat, priceIncludesTax: true }] })
    const split = price({ currency: Currency.SAR, lines: Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, quantity: 1, unitPrice: 1n, tax: vat, priceIncludesTax: true })) })
    expect([merged.totals.payable, split.totals.payable]).toEqual([10n, 12n]) // 0.10 vs 0.12: not equal, by design
    prop(fc.tuple(fc.bigInt({ min: 1n, max: 5000n }), fc.integer({ min: 2, max: 8 })), ([k, n]) => {
      const unitPrice = k * 20n // VAT per unit is exact, so no rounding boundary moves
      const m = price({ currency: Currency.SAR, lines: [{ id: "A", quantity: n, unitPrice, tax: vat, priceIncludesTax: false }] })
      const s = price({ currency: Currency.SAR, lines: Array.from({ length: n }, (_, i) => ({ id: `${i}`, quantity: 1, unitPrice, tax: vat, priceIncludesTax: false })) })
      expect(s.totals).toEqual(m.totals)
    })
  })
})

