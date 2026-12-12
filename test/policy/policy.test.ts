import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Charge, Currency, Discount, InvalidInput, Order, PricingError, Preset, Pricing, Tax, Taxes, TaxesNotConfigured, Unit, UnitMismatch } from "../../src/index.js"

const SAR = Currency.SAR
const input = (over: Partial<Order.Input> = {}): Order.Input => ({
  currency: SAR, lines: [{ id: "A", quantity: 1, unitPrice: 11500n }], ...over
})

describe("Taxes: no safe default", () => {
  it.effect("fails TaxesNotConfigured with a fix when nothing is provided", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(Order.price(input()))
      expect(e).toBeInstanceOf(TaxesNotConfigured)
      expect(e._tag).toBe("TaxesNotConfigured")
      expect((e as TaxesNotConfigured).fix).toContain("Taxes.none")
    }))

  it.effect("Taxes.none waives it: lines are outside scope at 0%", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(input())
      expect(p.totals).toMatchObject({ vat: 0n, payable: 11500n })
      expect(p.line("A").tax).toEqual({ category: "O", bps: 0 })
      expect(p.policy.source.taxes).toBe("none")
    }).pipe(Effect.provide(Taxes.none)))

  it.effect("Taxes.with overrides one call: a 5% branch inside a 15% app", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(input({ lines: [{ id: "A", quantity: 1, unitPrice: 10000n, priceIncludesTax: false }] })).pipe(
        Taxes.with([Tax.vat({ bps: 500 })])
      )
      expect(p.totals).toMatchObject({ vat: 500n, payable: 10500n })
    }).pipe(Effect.provide(Preset.Ksa)))
})

describe("presets and options", () => {
  it.effect("Preset.Ksa: a line with no tax and no basis is 15% VAT inclusive", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(input())
      expect(p.totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, payable: 11500n })
      expect(p.policy.options.timeZone).toBe("Asia/Riyadh")
    }).pipe(Effect.provide(Preset.Ksa)))

  it("Pricing.merge is a deep merge: patching rounding.tax keeps rounding.price", () => {
    const o = Pricing.merge(Pricing.defaults, { rounding: { tax: "half-even" } })
    expect(o.rounding).toEqual({ price: "half-from-zero", tax: "half-even", discount: "half-from-zero" })
  })

  it("Pricing.merge rejects an unknown rounding mode", () => {
    expect(() => Pricing.merge(Pricing.defaults, { rounding: { tax: "round-ish" as never } })).toThrow()
  })

  it.effect("Pricing.withOptions changes one call, innermost wins; the app-wide preset is untouched", () =>
    Effect.gen(function*() {
      const one = { id: "A", quantity: 1, unitPrice: 10n, priceIncludesTax: false }
      const half = yield* Order.price(input({ lines: [one] }))                                       // 10 × 15% = 1.5 → 2 half-up
      const floored = yield* Order.price(input({ lines: [one] })).pipe(Pricing.withOptions({ rounding: { tax: "floor" } }))
      expect([half.totals.vat, floored.totals.vat]).toEqual([2n, 1n])
      expect(floored.policy.options.rounding.price).toBe("half-from-zero")
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("Preset.ksa(patch) patches the preset's options instead of replacing them", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(input({ lines: [{ id: "A", quantity: 1, unitPrice: 10n, priceIncludesTax: false }] }))
      expect(p.totals.vat).toBe(2n) // 1.5 half-even → 2
      expect(p.policy.options.pricesIncludeTax).toBe(true) // still the KSA preset underneath
    }).pipe(Effect.provide(Preset.ksa({ rounding: { tax: "half-even" } }))))

  it.effect("Preset.Generic is default options with no taxes", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(input())
      expect(p.totals.vat).toBe(0n)
    }).pipe(Effect.provide(Preset.Generic)))
})

describe("errors", () => {
  it.effect("an invalid order fails InvalidInput with every issue, path and fix", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(Order.price(input({ lines: [{ id: "A", quantity: 0, unitPrice: -5n }, { id: "A", quantity: 1, unitPrice: 1n }] })))
      expect(e).toBeInstanceOf(InvalidInput)
      const issues = (e as InvalidInput).issues
      expect(issues.map((i) => i.code)).toEqual(["count.notPositive", "price.negative", "line.duplicateId"])
      expect((e as InvalidInput).message).toContain("count.notPositive at lines.0.quantity")
      expect((e as InvalidInput).fix.length).toBeGreaterThan(0)
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("a price in pieces against a base in kilograms fails UnitMismatch", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(Order.price(input({ lines: [{ id: "A", quantity: 2, unitPrice: 100n, per: { quantity: 1, unit: Unit.kg } }] })))
      expect(e).toBeInstanceOf(UnitMismatch)
      expect((e as UnitMismatch).message).toContain("H87")
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("a malformed shape (a float quantity is fine to the schema, a string price is not) is InvalidInput", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(Order.price({ currency: SAR, lines: [{ id: "A", quantity: 1, unitPrice: "28.50" }] } as never))
      expect(e).toBeInstanceOf(InvalidInput)
      expect((e as InvalidInput).issues[0]!.code).toBe("input.invalid")
      expect((e as InvalidInput).issues[0]!.path).toEqual(["lines", 0, "unitPrice"])
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("a fractional quantity is count.notInteger with the unit-step fix", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(Order.price(input({ lines: [{ id: "A", quantity: 1.25, unitPrice: 100n }] })))
      expect((e as InvalidInput).issues[0]).toMatchObject({ code: "count.notInteger" })
      expect((e as InvalidInput).issues[0]!.fix).toContain("1250")
    }).pipe(Effect.provide(Preset.Ksa)))

  it("errors are schemas: they cross JSON and decode back to the same class", () => {
    const err = new InvalidInput({ issues: [{ code: "x.y", path: ["lines", 0], message: "m", fix: "f" }] })
    const back = Schema.decodeUnknownSync(PricingError)(JSON.parse(JSON.stringify(Schema.encodeSync(PricingError)(err))))
    expect(back).toBeInstanceOf(InvalidInput)
    expect(back).toEqual(err)
  })
})

describe("Priced", () => {
  const order = input({
    lines: [{ id: "A", quantity: 2, unitPrice: 10000n, priceIncludesTax: false, tax: Tax.vat({ bps: 1500 }) }],
    discounts: [Discount.percent({ id: "lunch", bps: 1000 })],
    charges: [Charge.amount({ id: "svc", amount: 1000n, basis: "exclusive", per: "order", tax: Tax.vat({ bps: 1500 }) })],
    merchant: "m-1"
  })

  it.effect("exposes discount(), charge(), line() by value or id; discounts are negative", () =>
    Effect.gen(function*() {
      const lunch = Discount.percent({ id: "lunch", bps: 1000 })
      const p = yield* Order.price(order)
      expect(p.discount(lunch).amount).toBe(-2000n)
      expect(p.discount("lunch").amount).toBe(-2000n)
      expect(p.charge("svc").amount).toBe(1000n)
      expect(p.line("A").merchandiseNet).toBe(20000n)
      expect(() => p.line("nope")).toThrow()
      expect(p.merchant).toBe("m-1")
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("encodes money as integer strings and decodes back to bigint; the hash survives", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(order)
      const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p)))
      expect(typeof wire.totals.payable).toBe("string")
      expect(wire.totals.payable).toBe(p.totals.payable.toString())
      const back = Schema.decodeUnknownSync(Order.Priced)(wire)
      expect(back).toBeInstanceOf(Order.Priced)
      expect(back.totals.payable).toBe(p.totals.payable)
      expect(back.hash).toBe(p.hash)
      expect(back.discount("lunch").amount).toBe(-2000n)
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("the hash covers the policy: the same order priced under other rounding hashes differently", () =>
    Effect.gen(function*() {
      const a = yield* Order.price(order)
      const b = yield* Order.price(order).pipe(Pricing.withOptions({ rounding: { tax: "floor" } }))
      const c = yield* Order.price(order)
      expect(a.hash).toBe(c.hash)
      expect(a.hash).not.toBe(b.hash)
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("quote protection: a mismatch is reported, never fixed; approved payable rounding closes it", () =>
    Effect.gen(function*() {
      const one = [{ id: "A", quantity: 1, unitPrice: 4n, priceIncludesTax: true }]
      const bad = yield* Order.price(input({ lines: one, quotedPayable: 4n }))
      expect(bad.totals.payable).toBe(3n)
      expect(bad.quote).toEqual({ quotedPayable: 4n, difference: -1n, canCapture: false })
      const ok = yield* Order.price(input({ lines: one, quotedPayable: 4n, payableRounding: { amount: 1n, approved: true } }))
      expect(ok.totals).toMatchObject({ payableRounding: 1n, payable: 4n })
      expect(ok.quote?.canCapture).toBe(true)
    }).pipe(Effect.provide(Preset.Ksa)))
})

describe("settlement: cash rounding, tip, payment method", () => {
  const cash = { increment: 5n, mode: "nearest" as const, only: ["cash"] }
  const one = [{ id: "A", quantity: 1, unitPrice: 10n, priceIncludesTax: false, tax: Tax.vat({ bps: 1500 }) }]

  it.effect("cash rounding applies only to the listed payment methods, as its own signed adjustment", () =>
    Effect.gen(function*() {
      // 0.10 net + 0.02 VAT = 0.12 → nearest 0.05 = 0.10 for cash; card pays the exact 0.12
      const c = yield* Order.price(input({ lines: one, cashRounding: cash, payment: { method: "cash" } }))
      const k = yield* Order.price(input({ lines: one, cashRounding: cash, payment: { method: "card" } }))
      expect([c.totals.cashRounding, c.totals.payable, c.totals.vat]).toEqual([-2n, 10n, 2n]) // VAT unchanged
      expect([k.totals.cashRounding, k.totals.payable]).toEqual([0n, 12n])
      const up = yield* Order.price(input({ lines: one, cashRounding: { increment: 5n, mode: "up" }, payment: { method: "cash" } }))
      expect(up.totals.payable).toBe(15n)
    }).pipe(Effect.provide(Preset.Ksa)))

  it.effect("a tip is never taxed: a fixed amount or a percentage of the pre- or post-tax total", () =>
    Effect.gen(function*() {
      const big = [{ id: "A", quantity: 1, unitPrice: 10000n, priceIncludesTax: false, tax: Tax.vat({ bps: 1500 }) }]
      const fixed = yield* Order.price(input({ lines: big, tip: { amount: 500n } }))
      const before = yield* Order.price(input({ lines: big, tip: { bps: 1000, of: "beforeTax" } }))
      const after = yield* Order.price(input({ lines: big, tip: { bps: 1000, of: "afterTax" } }))
      expect([fixed.totals.tip, before.totals.tip, after.totals.tip]).toEqual([500n, 1000n, 1150n])
      expect([fixed.totals.vat, after.totals.vat]).toEqual([1500n, 1500n])
      expect(after.totals.payable).toBe(11500n + 1150n)
    }).pipe(Effect.provide(Preset.Ksa)))
})
