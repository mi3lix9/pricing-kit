/**
 * Stacked taxes: VAT plus non-VAT levies, worked by hand in minor units. Levies are bps of the net, never of
 * VAT or of each other; inclusive ones are backed out of the price together with an inclusive VAT.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Charge, Currency, Discount, Levy, Match, Order, Pricing, Tax, Taxes } from "../../src/index.js"
import { Fatoora } from "../../src/fatoora.js"

const SAR = Currency.SAR
const vat = Tax.vat({ bps: 1500 })
const muni = Levy.additive({ id: "muni", bps: 500 })
const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runSync(e)
const policy = (levies?: ReadonlyArray<Levy.Levy>) => Layer.mergeAll(Pricing.layer({}), Taxes.layer([vat], levies))
const price = (input: Order.Input, levies?: ReadonlyArray<Levy.Levy>) => run(Order.price(input).pipe(Effect.provide(policy(levies))))
const line = (id: string, unitPrice: bigint, over: Partial<Order.Line> = {}): Order.Line => ({ id, quantity: 1, unitPrice, tax: vat, ...over })

describe("VAT plus an additive levy", () => {
  const p = price({ currency: SAR, lines: [line("a", 10000n, { levies: [muni] })] })

  it("adds the levy on the net, in its own bucket; VAT is untouched", () => {
    expect(p.taxes).toEqual([{ tax: vat, net: 10000n, vat: 1500n }])
    expect(p.levies).toEqual([{ id: "muni", bps: 500, net: 10000n, amount: 500n }])
    expect(p.totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, levy: 500n, taxInclusive: 12000n, payable: 12000n })
    expect(p.lines[0]).toMatchObject({ attributedVat: 1500n, attributedGross: 12000n, levies: [{ id: "muni", bps: 500, amount: 500n }] })
  })

  it("does not compound: neither VAT nor another levy is taxed by a levy", () => {
    const q = price({ currency: SAR, lines: [line("a", 10000n, { levies: [muni, Levy.additive({ id: "tour", bps: 1000 })] })] })
    expect(q.levies!.map((b) => [b.id, b.net, b.amount])).toEqual([["muni", 10000n, 500n], ["tour", 10000n, 1000n]])
    expect(q.totals).toMatchObject({ vat: 1500n, levy: 1500n, taxInclusive: 13000n })
  })

  it("a line without levies prices exactly as before, with no levy fields", () => {
    const q = price({ currency: SAR, lines: [line("a", 10000n)] })
    expect(q.levies).toBeUndefined()
    expect(q.totals.levy).toBeUndefined()
    expect(q.lines[0]!.levies).toBeUndefined()
    expect(q.totals.taxInclusive).toBe(11500n)
  })
})

describe("inclusive taxes are backed out together", () => {
  it("a gross price holding VAT 15% and an inclusive levy 5%: net = gross / 1.20", () => {
    const p = price({ currency: SAR, lines: [line("a", 12000n, { priceIncludesTax: true, levies: [Levy.inclusive({ id: "muni", bps: 500 })] })] })
    expect(p.totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, levy: 500n, taxInclusive: 12000n, payable: 12000n })
  })

  it("two inclusive levies with an additive VAT: net = price / 1.10, VAT added on that net", () => {
    const p = price({
      currency: SAR,
      lines: [line("a", 11000n, { priceIncludesTax: false, levies: [Levy.inclusive({ id: "a", bps: 500 }), Levy.inclusive({ id: "b", bps: 500 })] })]
    })
    expect(p.totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, levy: 1000n, payable: 12500n })
  })

  it("an inclusive and an additive levy on one line", () => {
    const p = price({
      currency: SAR,
      lines: [line("a", 10500n, { priceIncludesTax: false, levies: [Levy.inclusive({ id: "in", bps: 500 }), Levy.additive({ id: "out", bps: 1000 })] })]
    })
    expect(p.totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, levy: 1500n, payable: 13000n })
  })
})

describe("targeting", () => {
  const tourism = Levy.additive({ id: "tourism", bps: 200, on: Match.tags(["lodging"]) })
  const input: Order.Input = {
    currency: SAR,
    lines: [line("room", 10000n, { tags: ["lodging"] }), line("meal", 5000n), line("late", 3000n, { tags: ["lodging"], levies: [] })]
  }

  it("Taxes levies reach only the lines their matcher accepts; a line's own levies replace them", () => {
    const p = price(input, [tourism])
    expect(p.levies).toEqual([{ id: "tourism", bps: 200, net: 10000n, amount: 200n }])
    expect(p.lines.map((l) => [l.id, l.levies?.[0]?.amount])).toEqual([["late", undefined], ["meal", undefined], ["room", 200n]])
  })

  it("a levy without a matcher is added to every line", () => {
    const p = price({ currency: SAR, lines: [line("a", 10000n), line("b", 5000n)] }, [muni])
    expect(p.levies).toEqual([{ id: "muni", bps: 500, net: 15000n, amount: 750n }])
  })
})

describe("with discounts and charges", () => {
  it("levies tax the net after item and order discounts, plus charges", () => {
    const p = price({
      currency: SAR,
      lines: [line("a", 10000n, { levies: [muni] })],
      discounts: [Discount.percent({ id: "promo", bps: 2000 })],
      charges: [Charge.amount({ id: "fee", amount: 1000n, basis: "exclusive", per: "order", tax: vat, levies: [muni] })]
    })
    // line 10000 - 2000 = 8000; fee 1000: bucket net 9000, levy 450 (line 400, fee 50), VAT 1350
    expect(p.levies).toEqual([{ id: "muni", bps: 500, net: 9000n, amount: 450n }])
    expect(p.lines[0]!.levies).toEqual([{ id: "muni", bps: 500, amount: 400n }])
    expect(p.documentCharges[0]!.levies).toEqual([{ id: "muni", bps: 500, amount: 50n }])
    expect(p.totals).toMatchObject({ taxExclusive: 9000n, vat: 1350n, levy: 450n, taxInclusive: 10800n })
  })

  it("a gross-basis discount contains VAT and levies: 12.00 off at 15% + 5% takes 10.00 of net", () => {
    const p = price({ currency: SAR, lines: [line("a", 10000n, { levies: [muni], discounts: [Discount.amount({ id: "off", amount: 1200n, basis: "inclusive" })] })] })
    expect(p.lines[0]!.itemDiscountNet).toBe(1000n)
    expect(p.totals).toMatchObject({ taxExclusive: 9000n, vat: 1350n, levy: 450n, payable: 10800n })
  })

  it("a gross-basis order discount allocates by gross and removes net by the whole rate", () => {
    const p = price({
      currency: SAR,
      lines: [line("a", 10000n, { levies: [muni] })],
      discounts: [Discount.amount({ id: "off", amount: 1200n, basis: "inclusive", per: "order" })]
    })
    expect(p.totals).toMatchObject({ taxExclusive: 9000n, vat: 1350n, levy: 450n, payable: 10800n })
  })

  it("a proportional charge with a levy taxes the whole charge", () => {
    const p = price({
      currency: SAR,
      lines: [line("a", 10000n), line("b", 10000n, { tax: Tax.zero("VATEX-SA-35") })],
      charges: [Charge.amount({ id: "svc", amount: 1000n, basis: "exclusive", per: "order", tax: "proportional", levies: [muni] })]
    })
    expect(p.documentCharges.map((c) => c.net)).toEqual([500n, 500n])
    expect(p.levies).toEqual([{ id: "muni", bps: 500, net: 1000n, amount: 50n }])
    expect(p.documentCharges.reduce((s, c) => s + c.levies!.reduce((t, x) => t + x.amount, 0n), 0n)).toBe(50n)
  })
})

describe("refunds and splits keep each bucket whole", () => {
  const tour = Levy.additive({ id: "tour", bps: 200 })
  const p = price({
    currency: SAR,
    lines: [line("a", 3333n, { quantity: 3, levies: [muni, tour] }), line("b", 777n, { levies: [muni] }), line("c", 1999n)],
    charges: [Charge.amount({ id: "fee", amount: 333n, basis: "exclusive", per: "order", tax: vat, levies: [tour] })]
  })
  const bucket = (id: string) => p.levies!.find((b) => b.id === id)!.amount

  it("refunding every line in pieces returns each levy bucket exactly", () => {
    const r1 = run(Order.refund(p, { lines: [{ id: "a", quantity: 1 }], fees: "refund" }))
    const r2 = run(Order.refund(p, { lines: [{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }], previous: [r1], fees: "refund" }))
    const r3 = run(Order.refund(p, { lines: [{ id: "c", quantity: 1 }], previous: [r1, r2], fees: "refund" }))
    const back = (id: string) => [r1, r2, r3].reduce((s, r) => s + (r.levies?.find((x) => x.id === id)?.amount ?? 0n), 0n)
    expect(back("muni")).toBe(bucket("muni"))
    expect(back("tour")).toBe(bucket("tour"))
    expect(r3.cumulative).toMatchObject({ net: p.totals.taxExclusive, vat: p.totals.vat, levy: p.totals.levy, gross: p.totals.taxInclusive })
    expect(r3.remaining).toMatchObject({ net: 0n, vat: 0n, gross: 0n })
  })

  it("a flat amount refund splits levies with the rest, and a full amount exhausts every bucket", () => {
    const r1 = run(Order.refund(p, { amount: 5000n, fees: "refund" }))
    const r2 = run(Order.refund(p, { amount: p.totals.taxInclusive - 5000n, previous: [r1], fees: "refund" }))
    for (const id of ["muni", "tour"]) {
      expect([r1, r2].reduce((s, r) => s + (r.levies?.find((x) => x.id === id)?.amount ?? 0n), 0n)).toBe(bucket(id))
    }
    expect(r2.cumulative.gross).toBe(p.totals.taxInclusive)
  })

  it("a split by lines pays the levy with its line, and the shares add up to the payable", () => {
    const s = run(Order.split(p, { byLines: [["a"], ["b", "c"]] }))
    expect(s.shares.reduce((t, x) => t + x.amount, 0n)).toBe(p.totals.payable)
    expect(p.lines.reduce((t, l) => t + l.attributedGross, 0n) + p.documentCharges.reduce((t, c) => t + c.net + c.attributedVat + c.levies!.reduce((u, x) => u + x.amount, 0n), 0n)).toBe(p.totals.payable)
  })
})

describe("input checks", () => {
  const bad = (levies: ReadonlyArray<Levy.Levy>) =>
    run(Effect.flip(Order.price({ currency: SAR, lines: [line("a", 100n, { levies })] }).pipe(Effect.provide(policy()))))

  it.each([
    [[Levy.additive({ id: "x", bps: 0 })], "levy.rate"],
    [[Levy.additive({ id: "x", bps: -5 })], "levy.rate"],
    [[muni, muni], "levy.duplicate"]
  ] as const)("rejects %j", (levies, code) => {
    expect((bad(levies) as { issues: ReadonlyArray<{ code: string }> }).issues.map((i) => i.code)).toContain(code)
  })

  it("an item charge cannot carry levies", () => {
    const e = run(Effect.flip(Order.price({
      currency: SAR, lines: [line("a", 100n, { charges: [Charge.percent({ id: "c", bps: 100, levies: [muni] })] })]
    }).pipe(Effect.provide(policy()))))
    expect((e as unknown as { issues: ReadonlyArray<{ code: string }> }).issues.map((i) => i.code)).toContain("levy.itemCharge")
  })
})

describe("fatoora", () => {
  const options = { number: "INV-1" }

  it("refuses an order with levies instead of folding them into VAT", () => {
    const p = price({ currency: SAR, lines: [line("a", 10000n, { levies: [muni] })] })
    const e = run(Effect.flip(Fatoora.simplified(p, options)))
    expect(e._tag).toBe("NotExpressible")
    expect(e.message).toContain("muni")
    expect(run(Effect.flip(Fatoora.standard(p, { ...options, buyer: {} as never })))._tag).toBe("NotExpressible")
  })

  it("refuses a credit note of such an order", () => {
    const p = price({ currency: SAR, lines: [line("a", 10000n, { levies: [muni] })] })
    const r = run(Order.refund(p, { lines: [{ id: "a", quantity: 1 }] }))
    const e = run(Effect.flip(Fatoora.creditNote(r, { ...options, priced: p, original: { number: "INV-1" }, reason: "Returned" })))
    expect(e._tag).toBe("NotExpressible")
  })

  it("an order without levies is unchanged", () => {
    const p = price({ currency: SAR, lines: [line("a", 10000n)] })
    expect(run(Fatoora.simplified(p, options)).lines).toHaveLength(1)
  })
})
