/**
 * Multi-currency: FX conversion is exact (unrounded until the line amount), a fixed
 * price in the order currency wins, a missing rate is a typed error, report
 * currencies get their own rounded totals, and everything survives JSON.
 * Expected values are worked by hand in the comments.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Currencies, Currency, Fx, FxRates, Money, Order, Pricing, Tax, Taxes } from "../../src/index.js"

const { SAR, USD } = Currency
const vat = Tax.vat({ bps: 1500 })
const Policy = Layer.mergeAll(Pricing.layer({}), Taxes.layer([vat]))
const Rates = Fx.fixed({ base: SAR, rates: { USD: { from: 100, to: 375 } } }) // 1.00 USD = 3.75 SAR

const line = (id: string, unitPrice: NonNullable<Order.Line["unitPrice"]>, quantity = 1): Order.Line =>
  ({ id, quantity, unitPrice, tax: Tax.outOfScope() })

const price = (input: Order.Input, ...layers: ReadonlyArray<Layer.Layer<never>>) =>
  Order.price(input).pipe(Effect.provide(Layer.mergeAll(Policy, ...layers)))

describe("currency input", () => {
  it.effect("accepts the JSON code and keeps Currency.SAR working", () =>
    Effect.gen(function*() {
      const a = yield* price({ currency: "SAR", lines: [line("a", 100n)] })
      const b = yield* price({ currency: SAR, lines: [line("a", 100n)] })
      expect(a.currency).toEqual(SAR)
      expect(a.hash).toBe(b.hash)
    }))

  it.effect("an unknown code is currency.unknown; Currencies.layer registers custom ones", () =>
    Effect.gen(function*() {
      const err = yield* Effect.flip(price({ currency: "PTS", lines: [line("a", 100n)] }))
      expect(err).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "currency.unknown", path: ["currency"] }] })
      const pts = Currency.make({ code: "PTS", exponent: 0 })
      const ok = yield* price({ currency: "PTS", lines: [line("a", 100n)] }, Currencies.layer([pts]))
      expect(ok.currency).toEqual(pts)
    }))
})

describe("FX conversion", () => {
  it.effect("converts unrounded and rounds once at the line: 3 × 3.33 USD × 3.75 = 37.4625 → 37.46, not 3 × 12.49", () =>
    Effect.gen(function*() {
      // 333 × 3 × 375 / 100 = 3746.25 → 3746 (rounding each unit first would give 1249 × 3 = 3747)
      const p = yield* price({ currency: SAR, lines: [line("a", Money.make(333n, USD), 3)] }, Rates)
      expect(p.line("a").merchandiseNet).toBe(3746n)
      expect(p.totals.payable).toBe(3746n)
      expect(p.fx?.rates).toMatchObject([{ from: USD, to: SAR, ratio: { from: 100, to: 375 }, feeBps: 0, lines: ["a"] }])
    }))

  it.effect("applies the fee to the rate before rounding: 10.00 USD × 3.75 × 1.02 = 38.25", () =>
    Effect.gen(function*() {
      const p = yield* price({ currency: SAR, lines: [line("a", Money.make(1000n, USD))] }, Fx.fixed({ base: SAR, rates: { USD: { from: 100, to: 375 } }, fee: 200 }))
      expect(p.totals.payable).toBe(3825n)
      expect(p.fx?.rates[0]?.feeBps).toBe(200)
      // 333 × 3 × 3.75 × 1.02 = 3821.175 → 3821
      const q = yield* price({ currency: SAR, lines: [line("a", Money.make(333n, USD), 3)] }, Fx.fixed({ base: SAR, rates: { USD: { from: 100, to: 375 } }, fee: 200 }))
      expect(q.totals.payable).toBe(3821n)
    }))

  it.effect("per-currency rounding mode: 3 × 3.33 USD rounds up with ceil", () =>
    Effect.gen(function*() {
      const p = yield* price({ currency: SAR, lines: [line("a", Money.make(333n, USD), 3)] }, Fx.fixed({ base: SAR, rates: { USD: { from: 100, to: 375 } }, rounding: { USD: "ceil" } }))
      expect(p.totals.payable).toBe(3747n) // 3746.25 ceil
      expect(p.fx?.rates[0]?.rounding).toBe("ceil")
    }))

  it.effect("the inverse pair works too: a SAR price in a USD order", () =>
    Effect.gen(function*() {
      // 37.50 SAR → 3750 × 100/375 = 1000 USD cents
      const p = yield* price({ currency: USD, lines: [line("a", Money.make(3750n, SAR))] }, Rates)
      expect(p.totals.payable).toBe(1000n)
    }))

  it.effect("a fixed price in the order currency wins over conversion and needs no rate", () =>
    Effect.gen(function*() {
      const p = yield* price({ currency: SAR, lines: [line("a", { SAR: 2800n, USD: 700n }, 2)] })
      expect(p.totals.payable).toBe(5600n)
      expect(p.fx).toBeUndefined()
    }))

  it.effect("a per-currency map without the order currency converts from the first priced currency with a rate", () =>
    Effect.gen(function*() {
      const p = yield* price({ currency: SAR, lines: [line("a", { AED: 2700n, USD: 1000n })] }, Rates)
      expect(p.totals.payable).toBe(3750n)
    }))

  it.effect("a price in the order currency written as Money is not converted", () =>
    Effect.gen(function*() {
      const p = yield* price({ currency: SAR, lines: [line("a", Money.make(2800n, SAR))] })
      expect(p.totals.payable).toBe(2800n)
      expect(p.fx).toBeUndefined()
    }))

  it.effect("VAT is computed on the converted net, rounded once per bucket", () =>
    Effect.gen(function*() {
      const p = yield* price({ currency: SAR, lines: [{ id: "a", quantity: 1, unitPrice: Money.make(1000n, USD) }] }, Rates)
      expect(p.totals).toMatchObject({ taxExclusive: 3750n, vat: 563n, taxInclusive: 4313n }) // 562.5 → 563
    }))
})

describe("missing rates", () => {
  it.effect("fails FxRateMissing with a message and a fix", () =>
    Effect.gen(function*() {
      const err = yield* Effect.flip(price({ currency: SAR, lines: [line("a", Money.make(1000n, USD))] }))
      expect(err).toMatchObject({ _tag: "FxRateMissing", from: "USD", to: "SAR", path: ["lines", 0, "unitPrice"] })
      if (err._tag !== "FxRateMissing") return
      expect(err.message).toBe("No USD→SAR rate")
      expect(err.fix).toContain("Fx.fixed({ base: Currency.SAR")
    }))

  it.effect("a base that does not match the pair is still missing", () =>
    Effect.gen(function*() {
      const err = yield* Effect.flip(price({ currency: SAR, lines: [line("a", Money.make(1000n, USD))] }, Fx.fixed({ base: SAR, rates: { EUR: { from: 100, to: 400 } } })))
      expect(err._tag).toBe("FxRateMissing")
    }))

  it.effect("Fx.layer takes a custom effectful source", () =>
    Effect.gen(function*() {
      const seen: Array<string> = []
      const source = Fx.layer({
        rate: (from, to) => Effect.sync(() => { seen.push(`${from.code}>${to.code}`); return { from: 1, to: 4, feeBps: 0, source: "desk" } })
      })
      const p = yield* price({ currency: SAR, lines: [line("a", Money.make(250n, USD)), line("b", Money.make(100n, USD))] }, source)
      expect(p.totals.payable).toBe(1400n)
      expect(seen).toEqual(["USD>SAR"]) // one lookup per pair
      expect(p.fx?.rates[0]).toMatchObject({ source: "desk", lines: ["a", "b"] })
    }))

  it.effect("FxRates.Service defaults to no rates", () =>
    Effect.gen(function*() {
      const src = yield* FxRates.Service
      expect(yield* src.rate(USD, SAR)).toBeUndefined()
    }))
})

describe("report currencies", () => {
  const input: Order.Input = { currency: USD, reportCurrencies: [SAR], lines: [{ id: "a", quantity: 3, unitPrice: 333n }] }

  it.effect("sums converted buckets in their own currency (BT-111): net 9.99 → 37.46, VAT 1.50 → 5.63", () =>
    Effect.gen(function*() {
      const p = yield* price(input, Rates)
      expect(p.totals).toMatchObject({ taxExclusive: 999n, vat: 150n, taxInclusive: 1149n }) // 149.85 → 150
      // 999 × 3.75 = 3746.25 → 3746; 150 × 3.75 = 562.5 → 563
      expect(p.fx?.reports).toMatchObject([{ currency: SAR, ratio: { from: 100, to: 375 }, taxExclusive: 3746n, vat: 563n, taxInclusive: 4309n }])
      expect(p.fx?.rates).toEqual([]) // no line needed a rate
    }))

  it.effect("a report currency equal to the order currency repeats the totals and needs no rate", () =>
    Effect.gen(function*() {
      const p = yield* price({ ...input, reportCurrencies: [USD] })
      expect(p.fx?.reports).toMatchObject([{ currency: USD, taxExclusive: 999n, vat: 150n, taxInclusive: 1149n }])
    }))

  it.effect("a missing report rate is FxRateMissing at reportCurrencies", () =>
    Effect.gen(function*() {
      const err = yield* Effect.flip(price(input))
      expect(err).toMatchObject({ _tag: "FxRateMissing", from: "USD", to: "SAR", path: ["reportCurrencies", 0] })
    }))
})

describe("JSON", () => {
  it.effect("fx, with rates and reports, round-trips and is in the hash", () =>
    Effect.gen(function*() {
      const input: Order.Input = { currency: SAR, reportCurrencies: [USD], lines: [{ id: "a", quantity: 3, unitPrice: Money.make(333n, USD) }] }
      const p = yield* price(input, Rates)
      const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p)))
      expect(wire.fx.rates[0].from.code).toBe("USD")
      expect(Schema.decodeUnknownSync(Order.Priced)(wire)).toEqual(p)
      const other = yield* price(input, Fx.fixed({ base: SAR, rates: { USD: { from: 100, to: 376 } } }))
      expect(other.hash).not.toBe(p.hash)
    }))

  it("a foreign price and a per-currency map are valid Order.Input JSON", () => {
    const wire = { currency: "SAR", lines: [{ id: "a", quantity: 1, unitPrice: { amount: "1000", currency: USD } }, { id: "b", quantity: 1, unitPrice: { SAR: "2800", AED: "2700" } }] }
    const input = Schema.decodeUnknownSync(Order.Input)(wire)
    expect(input.lines[0]?.unitPrice).toEqual(Money.make(1000n, USD))
    expect(input.lines[1]?.unitPrice).toEqual({ SAR: 2800n, AED: 2700n })
    expect(Schema.encodeSync(Order.Input)(input)).toEqual(wire)
  })
})
