/**
 * The golden invariants, extended to stacked taxes: generated carts get random levies on lines and order
 * charges. Oracles are plain `bigint` formulas.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import fc from "fast-check"
import { Engine } from "../../src/advanced.js"
import { Levy, Order, Pricing } from "../../src/index.js"
import { orderArb, price, RUNS, SEED, taxes } from "../property/gen.js"

const run = { seed: SEED, numRuns: RUNS }
const sum = (xs: Iterable<bigint>) => { let s = 0n; for (const x of xs) s += x; return s }
const halfUp = (net: bigint, bps: number) => (2n * net * BigInt(bps) + 10000n) / 20000n

const pick = fc.record({
  muni: fc.constantFrom(undefined, "additive" as const, "inclusive" as const),
  tour: fc.boolean(),
  fee: fc.boolean()
}).map((x): ReadonlyArray<Levy.Levy> => [
  ...(x.muni === undefined ? [] : [Levy[x.muni]({ id: "muni", bps: 500 })]),
  ...(x.tour ? [Levy.additive({ id: "tour", bps: 200 })] : []),
  ...(x.fee ? [Levy.inclusive({ id: "fee", bps: 1000 })] : [])
])

/** An inclusive levy can leave a proportional charge without value to share, which is a rejected order, not a case to price. */
const prices = (o: Order.Input): boolean => Engine.compute(o, { options: Pricing.defaults, taxes })._tag === "Success"

/** A generated cart whose lines and order charges carry random levies. */
const leviedArb = orderArb.chain((o) =>
  fc.tuple(fc.tuple(...o.lines.map(() => pick)), fc.tuple(...(o.charges ?? []).map(() => pick))).map(([ls, cs]): Order.Input => ({
    ...o,
    lines: o.lines.map((l, i) => ({ ...l, levies: ls[i]! })),
    charges: (o.charges ?? []).map((c, i) => ({ ...c, levies: cs[i]! }))
  }))
).filter(prices)
const additiveOnly = (o: Order.Input): Order.Input => ({
  ...o,
  lines: o.lines.map((l) => ({ ...l, levies: (l.levies ?? []).filter((x) => x.basis === "additive") })),
  charges: (o.charges ?? []).map((c) => ({ ...c, levies: (c.levies ?? []).filter((x) => x.basis === "additive") }))
})
const stripped = (o: Order.Input): Order.Input => ({
  ...o,
  lines: o.lines.map(({ levies: _l, ...l }) => l),
  charges: (o.charges ?? []).map(({ levies: _l, ...c }) => c)
})

const prop = (f: (o: Order.Input, p: Order.Priced) => void) =>
  fc.assert(fc.property(leviedArb, (o) => { f(o, price(o)) }), run)

describe("stacked taxes: invariants", () => {
  it("each levy bucket is HALF_UP of its own net, and the buckets add up to totals.levy", () => prop((_, p) => {
    for (const b of p.levies ?? []) expect(b.amount).toBe(halfUp(b.net, b.bps))
    expect(p.totals.levy).toBe(p.levies === undefined ? undefined : sum(p.levies.map((b) => b.amount)))
  }))

  it("a bucket's net is the effective net of the lines and charges that carry it", () => prop((o, p) => {
    for (const b of p.levies ?? []) {
      const key = (x: { id: string; bps: number }) => x.id === b.id && x.bps === b.bps
      const lines = sum(o.lines.filter((l) => (l.levies ?? []).some(key)).map((l) => p.line(l.id).effectiveNet))
      const charges = sum(p.documentCharges.map((c, i) => ({ c, i })).filter(({ c }) => (o.charges ?? []).find((x) => x.id === c.id)?.levies?.some(key) === true).map(({ c }) => c.net))
      expect(b.net).toBe(lines + charges)
    }
  }))

  it("line and charge shares add up to their bucket", () => prop((_, p) => {
    for (const b of p.levies ?? []) {
      const shares = [...p.lines, ...p.documentCharges].flatMap((x) => x.levies ?? []).filter((x) => x.id === b.id && x.bps === b.bps)
      expect(sum(shares.map((x) => x.amount))).toBe(b.amount)
    }
  }))

  it("taxInclusive = taxExclusive + VAT + levies, and payable follows", () => prop((_, p) => {
    expect(p.totals.taxInclusive).toBe(p.totals.taxExclusive + p.totals.vat + (p.totals.levy ?? 0n))
    expect(p.totals.vat).toBe(sum(p.taxes.map((b) => b.vat)))
    expect(sum(p.lines.map((l) => l.attributedGross)) + sum(p.documentCharges.map((c) => c.net + c.attributedVat + sum((c.levies ?? []).map((x) => x.amount)))))
      .toBe(p.totals.taxInclusive)
  }))

  // a gross-basis amount contains the levies, so it is the one thing that moves the net
  const exclusiveOnly = (o: Order.Input): boolean =>
    [...(o.discounts ?? []), ...(o.charges ?? []), ...o.lines.flatMap((l) => [...(l.discounts ?? []), ...(l.charges ?? [])])]
      .every((x) => x._tag === "Percent" || x.basis === "exclusive")

  it("additive levies change nothing but the total: VAT, nets and every bucket match the same order without them", () => {
    fc.assert(fc.property(leviedArb.filter(exclusiveOnly), (full) => {
      const o = additiveOnly(full)
      const a = price(o)
      const b = price(stripped(o))
      expect(a.taxes).toEqual(b.taxes)
      expect(a.totals.taxExclusive).toBe(b.totals.taxExclusive)
      expect(a.totals.vat).toBe(b.totals.vat)
      expect(a.totals.taxInclusive - (a.totals.levy ?? 0n)).toBe(b.totals.taxInclusive)
    }), run)
  })

  it("no levies: the result has no levy fields at all", () => {
    fc.assert(fc.property(orderArb, (o) => {
      const p = price(o)
      expect(p.levies).toBeUndefined()
      expect(p.totals.levy).toBeUndefined()
      expect(p.lines.some((l) => l.levies !== undefined)).toBe(false)
    }), run)
  })

  it("a full reversal in pieces returns every levy bucket and exhausts the balances", () => prop((_, p) => {
    const done: Array<Order.Refund> = []
    const next = (r: Order.RefundRequest) => {
      const out = Effect.runSync(Order.refund(p, { ...r, previous: done, fees: "refund" }))
      done.push(out)
      expect(out.cumulative.gross).toBe(out.cumulative.net + out.cumulative.vat + (out.cumulative.levy ?? 0n))
      return out
    }
    const first = p.totals.taxInclusive / 2n
    if (first > 0n) next({ amount: first })
    next(first > 0n ? { amount: p.totals.taxInclusive - first } : { lines: p.lines.map((l) => ({ id: l.id, quantity: l.quantity })) })
    const last = done.at(-1)!
    expect(last.cumulative).toMatchObject({ net: p.totals.taxExclusive, vat: p.totals.vat, gross: p.totals.taxInclusive })
    expect(last.cumulative.levy).toBe(p.totals.levy)
    for (const b of p.levies ?? []) {
      expect(sum(done.flatMap((r) => r.levies ?? []).filter((x) => x.id === b.id && x.bps === b.bps).map((x) => x.amount))).toBe(b.amount)
    }
  }))

  it("a split pays out exactly the payable", () => prop((_, p) => {
    const s = Effect.runSync(Order.split(p, { byLines: p.lines.map((l) => [l.id]) }))
    expect(sum(s.shares.map((x) => x.amount))).toBe(p.totals.payable)
  }))
})
