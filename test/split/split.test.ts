/**
 * Splits: shares add up to the payable exactly, remainders go by largest remainder,
 * ties to the lowest index. Expected values are worked by hand.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import fc from "fast-check"
import { Charge, Currency, Order, Tax } from "../../src/index.js"
import { orderArb, RUNS, SEED, price as priceArb } from "../property/gen.js"

const out = Tax.outOfScope()
const priced = (lines: ReadonlyArray<[string, bigint]>, over: Partial<Order.Input> = {}) =>
  priceArb({ currency: Currency.SAR, lines: lines.map(([id, unitPrice]) => ({ id, quantity: 1, unitPrice, tax: out })), ...over })
const split = (p: Order.Priced, r: Order.SplitRequest) => Effect.runSync(Order.split(p, r))
const amounts = (s: Order.Split) => s.shares.map((x) => x.amount)

describe("ways", () => {
  it("100.00 over 3: the odd halala goes to the lowest index → 33.34, 33.33, 33.33", () => {
    const p = priced([["a", 10000n]])
    expect(amounts(split(p, { ways: 3 }))).toEqual([3334n, 3333n, 3333n])
    expect(split(p, { ways: 3 }).original).toBe(p.hash)
  })

  it("0.10 over 4 → 3, 3, 2, 2: the two spare halalas go to indexes 0 and 1", () => {
    expect(amounts(split(priced([["a", 10n]]), { ways: 4 }))).toEqual([3n, 3n, 2n, 2n])
  })

  it("ties stay with the lowest index beyond 10 payers (index 10 sorts after 9, not after 1)", () => {
    expect(amounts(split(priced([["a", 5n]]), { ways: 12 }))).toEqual([1n, 1n, 1n, 1n, 1n, 0n, 0n, 0n, 0n, 0n, 0n, 0n])
  })

  it("one payer pays it all; a bad count is split.waysInvalid", () => {
    expect(amounts(split(priced([["a", 700n]]), { ways: 1 }))).toEqual([700n])
    for (const ways of [0, 2.5, -1]) {
      const err = Effect.runSync(Effect.flip(Order.split(priced([["a", 1n]]), { ways }))) as { issues: ReadonlyArray<{ code: string }> }
      expect(err.issues[0]?.code).toBe("split.waysInvalid")
    }
  })
})

describe("byLines", () => {
  // a 10.00, b 20.00, c 30.00 + fee 6.00 (out of scope) → payable 66.00; payers [a,b] and [c]
  const p = priced([["a", 1000n], ["b", 2000n], ["c", 3000n]], {
    charges: [Charge.amount({ id: "svc", amount: 600n, basis: "exclusive", per: "order", tax: out })]
  })

  it("each payer pays their lines and shares the fee by what their lines cost: 30.00 + 3.00, 30.00 + 3.00", () => {
    const s = split(p, { byLines: [["a", "b"], ["c"]] })
    expect(amounts(s)).toEqual([3300n, 3300n])
    expect(s.shares[0]?.lines).toEqual(["a", "b"])
  })

  it("a fee that does not divide goes by largest remainder: 6.01 → 3.00 + 3.0033 → 3.01 / 3.00", () => {
    const q = priced([["a", 1000n], ["b", 2000n], ["c", 3000n]], {
      charges: [Charge.amount({ id: "svc", amount: 601n, basis: "exclusive", per: "order", tax: out })]
    })
    // weights 3000 : 3000 → 300.5 each → tie, the lowest index takes the spare halala
    expect(amounts(split(q, { byLines: [["a", "b"], ["c"]] }))).toEqual([3301n, 3300n])
  })

  it.effect("every line needs exactly one payer", () =>
    Effect.gen(function*() {
      const codes = (g: ReadonlyArray<ReadonlyArray<string>>) =>
        Effect.flip(Order.split(p, { byLines: g })).pipe(Effect.map((e) => (e as { issues: ReadonlyArray<{ code: string }> }).issues.map((i) => i.code)))
      expect(yield* codes([["a"], ["b"]])).toEqual(["split.unassignedLine"])
      expect(yield* codes([["a", "b"], ["b", "c"]])).toEqual(["split.duplicateLine"])
      expect(yield* codes([["a", "b", "c", "zz"]])).toEqual(["split.unknownLine"])
    }))
})

describe("amounts", () => {
  const p = priced([["a", 10000n]])

  it("named shares are kept when they add up to the payable", () => {
    expect(amounts(split(p, { amounts: [2500n, 7500n] }))).toEqual([2500n, 7500n])
  })

  it.effect("and refused with the difference when they do not", () =>
    Effect.gen(function*() {
      const err = yield* Effect.flip(Order.split(p, { amounts: [2500n, 7000n] }))
      expect(err).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "split.amountsMismatch", fix: "Make them add up to 10000" }] })
    }))
})

describe("properties", () => {
  const run = { seed: SEED, numRuns: RUNS }

  it("ways: shares add up to the payable, differ by at most one halala, and never increase with the index", () => {
    fc.assert(fc.property(orderArb, fc.integer({ min: 1, max: 14 }), (input, ways) => {
      const p = priceArb(input)
      const a = amounts(split(p, { ways }))
      expect(a).toHaveLength(ways)
      expect(a.reduce((s, x) => s + x, 0n)).toBe(p.totals.payable)
      const min = a.reduce((m, x) => (x < m ? x : m))
      const max = a.reduce((m, x) => (x > m ? x : m))
      expect(max - min).toBeLessThanOrEqual(1n)
      for (let i = 1; i < a.length; i++) expect(a[i]!).toBeLessThanOrEqual(a[i - 1]!)
    }), run)
  })

  it("byLines: any assignment of lines to payers adds up to the payable", () => {
    fc.assert(fc.property(orderArb, fc.array(fc.nat(), { minLength: 1, maxLength: 12 }), fc.integer({ min: 1, max: 4 }), (input, picks, payers) => {
      const p = priceArb(input)
      const groups: Array<Array<string>> = Array.from({ length: payers }, () => [])
      p.lines.forEach((l, i) => groups[(picks[i % picks.length]!) % payers]!.push(l.id))
      const s = split(p, { byLines: groups })
      expect(amounts(s).reduce((t, x) => t + x, 0n)).toBe(p.totals.payable)
    }), run)
  })
})
