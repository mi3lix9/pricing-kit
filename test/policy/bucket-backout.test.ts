/**
 * `inclusiveBackOut: "bucket"`: a VAT-inclusive price is backed out once per (category, rate) bucket, the way a ZATCA
 * invoice does it, instead of per line. The oracle is a straight port of Jaicome's `computeFiscalBreakdown`.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import fc from "fast-check"
import golden from "../fixtures/checkout-golden.json" with { type: "json" }
import { Engine } from "../../src/advanced.js"
import { Charge, Currency, Discount, Levy, Order, Preset, Pricing, Tax, Taxes, Unit } from "../../src/index.js"
import { dec } from "../golden/adapter.js"
import { orderArb, RUNS, SEED } from "../property/gen.js"

const SAR = Currency.SAR
const vat = Tax.vat({ bps: 1500 })
const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runSync(e)
const sum = (xs: Iterable<bigint>) => { let s = 0n; for (const x of xs) s += x; return s }
const halfUp = (n: bigint, d: bigint): bigint => (2n * n + d) / (2n * d)

const bucketPolicy = (taxes: ReadonlyArray<Tax.Tax> = [vat], levies?: ReadonlyArray<Levy.Levy>) =>
  Layer.mergeAll(Pricing.layer({ pricesIncludeTax: true, inclusiveBackOut: "bucket" }), Taxes.layer(taxes, levies))
const linePolicy = (taxes: ReadonlyArray<Tax.Tax> = [vat]) => Layer.mergeAll(Pricing.layer({ pricesIncludeTax: true }), Taxes.layer(taxes))
const bucket = (input: Order.Input, taxes?: ReadonlyArray<Tax.Tax>, levies?: ReadonlyArray<Levy.Levy>) =>
  run(Order.price(input).pipe(Effect.provide(bucketPolicy(taxes, levies))))
const perLine = (input: Order.Input) => run(Order.price(input).pipe(Effect.provide(linePolicy())))
const line = (id: string, unitPrice: bigint, over: Partial<Order.Line> = {}): Order.Line => ({ id, quantity: 1, unitPrice, tax: vat, ...over })

// ---------------------------------------------------------------------------
// A straight port of `computeFiscalBreakdown` (pricing: "inclusive"), in plain bigint
// ---------------------------------------------------------------------------

interface RefLine {
  readonly id: string
  readonly quantity: bigint
  readonly unitPrice: bigint
  readonly category: string
  readonly rate: bigint
  readonly allowance?: bigint
  readonly charge?: bigint
}
interface RefAdjustment { readonly amount: bigint; readonly category: string; readonly rate: bigint }

const refVat = (taxable: bigint, rate: bigint): bigint => halfUp(taxable * rate, 10000n)

const refLargestRemainder = (total: bigint, weights: ReadonlyArray<bigint>, keys: ReadonlyArray<string>): Array<bigint> => {
  const totalWeight = weights.reduce((a, b) => a + b, 0n)
  if (totalWeight <= 0n) return weights.map(() => 0n)
  const parts = weights.map((w) => (w * total) / totalWeight)
  let leftover = total - parts.reduce((a, b) => a + b, 0n)
  const order = weights
    .map((w, index) => ({ index, key: keys[index]!, remainder: w * total - parts[index]! * totalWeight }))
    .sort((a, b) => (a.remainder !== b.remainder ? (b.remainder > a.remainder ? 1 : -1) : a.key === b.key ? 0 : a.key < b.key ? -1 : 1))
  for (const { index } of order) {
    if (leftover <= 0n) break
    parts[index]! += 1n
    leftover -= 1n
  }
  return parts
}

const refTaxableForGross = (gross: bigint, rate: bigint): bigint => {
  if (rate === 0n) return gross
  const totalFor = (t: bigint) => t + refVat(t, rate)
  const seed = halfUp(gross * 10000n, 10000n + rate)
  let best = seed
  let bestGap = totalFor(seed) - gross
  if (bestGap < 0n) bestGap = -bestGap
  for (const candidate of [seed - 1n, seed + 1n]) {
    if (candidate < 0n) continue
    const total = totalFor(candidate)
    const gap = total > gross ? total - gross : gross - total
    if (gap < bestGap || (gap === bestGap && total < totalFor(best))) {
      best = candidate
      bestGap = gap
    }
  }
  return best
}

const refBreakdown = (lines: ReadonlyArray<RefLine>, docCharges: ReadonlyArray<RefAdjustment> = []) => {
  const grossAmounts = lines.map((l) => l.unitPrice * l.quantity + (l.charge ?? 0n) - (l.allowance ?? 0n))
  const nets = [...grossAmounts]
  const members = new Map<string, Array<number>>()
  lines.forEach((l, i) => members.set(`${l.category}:${l.rate}`, [...(members.get(`${l.category}:${l.rate}`) ?? []), i]))
  for (const indexes of members.values()) {
    const rate = lines[indexes[0]!]!.rate
    if (rate === 0n) continue
    const gross = indexes.reduce((s, i) => s + grossAmounts[i]!, 0n)
    const shares = refLargestRemainder(refTaxableForGross(gross, rate), indexes.map((i) => grossAmounts[i]!), indexes.map((i) => lines[i]!.id))
    indexes.forEach((index, position) => { nets[index] = shares[position]! })
  }
  const taxable = new Map<string, { category: string; rate: bigint; taxable: bigint }>()
  const bump = (category: string, rate: bigint, delta: bigint) => {
    const k = `${category}:${rate}`
    const e = taxable.get(k)
    if (e) e.taxable += delta
    else taxable.set(k, { category, rate, taxable: delta })
  }
  lines.forEach((l, i) => bump(l.category, l.rate, nets[i]!))
  for (const c of docCharges) bump(c.category, c.rate, c.amount)
  const categories = [...taxable.values()].map((e) => ({ ...e, vat: refVat(e.taxable, e.rate) }))
  const taxExclusive = sum(categories.map((c) => c.taxable))
  const taxTotal = sum(categories.map((c) => c.vat))
  return { nets, categories, taxExclusive, taxTotal, taxInclusive: taxExclusive + taxTotal }
}

const category = (t: Tax.Tax) => `${t.category}`

/** What the reference says about a priced order, in the same shape. */
const summary = (p: Order.Priced) => ({
  nets: p.lines.map((l) => [l.id, l.effectiveNet] as const),
  taxes: p.taxes.map((b) => [b.tax.category, BigInt(b.tax.bps), b.net, b.vat] as const),
  totals: [p.totals.taxExclusive, p.totals.vat, p.totals.taxInclusive, p.totals.payable] as const
})
const refSummary = (ids: ReadonlyArray<string>, r: ReturnType<typeof refBreakdown>) => ({
  nets: [...ids.keys()].map((i) => [ids[i]!, r.nets[i]!] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  taxes: [...r.categories].sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : Number(a.rate - b.rate)))
    .map((c) => [c.category, c.rate, c.taxable, c.vat] as const),
  totals: [r.taxExclusive, r.taxTotal, r.taxInclusive, r.taxInclusive] as const
})

// ---------------------------------------------------------------------------

describe("the option", () => {
  it("defaults to per-line and leaves the policy snapshot, and so every hash, as it was", () => {
    const input: Order.Input = { currency: SAR, lines: [line("a", 3300n)] }
    const before = run(Order.price(input).pipe(Effect.provide(Layer.mergeAll(Pricing.layer({ pricesIncludeTax: true }), Taxes.layer([vat])))))
    const explicit = run(Order.price(input).pipe(Effect.provide(Layer.mergeAll(Pricing.layer({ pricesIncludeTax: true, inclusiveBackOut: "line" }), Taxes.layer([vat])))))
    expect(before.policy.options).not.toHaveProperty("inclusiveBackOut")
    expect(explicit.hash).toBe(before.hash)
    expect(before.totals.payable).toBe(3301n)
  })

  it("is recorded on the policy snapshot when bucket", () => {
    expect(bucket({ currency: SAR, lines: [line("a", 3300n)] }).policy.options.inclusiveBackOut).toBe("bucket")
  })

  it("is set through Preset.ksa and Pricing.withOptions", () => {
    const input: Order.Input = { currency: SAR, lines: [{ id: "a", quantity: 1, unitPrice: 3300n }] }
    const viaPreset = run(Order.price(input).pipe(Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" }))))
    expect(viaPreset.totals).toMatchObject({ taxExclusive: 2869n, vat: 430n, payable: 3299n })
    const viaCall = run(Order.price(input).pipe(Pricing.withOptions({ inclusiveBackOut: "bucket" }), Effect.provide(Preset.Ksa)))
    expect(viaCall.hash).toBe(viaPreset.hash)
    const back = run(Order.price(input).pipe(Pricing.withOptions({ inclusiveBackOut: "line" }), Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" }))))
    expect(back.totals.payable).toBe(3301n)
  })

  it("rejects an unknown value", () => {
    expect(() => Pricing.layer({ inclusiveBackOut: "nope" as never })).toThrow()
  })
})

describe("worked examples (net, VAT and total against the gross)", () => {
  it("one line 33.00: net 28.69, VAT 4.30, total 32.99, and the quote says so", () => {
    const p = bucket({ currency: SAR, lines: [line("a", 3300n)], quotedPayable: 3300n })
    expect(p.totals).toMatchObject({ taxExclusive: 2869n, vat: 430n, taxInclusive: 3299n, payable: 3299n })
    expect(p.quote).toEqual({ quotedPayable: 3300n, difference: -1n, canCapture: false })
    expect(perLine({ currency: SAR, lines: [line("a", 3300n)] }).totals).toMatchObject({ taxExclusive: 2870n, vat: 431n, payable: 3301n })
  })

  it("45.00 + 6.00 + 7.00: net 50.43, VAT 7.56, spread 39.13 / 5.22 / 6.08", () => {
    const p = bucket({ currency: SAR, lines: [line("a", 4500n), line("b", 600n), line("c", 700n)] })
    expect(p.totals).toMatchObject({ taxExclusive: 5043n, vat: 756n, taxInclusive: 5799n })
    expect(p.lines.map((l) => l.effectiveNet)).toEqual([3913n, 522n, 608n])
    expect(sum(p.lines.map((l) => l.effectiveNet))).toBe(5043n)
    expect(perLine({ currency: SAR, lines: [line("a", 4500n), line("b", 600n), line("c", 700n)] }).totals.vat).toBe(757n)
  })

  it("2 × 28.00 (what the reference gives): net 48.69, VAT 7.30, total 55.99; per line it is 56.01", () => {
    const input: Order.Input = { currency: SAR, lines: [{ id: "a", quantity: 2, unitPrice: 2800n, tax: vat }] }
    const p = bucket(input)
    expect(p.totals).toMatchObject({ taxExclusive: 4869n, vat: 730n, payable: 5599n })
    expect(refBreakdown([{ id: "a", quantity: 2n, unitPrice: 2800n, category: "S", rate: 1500n }]))
      .toMatchObject({ taxExclusive: 4869n, taxTotal: 730n, taxInclusive: 5599n })
    expect(perLine(input).totals.payable).toBe(5601n)
  })

  it("a gap to the gross is never hidden: payableRounding closes it on the invoice, quote shows it before", () => {
    const p = bucket({ currency: SAR, lines: [line("a", 3300n)], payableRounding: { amount: 1n, approved: true }, quotedPayable: 3300n })
    expect(p.totals).toMatchObject({ taxInclusive: 3299n, payableRounding: 1n, payable: 3300n })
    expect(p.quote?.canCapture).toBe(true)
  })

  it("R-18: ten 0.01 lines reach the accepted 0.10; R-19: an unreachable 0.04 lands on 0.03", () => {
    const ten = bucket({ currency: SAR, lines: Array.from({ length: 10 }, (_, i) => line(`0${i}`, 1n)), quotedPayable: 10n })
    expect(ten.taxes).toEqual([{ tax: vat, net: 9n, vat: 1n }])
    expect(ten.quote?.canCapture).toBe(true)
    const four = bucket({ currency: SAR, lines: [line("a", 4n)] })
    expect(four.taxes).toEqual([{ tax: vat, net: 3n, vat: 0n }])
    expect(four.totals.payable).toBe(3n)
  })

  it("115.00 backs out to 100.00 + 15.00", () => {
    expect(bucket({ currency: SAR, lines: [line("a", 11500n)] }).totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, payable: 11500n })
  })
})

describe("categories and mixed baskets", () => {
  const zero = Tax.zero("VATEX-SA-34-1")
  const exempt = Tax.exempt("VATEX-SA-29")

  it("zero-rated, exempt and out-of-scope lines keep their gross as net; standard lines share one bucket", () => {
    const p = bucket({
      currency: SAR,
      lines: [line("a", 4500n), line("b", 600n), line("z", 777n, { tax: zero }), line("e", 1001n, { tax: exempt }), line("o", 5n, { tax: Tax.outOfScope() })]
    })
    expect(p.line("z").effectiveNet).toBe(777n)
    expect(p.line("e").effectiveNet).toBe(1001n)
    expect(p.line("o").effectiveNet).toBe(5n)
    expect(p.taxes.find((b) => b.tax.category === "S")).toMatchObject({ net: 4435n, vat: 665n })
    expect(p.totals.payable).toBe(5100n + 777n + 1001n + 5n)
  })

  it("two rates are two buckets, each backed out on its own", () => {
    const five = Tax.vat({ bps: 500 })
    const p = bucket({ currency: SAR, lines: [line("a", 3300n), line("b", 3300n, { tax: five })] }, [vat, five])
    expect(p.taxes.map((b) => [b.tax.bps, b.net, b.vat])).toEqual([[500, 3143n, 157n], [1500, 2869n, 430n]])
  })

  it("a line priced exclusive is untouched by the option", () => {
    const input: Order.Input = { currency: SAR, lines: [line("a", 3300n, { priceIncludesTax: false }), line("b", 1000n, { priceIncludesTax: false })] }
    expect(bucket(input).hash).not.toBe("")
    const a = bucket(input)
    const b = run(Order.price(input).pipe(Effect.provide(linePolicy())))
    expect({ ...a, hash: 0, policy: 0, pricedAt: 0 }).toEqual({ ...b, hash: 0, policy: 0, pricedAt: 0 })
  })
})

describe("discounts and charges on the gross", () => {
  it("an inclusive item discount and charge move the line's gross before the back-out", () => {
    const l = line("a", 5000n, {
      discounts: [Discount.amount({ id: "d", amount: 700n, basis: "inclusive", per: "line" })],
      charges: [Charge.amount({ id: "c", amount: 300n, basis: "inclusive", per: "line" })]
    })
    const p = bucket({ currency: SAR, lines: [l, line("b", 1234n)] })
    const ref = refBreakdown([
      { id: "a", quantity: 1n, unitPrice: 5000n, category: "S", rate: 1500n, allowance: 700n, charge: 300n },
      { id: "b", quantity: 1n, unitPrice: 1234n, category: "S", rate: 1500n }
    ])
    expect(summary(p)).toEqual(refSummary(["a", "b"], ref))
    const a = p.line("a")
    expect(a.merchandiseNet - a.itemDiscountNet + a.itemChargeNet).toBe(a.invoiceNet)
    expect(a.invoiceNet).toBe(a.effectiveNet)
  })

  it("a percentage item discount takes its share of the gross", () => {
    const p = bucket({ currency: SAR, lines: [line("a", 3300n, { discounts: [Discount.percent({ id: "d", bps: 1000 })] })] })
    const ref = refBreakdown([{ id: "a", quantity: 1n, unitPrice: 3300n, category: "S", rate: 1500n, allowance: 330n }])
    expect(summary(p)).toEqual(refSummary(["a"], ref))
  })

  it("an inclusive order discount is taken from the lines' gross by their gross weight, then backed out with them", () => {
    const p = bucket({
      currency: SAR,
      lines: [line("a", 4500n), line("b", 600n), line("c", 700n)],
      discounts: [Discount.amount({ id: "o", amount: 500n, basis: "inclusive", per: "order" })]
    })
    const shares = new Map(p.adjustments.find((a) => a.id === "o")!.grossAllocations!.map((x) => [x.lineId, x.gross]))
    expect(sum(shares.values())).toBe(500n)
    const ref = refBreakdown(["a", "b", "c"].map((id, i) => ({ id, quantity: 1n, unitPrice: [4500n, 600n, 700n][i]!, category: "S", rate: 1500n, allowance: shares.get(id)! })))
    expect(summary(p)).toEqual(refSummary(["a", "b", "c"], ref))
    expect(p.totals.documentDiscountNet).toBe(sum(p.lines.map((l) => l.orderDiscountNet)))
    expect(sum(p.documentDiscounts.map((d) => d.net))).toBe(p.totals.documentDiscountNet)
  })

  it("an exclusive order charge joins its bucket after the back-out, like a document charge", () => {
    const p = bucket({
      currency: SAR,
      lines: [line("a", 4500n), line("b", 600n)],
      charges: [Charge.amount({ id: "svc", amount: 333n, basis: "exclusive", per: "order", tax: vat })]
    })
    const ref = refBreakdown(
      [{ id: "a", quantity: 1n, unitPrice: 4500n, category: "S", rate: 1500n }, { id: "b", quantity: 1n, unitPrice: 600n, category: "S", rate: 1500n }],
      [{ amount: 333n, category: "S", rate: 1500n }]
    )
    expect(summary(p)).toEqual(refSummary(["a", "b"], ref))
  })

  it("a percentage order charge is a percentage of the net, not of the gross", () => {
    const p = bucket({
      currency: SAR,
      lines: [line("a", 11500n)],
      charges: [Charge.percent({ id: "svc", bps: 1000, tax: vat })]
    })
    expect(p.documentCharges[0]!.net).toBe(1000n)
  })

  it("a discount larger than the line is capped at the line, as in per-line mode", () => {
    const p = bucket({ currency: SAR, lines: [line("a", 1000n, { discounts: [Discount.amount({ id: "d", amount: 5000n, basis: "inclusive", per: "line" })] })] })
    expect(p.line("a")).toMatchObject({ effectiveNet: 0n, itemDiscountNet: p.line("a").merchandiseNet })
    expect(p.totals.payable).toBe(0n)
  })
})

describe("stacked taxes: VAT and inclusive levies are backed out together", () => {
  const inclusive = Levy.inclusive({ id: "muni", bps: 500 })

  it("33.00 at VAT 15% + inclusive levy 5%: the net whose net + VAT + levy is closest, the gap reported", () => {
    const p = bucket({ currency: SAR, lines: [line("a", 3300n, { levies: [inclusive] })], quotedPayable: 3300n })
    expect(p.totals).toMatchObject({ taxExclusive: 2750n, vat: 413n, levy: 138n, taxInclusive: 3301n })
    expect(p.quote).toEqual({ quotedPayable: 3300n, difference: 1n, canCapture: false })
  })

  it("a price that divides exactly gives the same answer as per line", () => {
    const l = line("a", 12000n, { levies: [inclusive] })
    expect(bucket({ currency: SAR, lines: [l] }).totals).toMatchObject({ taxExclusive: 10000n, vat: 1500n, levy: 500n, payable: 12000n })
  })

  it("lines with different inclusive levies are separate back-outs; an additive levy never enters one", () => {
    const additive = Levy.additive({ id: "tour", bps: 200 })
    const p = bucket({
      currency: SAR,
      lines: [line("a", 3300n, { levies: [inclusive] }), line("b", 3300n, { levies: [additive] }), line("c", 3300n)]
    })
    expect(p.line("a").effectiveNet).toBe(2750n)
    expect([p.line("b").effectiveNet, p.line("c").effectiveNet]).toEqual([2870n, 2869n])
    expect(p.levies?.find((b) => b.id === "tour")).toMatchObject({ net: 2870n, amount: 57n })
  })
})

describe("differential: bucket mode equals computeFiscalBreakdown, to the halala", () => {
  const taxPool = [vat, vat, vat, Tax.vat({ bps: 500 }), Tax.zero(), Tax.exempt()]
  const linesArb = fc.array(
    fc.record({
      price: fc.integer({ min: 1, max: 30000 }),
      quantity: fc.integer({ min: 1, max: 5 }),
      tax: fc.constantFrom(...taxPool),
      discountPct: fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
      charge: fc.option(fc.integer({ min: 1, max: 3000 }), { nil: undefined })
    }),
    { minLength: 1, maxLength: 9 }
  )
  const docArb = fc.record({
    charges: fc.array(fc.record({ amount: fc.integer({ min: 0, max: 5000 }), tax: fc.constantFrom(...taxPool) }), { maxLength: 3 }),
    discount: fc.option(fc.integer({ min: 0, max: 20000 }), { nil: undefined })
  })

  it("lines, bucket net, VAT and totals match on random inclusive baskets", () => {
    fc.assert(fc.property(linesArb, docArb, (specs, doc) => {
      const lines: Array<Order.Line> = specs.map((s, i) => {
        const gross = BigInt(s.price * s.quantity)
        return {
          id: `l${i}`, quantity: s.quantity, unitPrice: BigInt(s.price), tax: s.tax,
          ...(s.discountPct === undefined ? {} : { discounts: [Discount.amount({ id: "d", amount: gross * BigInt(s.discountPct) / 100n, basis: "inclusive", per: "line" })] }),
          ...(s.charge === undefined ? {} : { charges: [Charge.amount({ id: "c", amount: BigInt(s.charge), basis: "inclusive", per: "line" })] })
        }
      })
      const input: Order.Input = {
        currency: SAR,
        lines,
        charges: doc.charges.map((c, i) => Charge.amount({ id: `f${i}`, amount: BigInt(c.amount), basis: "exclusive", per: "order", tax: c.tax })),
        ...(doc.discount === undefined ? {} : { discounts: [Discount.amount({ id: "o", amount: BigInt(doc.discount), basis: "inclusive", per: "order" })] })
      }
      const taxes = [...new Map(taxPool.map((t) => [Tax.key(t), t])).values()]
      const p = bucket(input, taxes)
      const orderShare = new Map((p.adjustments.find((a) => a.id === "o")?.grossAllocations ?? []).map((x) => [x.lineId, x.gross]))
      const ref = refBreakdown(
        specs.map((s, i): RefLine => {
          const gross = BigInt(s.price * s.quantity)
          return {
            id: `l${i}`, quantity: BigInt(s.quantity), unitPrice: BigInt(s.price), category: category(s.tax), rate: BigInt(s.tax.bps),
            allowance: (s.discountPct === undefined ? 0n : gross * BigInt(s.discountPct) / 100n) + (orderShare.get(`l${i}`) ?? 0n),
            charge: BigInt(s.charge ?? 0)
          }
        }),
        doc.charges.map((c) => ({ amount: BigInt(c.amount), category: category(c.tax), rate: BigInt(c.tax.bps) }))
      )
      expect(summary(p)).toEqual(refSummary(lines.map((l) => l.id), ref))
    }), { seed: SEED, numRuns: 1000 })
  })

  it("the same baskets without adjustments, with one to ten equal or near-equal prices", () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 1, max: 99 }), { minLength: 1, maxLength: 10 }), (prices) => {
      const input: Order.Input = { currency: SAR, lines: prices.map((x, i) => line(`l${i}`, BigInt(x))) }
      const p = bucket(input)
      const ref = refBreakdown(prices.map((x, i) => ({ id: `l${i}`, quantity: 1n, unitPrice: BigInt(x), category: "S", rate: 1500n })))
      expect(summary(p)).toEqual(refSummary(input.lines.map((l) => l.id), ref))
    }), { seed: SEED, numRuns: 1000 })
  })

  const plain = golden.cases.filter((c) =>
    c.input.lines.length > 0 && c.input.lines.every((l) => l.priceIncludesVat && !("discounts" in l) && !("charges" in l) && !("priceBaseQuantity" in l)) &&
    !("discounts" in c.input) && !("charges" in c.input) && !("prepaidAmount" in c.input) && !("payableRoundingAmount" in c.input))

  it("covers the plain VAT-inclusive golden cases", () => {
    expect(plain.map((c) => c.id)).toEqual(["A-04", "A-05", "A-06", "A-09", "R-17", "R-18", "R-19"])
  })

  it.each(plain.map((c) => [c.id, c] as const))("golden %s matches the reference", (_id, c) => {
    const lines = c.input.lines.map((l) => {
      const q = dec(l.quantity)
      const price = dec(l.unitPrice)
      const minor = price.digits * 10n ** BigInt(2 - price.scale)
      return { l, q, minor }
    })
    const input: Order.Input = {
      currency: SAR,
      lines: lines.map(({ l, q, minor }) => ({
        id: l.id, quantity: Number(q.digits), unit: Unit.withPrecision(Unit.piece, q.scale), unitPrice: minor,
        tax: { category: l.tax.category as Tax.Category, bps: Number(dec(l.tax.rate).digits) * 100 / 10 ** dec(l.tax.rate).scale }
      }))
    }
    const p = bucket(input, [...new Map(input.lines.map((l) => [Tax.key(l.tax!), l.tax!])).values()])
    const ref = refBreakdown(lines.map(({ l, q, minor }, i): RefLine => ({
      id: l.id, quantity: 1n, unitPrice: halfUp(minor * q.digits, 10n ** BigInt(q.scale)),
      category: input.lines[i]!.tax!.category, rate: BigInt(input.lines[i]!.tax!.bps)
    })))
    expect(summary(p)).toEqual(refSummary(input.lines.map((l) => l.id), ref))
  })
})

describe("invariants in bucket mode", () => {
  const bucketOptions = { ...Pricing.defaults, inclusiveBackOut: "bucket" as const }
  const priceBucket = (o: Order.Input): Order.Priced => {
    const r = Engine.compute(o, { options: bucketOptions, taxes: { _tag: "provided", taxes: [vat] } })
    if (r._tag !== "Success") throw new Error(`generated order failed`)
    return r.success
  }
  const prop = (f: (o: Order.Input, p: Order.Priced) => void) =>
    fc.assert(fc.property(orderArb, (o) => { f(o, priceBucket(o)) }), { seed: SEED, numRuns: RUNS })

  it("every generated order prices, and its parts add up to its lines, buckets and totals", () => prop((_, p) => {
    for (const l of p.lines) {
      expect(l.invoiceNet).toBe(l.merchandiseNet - l.itemDiscountNet + l.itemChargeNet)
      expect(l.effectiveNet).toBe(l.invoiceNet - l.orderDiscountNet)
    }
    expect(sum(p.lines.map((l) => l.effectiveNet)) + sum(p.documentCharges.map((c) => c.net))).toBe(p.totals.taxExclusive)
    expect(sum(p.taxes.map((b) => b.net))).toBe(p.totals.taxExclusive)
    for (const b of p.taxes) expect(b.vat).toBe(halfUp(b.net * BigInt(b.tax.bps), 10000n))
    expect(p.totals.vat).toBe(sum(p.taxes.map((b) => b.vat)))
    expect(sum(p.lines.map((l) => l.attributedVat)) + sum(p.documentCharges.map((c) => c.attributedVat))).toBe(p.totals.vat)
    expect(p.totals.taxInclusive).toBe(p.totals.taxExclusive + p.totals.vat + (p.totals.levy ?? 0n))
    expect(sum(p.documentDiscounts.map((d) => d.net))).toBe(p.totals.documentDiscountNet)
  }))

  it("a basket with no inclusive lines prices exactly as per line", () => {
    fc.assert(fc.property(orderArb, (o) => {
      const exclusive: Order.Input = { ...o, lines: o.lines.map((l) => ({ ...l, priceIncludesTax: false })) }
      const a = priceBucket(exclusive)
      const b = Engine.compute(exclusive, { options: Pricing.defaults, taxes: { _tag: "provided", taxes: [vat] } })
      expect(b._tag).toBe("Success")
      if (b._tag === "Success") expect({ ...a, hash: 0, policy: 0, pricedAt: 0 }).toEqual({ ...b.success, hash: 0, policy: 0, pricedAt: 0 })
    }), { seed: SEED, numRuns: RUNS })
  })
})

describe("refunds and splits conserve every bucket", () => {
  const basket: Order.Input = {
    currency: SAR,
    lines: [
      line("a", 4500n, { quantity: 2 }), line("b", 600n, { quantity: 3 }), line("c", 700n),
      line("z", 777n, { tax: Tax.zero() })
    ],
    discounts: [Discount.amount({ id: "o", amount: 450n, basis: "inclusive", per: "order" })],
    charges: [Charge.amount({ id: "svc", amount: 333n, basis: "exclusive", per: "order", tax: vat })]
  }
  const taxes = [vat, Tax.zero()]
  const p = bucket(basket, taxes)

  it("refunding every line in pieces, one unit at a time, ends at exactly zero left", () => {
    const steps = [["a", 1], ["b", 2], ["a", 1], ["b", 1], ["c", 1], ["z", 1]] as const
    let previous: Array<Order.Refund> = []
    steps.forEach(([id, quantity], i) => {
      const r = run(Order.refund(p, { lines: [{ id, quantity }], previous, fees: i === steps.length - 1 ? "refund" : "retain" }))
      previous = [...previous, r]
    })
    const last = previous[previous.length - 1]!
    expect(last.cumulative).toMatchObject({ net: p.totals.taxExclusive, vat: p.totals.vat, gross: p.totals.taxInclusive })
    expect(last.remaining).toEqual({ net: 0n, vat: 0n, discounts: 0n, fees: 0n, gross: 0n })
  })

  it("refunding the whole payable as flat amounts in three parts exhausts the order", () => {
    const parts = [p.totals.taxInclusive / 3n, p.totals.taxInclusive / 3n]
    parts.push(p.totals.taxInclusive - sum(parts))
    let previous: Array<Order.Refund> = []
    for (const amount of parts) previous = [...previous, run(Order.refund(p, { amount, previous, fees: "refund" }))]
    expect(previous[2]!.remaining).toEqual({ net: 0n, vat: 0n, discounts: 0n, fees: 0n, gross: 0n })
    expect(previous[2]!.cumulative).toMatchObject({ net: p.totals.taxExclusive, vat: p.totals.vat })
  })

  it("splits add up to the payable, whichever way", () => {
    const ways = run(Order.split(p, { ways: 3 }))
    expect(sum(ways.shares.map((s) => s.amount))).toBe(p.totals.payable)
    const byLines = run(Order.split(p, { byLines: [["a", "z"], ["b", "c"]] }))
    expect(sum(byLines.shares.map((s) => s.amount))).toBe(p.totals.payable)
  })

  it("every line's attributed gross adds up to the bucket totals", () => {
    expect(sum(p.lines.map((l) => l.attributedGross)) + sum(p.documentCharges.map((c) => c.net + c.attributedVat))).toBe(p.totals.taxInclusive)
  })
})
