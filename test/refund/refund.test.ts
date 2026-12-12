/**
 * Refunds IT-01..IT-06 from the golden notes, worked by hand in minor units (halalas),
 * plus PR-24: over any sequence of partial refunds the cumulative net, VAT, discounts,
 * fees and gross never pass their original balances, and a full reversal exhausts each.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import fc from "fast-check"
import { Charge, Currency, Discount, Fx, Money, Order, Pricing, Tax, Taxes } from "../../src/index.js"
import { orderArb, RUNS, SEED, price as priceArb } from "../property/gen.js"

const SAR = Currency.SAR
const vat = Tax.vat({ bps: 1500 })
const Policy = Layer.mergeAll(Pricing.layer({}), Taxes.layer([vat]))
const price = (input: Order.Input) => Effect.runSync(Order.price(input).pipe(Effect.provide(Policy)))
const line = (id: string, unitPrice: bigint, over: Partial<Order.Line> = {}): Order.Line => ({ id, quantity: 1, unitPrice, tax: vat, ...over })
const refund = (p: Order.Priced, r: Order.RefundRequest) => Effect.runSync(Order.refund(p, r))

describe("IT-01 full refund of a discounted invoice", () => {
  const p = price({ currency: SAR, lines: [line("a", 10000n, { discounts: [Discount.percent({ id: "ten", bps: 1000 })] })] })

  it("returns 103.50 and reverses net 90.00 and VAT 13.50, referencing the original", () => {
    expect(p.totals).toMatchObject({ taxExclusive: 9000n, vat: 1350n, taxInclusive: 10350n })
    const r = refund(p, { lines: [{ id: "a", quantity: 1 }] })
    expect(r.original).toBe(p.hash)
    expect(r.returnAmounts).toEqual({ goods: 10350n, fees: 0n, total: 10350n })
    expect(r.netAmounts).toEqual({ net: 9000n, vat: 1350n, discounts: 1000n, fees: 0n })
    expect(r.lines).toEqual([{ id: "a", quantity: 1, net: 9000n, discount: 1000n, charge: 0n, vat: 1350n, gross: 10350n }])
    expect(r.remaining).toEqual({ net: 0n, vat: 0n, discounts: 0n, fees: 0n, gross: 0n })
  })
})

describe("IT-02 partial refund uses the original discount allocation", () => {
  const p = price({
    currency: SAR,
    lines: [line("a", 10000n), line("b", 20000n)],
    discounts: [Discount.amount({ id: "coupon", amount: 3000n, basis: "exclusive", per: "order" })]
  })

  it("returning line a reverses net 90.00 + VAT 13.50 = 103.50: its frozen share 10.00 of the coupon, nothing re-applied", () => {
    expect(p.lines.map((l) => l.orderDiscountNet)).toEqual([1000n, 2000n])
    const r = refund(p, { lines: [{ id: "a", quantity: 1 }] })
    expect(r.lines).toEqual([{ id: "a", quantity: 1, net: 9000n, discount: 1000n, charge: 0n, vat: 1350n, gross: 10350n }])
    expect(r.returnAmounts.total).toBe(10350n)
    expect(r.remaining.gross).toBe(p.totals.taxInclusive - 10350n)
  })
})

describe("IT-03 unit refunds conserve the last halala", () => {
  // 3 × 0.10: net 0.30, VAT 0.045 → 0.05, gross 0.35. A standalone credit note for 0.10 carries VAT 0.015 → 0.02.
  const p = price({ currency: SAR, lines: [line("a", 10n, { quantity: 3 })] })
  const one = { lines: [{ id: "a", quantity: 1 }] }

  it("three single-unit refunds reverse VAT 0.02 + 0.01 + 0.02 = 0.05 and cash 0.12 + 0.11 + 0.12 = 0.35", () => {
    expect(p.totals).toMatchObject({ taxExclusive: 30n, vat: 5n, taxInclusive: 35n })
    const r1 = refund(p, one)
    const r2 = refund(p, { ...one, previous: [r1] })
    const r3 = refund(p, { ...one, previous: [r1, r2] })
    expect([r1, r2, r3].map((r) => r.netAmounts.vat)).toEqual([2n, 1n, 2n])
    expect([r1, r2, r3].map((r) => r.returnAmounts.total)).toEqual([12n, 11n, 12n])
    expect(r3.cumulative).toMatchObject({ net: 30n, vat: 5n, gross: 35n })
    expect(r3.remaining.gross).toBe(0n)
  })

  it("detects that separate credit notes would over-reverse the VAT by 0.01", () => {
    const r1 = refund(p, one)
    const r2 = refund(p, { ...one, previous: [r1] })
    const r3 = refund(p, { ...one, previous: [r1, r2] })
    expect([r1, r2, r3].map((r) => r.standaloneVat)).toEqual([2n, 2n, 2n])
    expect([r1, r2, r3].map((r) => r.cumulative.overReversal)).toEqual([0n, 0n, 1n])
  })

  it.effect("a fourth unit is over-refunded: RefundExceeded with what is left", () =>
    Effect.gen(function*() {
      const rs = [refund(p, { lines: [{ id: "a", quantity: 2 }] })]
      const err = yield* Effect.flip(Order.refund(p, { lines: [{ id: "a", quantity: 2 }], previous: rs }))
      expect(err).toMatchObject({ _tag: "RefundExceeded", what: "quantity", requested: 2n, available: 1n, path: ["lines", 0, "quantity"] })
    }))
})

describe("IT-04 historical tax treatment", () => {
  it.effect("refunds from the frozen result, whatever the policy and rates are now; survives JSON", () =>
    Effect.gen(function*() {
      const p = price({ currency: SAR, lines: [line("a", 10000n)] })
      const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p)))
      const frozen = Schema.decodeUnknownSync(Order.Priced)(wire)
      const now = Layer.mergeAll(Pricing.layer({ rounding: { tax: "floor" } }), Taxes.layer([Tax.vat({ bps: 500 })]))
      const r = yield* Order.refund(frozen, { lines: [{ id: "a", quantity: 1 }] }).pipe(Effect.provide(now))
      expect(r.netAmounts).toMatchObject({ net: 10000n, vat: 1500n })
      expect(r).toEqual(refund(p, { lines: [{ id: "a", quantity: 1 }] }))
      const back = Schema.decodeUnknownSync(Order.Refund)(JSON.parse(JSON.stringify(Schema.encodeSync(Order.Refund)(r))))
      expect(back).toEqual(r)
    }))
})

describe("IT-05 fee refundability is explicit", () => {
  // goods net 100.00, service fee net 10.00 at 15%: VAT 16.50, total 126.50
  const p = price({
    currency: SAR,
    lines: [line("a", 10000n)],
    charges: [Charge.amount({ id: "service", amount: 1000n, basis: "exclusive", per: "order", tax: vat })]
  })
  const all = { lines: [{ id: "a", quantity: 1 }] }

  it("goods only returns 115.00 when the fee is nonrefundable (the default)", () => {
    expect(p.totals.taxInclusive).toBe(12650n)
    const r = refund(p, all)
    expect(r.returnAmounts).toEqual({ goods: 11500n, fees: 0n, total: 11500n })
    expect(r.fees).toEqual([])
    expect(r.remaining).toMatchObject({ fees: 1000n, gross: 1150n })
  })

  it("fee-inclusive returns 126.50, with the fee's own share", () => {
    const r = refund(p, { ...all, fees: "refund" })
    expect(r.returnAmounts).toEqual({ goods: 11500n, fees: 1150n, total: 12650n })
    expect(r.fees).toEqual([{ index: 0, id: "service", tax: vat, net: 1000n, vat: 150n }])
    expect(r.remaining).toEqual({ net: 0n, vat: 0n, discounts: 0n, fees: 0n, gross: 0n })
  })

  it("a flat amount only reaches the fee when it is refundable", () => {
    expect(refund(p, { amount: 11500n }).returnAmounts.total).toBe(11500n)
    expect(refund(p, { amount: 12650n, fees: "refund" }).remaining.gross).toBe(0n)
  })
})

describe("IT-06 cumulative over-refund is blocked", () => {
  const p = price({ currency: SAR, lines: [line("a", 10000n)] }) // refundable gross 115.00

  it.effect("refund 80.00 then ask 40.00: rejected, with 35.00 left to request", () =>
    Effect.gen(function*() {
      const first = refund(p, { amount: 8000n })
      expect(first.netAmounts).toMatchObject({ vat: 1043n, net: 6957n }) // 80.00 × 15/115 = 10.43
      const err = yield* Effect.flip(Order.refund(p, { amount: 4000n, previous: [first] }))
      expect(err).toMatchObject({ _tag: "RefundExceeded", what: "amount", requested: 4000n, available: 3500n })
      if (err._tag !== "RefundExceeded") return
      expect(err.fix).toBe("Request at most 3500")
      const second = refund(p, { amount: 3500n, previous: [first] })
      expect(second.netAmounts).toMatchObject({ vat: 457n, net: 3043n })
      expect(second.cumulative).toMatchObject({ net: 10000n, vat: 1500n, gross: 11500n })
    }))
})

describe("input checks", () => {
  const p = price({ currency: SAR, lines: [line("a", 100n)] })
  const codes = (r: Order.RefundRequest) => Effect.runSync(Effect.flip(Order.refund(p, r))) as { issues: ReadonlyArray<{ code: string }> }

  it("names the problem", () => {
    expect(codes({ lines: [] }).issues[0]?.code).toBe("refund.empty")
    expect(codes({ lines: [{ id: "zz", quantity: 1 }] }).issues[0]?.code).toBe("refund.unknownLine")
    expect(codes({ lines: [{ id: "a", quantity: 1 }, { id: "a", quantity: 1 }] }).issues[0]?.code).toBe("refund.duplicateLine")
    expect(codes({ lines: [{ id: "a", quantity: 0.5 }] }).issues[0]?.code).toBe("count.notInteger")
    expect(codes({ lines: [{ id: "a", quantity: 0 }] }).issues[0]?.code).toBe("count.notPositive")
    expect(codes({ amount: 0n }).issues[0]?.code).toBe("refund.amountInvalid")
    const other = refund(price({ currency: SAR, lines: [line("a", 200n)] }), { amount: 10n })
    expect(codes({ amount: 10n, previous: [other] }).issues[0]?.code).toBe("refund.foreign")
  })
})

describe("refunds in a report currency", () => {
  it.effect("reuse the frozen rate; the pieces add up to the original report totals", () =>
    Effect.gen(function*() {
      const p = yield* Order.price({ currency: Currency.USD, reportCurrencies: [SAR], lines: [{ id: "a", quantity: 3, unitPrice: 333n }] }).pipe(
        Effect.provide(Layer.mergeAll(Policy, Fx.fixed({ base: SAR, rates: { USD: { from: 100, to: 375 } } })))
      )
      const r1 = refund(p, { lines: [{ id: "a", quantity: 1 }] })
      const r2 = refund(p, { lines: [{ id: "a", quantity: 2 }], previous: [r1] })
      const rep = p.fx!.reports![0]!
      expect(r1.fx?.reports[0]).toMatchObject({ currency: SAR, ratio: { from: 100, to: 375 } })
      expect(r1.fx!.reports[0]!.net + r2.fx!.reports[0]!.net).toBe(rep.taxExclusive)
      expect(r1.fx!.reports[0]!.vat + r2.fx!.reports[0]!.vat).toBe(rep.vat)
      expect(r2.fx!.reports[0]!.gross + r1.fx!.reports[0]!.gross).toBe(rep.taxInclusive)
    }))
})

describe("PR-24 refund conservation across a sequence", () => {
  const step = fc.record({ byLines: fc.boolean(), pick: fc.nat(), size: fc.nat() })

  it("never passes a balance, and a full reversal exhausts each exactly", () => {
    fc.assert(fc.property(orderArb, fc.array(step, { maxLength: 6 }), (input, steps) => {
      const p = priceArb(input)
      const original = {
        net: p.totals.taxExclusive,
        vat: p.totals.vat,
        discounts: p.lines.reduce((s, l) => s + l.itemDiscountNet + l.orderDiscountNet, 0n),
        fees: p.totals.documentChargeNet,
        gross: p.totals.taxInclusive
      }
      const left = new Map(p.lines.map((l) => [l.id, l.quantity]))
      const done: Array<Order.Refund> = []
      const next = (r: Order.RefundRequest) => {
        const out = refund(p, { ...r, previous: done, fees: "refund" })
        done.push(out)
        for (const k of ["net", "vat", "discounts", "fees", "gross"] as const) expect(out.cumulative[k]).toBeLessThanOrEqual(original[k])
        expect(out.cumulative.gross).toBe(out.cumulative.net + out.cumulative.vat)
        return out
      }
      for (const s of steps) {
        const open = p.lines.filter((l) => left.get(l.id)! > 0)
        const gross = original.gross - (done.at(-1)?.cumulative.gross ?? 0n)
        if (s.byLines && open.length > 0) {
          const l = open[s.pick % open.length]!
          const q = 1 + (s.size % left.get(l.id)!)
          left.set(l.id, left.get(l.id)! - q)
          next({ lines: [{ id: l.id, quantity: q }] })
        } else if (gross > 0n) {
          next({ amount: 1n + (BigInt(s.size) * 7919n) % gross })
        }
      }
      const rest = p.lines.filter((l) => left.get(l.id)! > 0).map((l) => ({ id: l.id, quantity: left.get(l.id)! }))
      if (rest.length > 0) next({ lines: rest })
      expect(done.at(-1)!.cumulative).toMatchObject(original) // every line is fully refunded by now
      // original line allocations are preserved: no line gives back more than it took
      for (const l of p.lines) {
        const sum = (k: "net" | "vat") => done.reduce((s, r) => s + r.lines.filter((x) => x.id === l.id).reduce((t, x) => t + x[k], 0n), 0n)
        expect(sum("net")).toBeLessThanOrEqual(l.effectiveNet)
        expect(sum("vat")).toBeLessThanOrEqual(l.attributedVat)
      }
    }), { seed: SEED, numRuns: RUNS })
  })
})
