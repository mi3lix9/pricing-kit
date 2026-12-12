/**
 * Every code sample in `docs/`, `README.md` and `skills/` lives here, typechecked and run.
 * When a sample shows a number, the number is asserted. Change a sample here and in the
 * page that shows it, together.
 */
import { describe, expect, it } from "@effect/vitest"
import { Cause, DateTime, Effect, Layer, Schema } from "effect"
import {
  Catalog, CatalogUnavailable, Charge, Currency, Discount, Fx, Levy, Match, Money, Order, Preset, Pricing, Rules, Tax, Taxes, Unit,
  isPricingError
} from "../../src/index.js"
import { Allocate, Engine, Rational } from "../../src/advanced.js"
import { PricingClient } from "../../src/promise.js"
import { PricingTest } from "../../src/testing.js"

const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect)
const fail = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(Effect.flip(effect))

describe("taxes: backing out per bucket", () => {
  const lines = [{ id: "a", quantity: 1, unitPrice: 4500n }, { id: "b", quantity: 1, unitPrice: 600n }, { id: "c", quantity: 1, unitPrice: 700n }]

  it("inclusiveBackOut: bucket on the KSA preset, against the per-line default", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines, quotedPayable: 5800n }).pipe(Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" }))))
    expect(priced.totals).toMatchObject({ taxExclusive: 5043n, vat: 756n, taxInclusive: 5799n })
    expect(priced.quote?.difference).toBe(-1n)
    const perLine = await run(Order.price({ currency: Currency.SAR, lines }).pipe(Effect.provide(Preset.Ksa)))
    expect(perLine.totals).toMatchObject({ taxExclusive: 5044n, vat: 757n, taxInclusive: 5801n })
    const one = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 3300n }] }).pipe(Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" }))))
    expect(one.totals).toMatchObject({ taxExclusive: 2869n, vat: 430n, taxInclusive: 3299n })
    const two = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 2, unitPrice: 2800n }] }).pipe(Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" }))))
    expect(two.totals).toMatchObject({ taxExclusive: 4869n, vat: 730n, taxInclusive: 5599n })
  })
})

describe("README and getting started", () => {
  it("quick start: a restaurant order on the KSA preset", async () => {
    const lunch = Discount.percent({ id: "lunch", bps: 1000 })

    const program = Effect.gen(function* () {
      const priced = yield* Order.price({
        currency: Currency.SAR,
        lines: [
          { id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n, discounts: [lunch] },
          { id: "l2", name: "Rice", quantity: 1250, unit: Unit.kg, unitPrice: 1200n }
        ]
      })
      return priced
    })

    const priced = await run(program.pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals.payable).toBe(6540n) // 65.40 SAR, VAT included
    expect(priced.totals.vat).toBe(853n)
    expect(priced.line("l1").itemDiscountNet).toBe(487n)
    expect(Money.toDecimal(priced.totals.payable, priced.currency)).toBe("65.40")
  })

  it("a Priced result survives JSON: store it with the order", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, unitPrice: 2800n }] }).pipe(Effect.provide(Preset.Ksa)))
    const json = JSON.stringify(Schema.encodeSync(Order.Priced)(priced)) // bigints travel as integer strings
    const back = Schema.decodeUnknownSync(Order.Priced)(JSON.parse(json))
    expect(back.totals.payable).toBe(2800n)
    expect(back.hash).toBe(priced.hash)
  })

  it("quick start with Promises", async () => {
    await using pricing = PricingClient.make({ layer: Preset.Ksa })
    const priced = await pricing.price({
      currency: Currency.SAR,
      lines: [{ id: "l1", name: "Burger", quantity: 1, unitPrice: 2800n }]
    })
    expect(priced.totals.payable).toBe(2800n)
  })

  it("Money.parse and Money.format bridge decimal strings", async () => {
    expect(await run(Money.parse("28.50", Currency.SAR))).toBe(2850n)
    expect(Money.toDecimal(2850n, Currency.SAR)).toBe("28.50")
    expect(Money.toDecimal(2850n, Currency.KWD)).toBe("2.850")
    expect(Money.format(1234567n, Currency.SAR)).toBe("12345.67")
    const bad = await fail(Money.parse("28.505", Currency.SAR))
    expect(bad.issues[0]?.code).toBe("amount.imprecise")
  })

  it("quantities are unit steps", () => {
    expect(Unit.kg.precision).toBe(3)
    expect(Unit.withPrecision(Unit.piece, 1).precision).toBe(1) // half portions: 5 steps = 0.5
  })
})

describe("concepts: the waterfall", () => {
  const input = {
    currency: Currency.SAR,
    lines: [
      {
        id: "a", quantity: 2, unitPrice: 10000n,
        discounts: [Discount.percent({ id: "ten", bps: 1000 })],
        charges: [Charge.amount({ id: "wrap", amount: 500n, basis: "exclusive" })]
      },
      { id: "b", quantity: 1, unitPrice: 5000n, tax: Tax.zero("VATEX-SA-32") }
    ],
    discounts: [Discount.amount({ id: "coupon", amount: 1000n, basis: "exclusive", per: "order" })],
    charges: [Charge.percent({ id: "service", bps: 1000, tax: Tax.vat({ bps: 1500 }) })]
  } satisfies Order.Input

  it("walks every stage", async () => {
    const priced = await run(Order.price(input).pipe(Effect.provide(Preset.ksa({ pricesIncludeTax: false }))))
    const a = priced.line("a")
    expect([a.merchandiseNet, a.itemDiscountNet, a.itemChargeNet, a.invoiceNet]).toEqual([20000n, 2000n, 500n, 18500n])
    expect([a.orderDiscountNet, a.effectiveNet]).toEqual([783n, 17717n])
    expect(priced.documentDiscounts.map((d) => [d.tax.category, d.net])).toEqual([["S", 783n], ["Z", 217n]])
    expect(priced.documentCharges.map((c) => [c.id, c.net, c.attributedVat])).toEqual([["service", 2200n, 330n]])
    expect(priced.taxes.map((t) => [t.tax.category, t.net, t.vat])).toEqual([["S", 19917n, 2988n], ["Z", 4783n, 0n]])
    expect(priced.totals).toMatchObject({
      lineNetTotal: 23500n, documentDiscountNet: 1000n, documentChargeNet: 2200n,
      taxExclusive: 24700n, vat: 2988n, taxInclusive: 27688n, payable: 27688n
    })
  })

  it("inclusive prices are backed out once: 100.00 gross → net 86.96 + VAT 13.04", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n }] }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ taxExclusive: 8696n, vat: 1304n, taxInclusive: 10000n })
  })

  it("an inclusive sticker price can land one halala off: 2 × 28.00 gross is 56.01", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 2, unitPrice: 2800n }] }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ taxExclusive: 4870n, vat: 731n, payable: 5601n }) // net 48.6957 → 48.70, VAT 48.70 × 15% = 7.305 → 7.31
  })

  it("line VAT and attributed VAT: two 0.10 lines", async () => {
    const lines = ["a", "b"].map((id) => ({ id, quantity: 1, unitPrice: 10n }))
    const priced = await run(Order.price({ currency: Currency.SAR, lines }).pipe(Effect.provide(Preset.ksa({ pricesIncludeTax: false }))))
    expect(priced.totals.vat).toBe(3n) // 0.20 × 15% = 0.03: one rounding for the bucket
    expect(priced.lines.map((l) => l.lineVat)).toEqual([2n, 2n]) // each 0.015 rounded alone: 0.04 in total
    expect(priced.lines.map((l) => l.attributedVat)).toEqual([2n, 1n]) // the bucket's 0.03, shared by largest remainder
  })

  it("the same input and policy give the same hash", async () => {
    const price = () => Order.price(input).pipe(Effect.provide(Preset.ksa({ pricesIncludeTax: false })))
    expect((await run(price())).hash).toBe((await run(price())).hash)
  })
})

describe("orders", () => {
  it("quote protection reports a mismatch and never fixes it", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR, quotedPayable: 11500n,
      lines: [{ id: "a", quantity: 1, unitPrice: 10000n, discounts: [Discount.percent({ id: "x", bps: 1250 })] }]
    }).pipe(Effect.provide(Preset.ksa({ pricesIncludeTax: false }))))
    expect(priced.totals.payable).toBe(10063n)
    expect(priced.quote).toEqual({ quotedPayable: 11500n, difference: -1437n, canCapture: false })
  })

  it("cash rounding, then tip", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "a", quantity: 1, unitPrice: 1237n }],
      payment: { method: "cash" },
      cashRounding: { increment: 5n, mode: "nearest", only: ["cash"] },
      tip: { bps: 1000, of: "beforeTax" }
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ taxInclusive: 1237n, cashRounding: -2n, tip: 108n, payable: 1343n })
  })

  it("prepaid and approved payable rounding change the payable, never the VAT", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "a", quantity: 1, unitPrice: 10000n }],
      prepaid: 3000n,
      payableRounding: { amount: -5n, approved: true }
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ vat: 1304n, taxInclusive: 10000n, payable: 6995n })
  })

  it("unapproved payable rounding is refused", async () => {
    const e = await fail(Order.price({
      currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n }], payableRounding: { amount: 1n }
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(e).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "rounding.unapproved" }] })
  })

  it("a price per 100 g: 250 g at 45.00 per 100 g is 112.50", async () => {
    const saffron = {
      id: "s", quantity: 250, unit: Unit.g, unitPrice: 4500n, per: { quantity: 100, unit: Unit.g }
    } satisfies Order.Line
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [saffron] }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.line("s").merchandiseNet).toBe(9783n) // 112.50 gross, backed out of 15% VAT
    expect(priced.totals.payable).toBe(11250n)
  })

  it("a free-form modifier becomes its own line", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "l1", quantity: 2, unitPrice: 2800n, modifiers: [{ id: "cheese", name: "Extra cheese", quantity: 1, unitPrice: 200n }] }]
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.lines.map((l) => l.id)).toEqual(["l1", "l1/cheese"])
    expect(priced.totals.payable).toBe(6001n) // 60.00 gross, one halala up: see the inclusive back-out
  })

  it("a catalog-less line may carry a name, tags and an item identity for rules", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "l1", quantity: 1, unitPrice: 2800n, item: { id: "burger", categories: ["mains"] }, tags: ["grill"] }]
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.lines[0]?.item).toBeUndefined() // identity is for matching; catalog facts are frozen only when a catalog was used
  })
})

describe("orders: the page sample", () => {
  it("prices the first sample", async () => {
    const input = {
      currency: Currency.SAR,
      lines: [
        { id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n, discounts: [Discount.percent({ id: "loyal", bps: 500 })] },
        { id: "l2", name: "Saffron", quantity: 250, unit: Unit.g, unitPrice: 4500n, per: { quantity: 100, unit: Unit.g } }
      ],
      charges: [Charge.percent({ id: "service", bps: 1000, tax: Tax.vat({ bps: 1500 }) })],
      prepaid: 2000n,
      payment: { method: "card" }
    } satisfies Order.Input
    const priced = await run(Order.price(input).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ taxInclusive: 15302n, prepaid: 2000n, payable: 13302n })
  })
})

describe("taxes", () => {
  it("Taxes.layer and per-line tax", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [
        { id: "a", quantity: 1, unitPrice: 10000n },
        { id: "b", quantity: 1, unitPrice: 10000n, tax: Tax.exempt("VATEX-SA-29") }
      ]
    }).pipe(Effect.provide(Layer.mergeAll(Pricing.layer({ pricesIncludeTax: false }), Taxes.layer([Tax.vat({ bps: 1500 })])))))
    expect(priced.taxes.map((t) => [t.tax.category, t.net, t.vat])).toEqual([["E", 10000n, 0n], ["S", 10000n, 1500n]])
  })

  it("a loader serves every merchant", async () => {
    const loader = Taxes.make((q) => Effect.succeed(q.merchant === "uae-branch" ? [Tax.vat({ bps: 500 })] : [Tax.vat({ bps: 1500 })]))
    const priced = await run(Order.price({
      currency: Currency.SAR, merchant: "uae-branch", lines: [{ id: "a", quantity: 1, unitPrice: 10000n, priceIncludesTax: false }]
    }).pipe(Effect.provide(loader)))
    expect(priced.totals.vat).toBe(500n)
  })

  it("Preset.Generic and Taxes.none: outside scope", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n }] }).pipe(Effect.provide(Preset.Generic)))
    expect(priced.line("a").tax).toEqual({ category: "O", bps: 0 })
    expect(priced.totals.payable).toBe(10000n)
  })

  it("Preset.ksa patches one setting", async () => {
    const layer = Preset.ksa({ rounding: { tax: "half-even" } })
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n }] }).pipe(Effect.provide(layer)))
    expect(priced.policy.options.rounding).toEqual({ price: "half-from-zero", tax: "half-even", discount: "half-from-zero" })
  })

  it("Pricing.withOptions changes one call", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n }] }).pipe(
      Pricing.withOptions({ pricesIncludeTax: false }),
      Effect.provide(Preset.Ksa)
    ))
    expect(priced.totals.payable).toBe(11500n)
  })

  it("no taxes configured is an error, not a silent zero", async () => {
    const e = await fail(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 100n }] }))
    expect(e._tag).toBe("TaxesNotConfigured")
    if (e._tag === "TaxesNotConfigured") expect(e.fix).toBe("Provide Preset.Ksa, Taxes.layer([...]) or Taxes.none")
  })
})

describe("taxes: levies", () => {
  const vat = Tax.vat({ bps: 1500 })
  const policy = (levies?: ReadonlyArray<Levy.Levy>) => Layer.mergeAll(Pricing.layer({ pricesIncludeTax: false }), Taxes.layer([vat], levies))

  it("VAT plus an additive municipality tax", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "a", quantity: 1, unitPrice: 10000n, levies: [Levy.additive({ id: "muni", bps: 500 })] }]
    }).pipe(Effect.provide(policy())))
    expect(priced.totals.vat).toBe(1500n) // VAT only
    expect(priced.totals.levy).toBe(500n)
    expect(priced.totals.taxInclusive).toBe(12000n)
    expect(priced.levies).toEqual([{ id: "muni", bps: 500, net: 10000n, amount: 500n }])
  })

  it("a price that holds VAT and an inclusive levy", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "a", quantity: 1, unitPrice: 12000n, priceIncludesTax: true, levies: [Levy.inclusive({ id: "muni", bps: 500 })] }]
    }).pipe(Effect.provide(policy())))
    expect(priced.totals.taxExclusive).toBe(10000n) // 12000 / 1.20
    expect([priced.totals.vat, priced.totals.levy, priced.totals.payable]).toEqual([1500n, 500n, 12000n])
  })

  it("Taxes levies reach the lines their matcher accepts", async () => {
    const tourism = Levy.additive({ id: "tourism", bps: 200, on: Match.tags(["lodging"]) })
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "room", quantity: 1, unitPrice: 10000n, tags: ["lodging"] }, { id: "meal", quantity: 1, unitPrice: 5000n }]
    }).pipe(Effect.provide(policy([tourism]))))
    expect(priced.line("room").levies).toEqual([{ id: "tourism", bps: 200, amount: 200n }])
    expect(priced.line("meal").levies).toBeUndefined()
  })

  it("an order charge carries levies too", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "a", quantity: 1, unitPrice: 10000n }],
      charges: [Charge.amount({ id: "fee", amount: 1000n, basis: "exclusive", per: "order", tax: vat, levies: [Levy.additive({ id: "muni", bps: 500 })] })]
    }).pipe(Effect.provide(policy())))
    expect(priced.documentCharges[0]!.levies).toEqual([{ id: "muni", bps: 500, amount: 50n }])
  })
})

describe("rules", () => {
  const happy = Discount.percent({
    id: "happy", bps: 2000, on: Match.categories(["drinks"]),
    hours: [{ days: ["MO", "TU", "WE", "TH", "FR"], from: "16:00", until: "19:00" }]
  })
  const staff = Discount.percent({ id: "staff", bps: 5000, trigger: "manual" })
  const welcome = Discount.amount({ id: "welcome", amount: 1000n, basis: "inclusive", per: "order", trigger: { code: "WELCOME" } })
  const lines = [
    { id: "l1", quantity: 2, unitPrice: 1500n, item: { id: "latte", categories: ["drinks"] } },
    { id: "l2", quantity: 1, unitPrice: 2500n, item: { id: "cake", categories: ["food"] } }
  ]
  const at = (now: string) => PricingTest.layer({ now })

  it("hours are local to Pricing.Options.timeZone (Riyadh is UTC+3)", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines }).pipe(Rules.with([happy, staff, welcome]), Effect.provide(at("2027-03-01T13:00:00Z"))))
    expect(priced.totals.payable).toBe(4900n)
    expect(priced.discount("happy").amount).toBe(-522n) // Monday 16:00 in Riyadh: negative, net
    expect(priced.available).toEqual([{ lineId: "l1", rules: ["staff"] }, { lineId: "l2", rules: ["staff"] }])
    expect(priced.explain.map((e) => [e.id, e.reason])).toEqual([["staff", "manualNotApplied"], ["welcome", "codeNotEntered"]])
  })

  it("outside the window it is explained, not applied", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines }).pipe(Rules.with([happy]), Effect.provide(at("2027-03-01T10:00:00Z"))))
    expect(priced.totals.payable).toBe(5500n)
    expect(priced.explain).toEqual([{ id: "happy", kind: "discount", reason: "outsideHours", lines: ["l1"] }])
  })

  it("a code and a manual apply", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines, codes: ["welcome"], apply: ["staff"] }).pipe(
      Rules.with([happy, staff, welcome]), Effect.provide(at("2027-03-01T10:00:00Z"))
    ))
    expect(priced.adjustments.map((a) => [a.id, a.scope, a.amount])).toEqual([["staff", "order", -2392n], ["welcome", "order", -870n]])
    expect(priced.totals.payable).toBe(1749n)
  })

  it("block wins over everything", async () => {
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ ...lines[0]!, block: [happy] }, lines[1]!] }).pipe(
      Rules.with([happy]), Effect.provide(at("2027-03-01T13:00:00Z"))
    ))
    expect(priced.explain).toEqual([{ id: "happy", kind: "discount", reason: "blocked", lines: ["l1"] }])
  })

  it("rules that cannot combine and tie on priority are a RuleConflict", async () => {
    const a = Discount.percent({ id: "a", bps: 1000, combinesWith: [] })
    const b = Discount.percent({ id: "b", bps: 1000 })
    const e = await fail(Order.price({ currency: Currency.SAR, lines }).pipe(Rules.with([a, b]), Effect.provide(at("2027-03-01T10:00:00Z"))))
    expect(e._tag).toBe("RuleConflict")
    const fixed = Discount.percent({ id: "a", bps: 1000, combinesWith: [], priority: 1 })
    const priced = await run(Order.price({ currency: Currency.SAR, lines }).pipe(Rules.with([fixed, b]), Effect.provide(at("2027-03-01T10:00:00Z"))))
    expect(priced.explain).toEqual([{ id: "b", kind: "discount", reason: "lostToCombination", lines: ["l1", "l2"] }])
  })

  it("rules are JSON: decode a row from a database", () => {
    const row = { _tag: "Percent", id: "happy", kind: "discount", bps: 2000, on: { _tag: "Categories", ids: ["drinks"] } }
    const rule = Schema.decodeUnknownSync(Schema.toType(Discount.Discount))(row)
    expect(rule.id).toBe("happy")
  })

  it("a loader serves every merchant, and cached keeps one load per merchant", async () => {
    let loads = 0
    const db = (merchant: string | undefined) => Effect.sync(() => { loads++; return merchant === "m1" ? [happy] : [] })
    const layer = Layer.unwrap(
      Rules.cached({ timeToLive: "5 minutes" })(Rules.make((q) => db(q.merchant))).pipe(Effect.map(Rules.layerLoader))
    )
    const twice = Effect.gen(function* () {
      const first = yield* Order.price({ currency: Currency.SAR, merchant: "m1", lines })
      yield* Order.price({ currency: Currency.SAR, merchant: "m1", lines })
      return first
    }).pipe(Effect.provide(Layer.mergeAll(layer, at("2027-03-01T13:00:00Z"))))
    expect((await run(twice)).totals.payable).toBe(4900n)
    expect(loads).toBe(1)
  })
})

describe("catalog", () => {
  const burger: Catalog.Item = {
    id: "burger", name: "Burger", version: "41", categories: ["mains"],
    variants: [
      { id: "single", name: "Single", price: 2200n },
      { id: "double", name: "Double", prices: [{ amount: 2800n }, { amount: 3100n, channel: "delivery" }] }
    ],
    modifierLists: [{ id: "extras", name: "Extras", included: 1, options: [{ id: "cheese", name: "Cheese", price: 200n }] }]
  }

  it("a line sends ids and quantities; facts come from the catalog", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR, channel: "delivery",
      lines: [{ id: "l1", quantity: 2, item: { id: "burger", variant: "double" }, modifiers: [{ option: "cheese", quantity: 2 }] }]
    }).pipe(Catalog.with([burger]), Effect.provide(Preset.Ksa)))
    expect(priced.lines.map((l) => [l.id, l.quantity, l.merchandiseNet])).toEqual([["l1", 2, 5391n], ["l1/cheese", 2, 348n]])
    expect(priced.totals.payable).toBe(6600n) // 2 × 31.00 delivery price + 2 charged cheeses (1 free per burger)
    expect(priced.policy.source.catalog).toEqual({ provided: true, versions: { burger: "41" } })
    expect(priced.line("l1").item).toMatchObject({ id: "burger", variant: "double", price: 3100n, version: "41" })
  })

  it("an unknown item is an InvalidInput with a fix", async () => {
    const e = await fail(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, item: { id: "nope" } }] }).pipe(Catalog.with([burger]), Effect.provide(Preset.Ksa)))
    expect(e).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "item.unknown", path: ["lines", 0, "item", "id"] }] })
  })

  it("a loader reads your database, and a failure is CatalogUnavailable, never a zero price", async () => {
    const db = { items: async (_ids: ReadonlyArray<string>): Promise<ReadonlyArray<Catalog.Item>> => { throw new Error("connection refused") } }
    const layer = Catalog.make((q) =>
      Effect.tryPromise({ try: () => db.items(q.ids), catch: (cause) => new CatalogUnavailable({ reason: "failed", cause }) }))
    const e = await fail(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, item: { id: "burger", variant: "single" } }] }).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, layer))))
    expect(e).toMatchObject({ _tag: "CatalogUnavailable", reason: "failed" })
  })

  it("Catalog.fromPromise is the same for apps without Effect, and cached asks once per item", async () => {
    let calls = 0
    const source = Catalog.fromPromise(async (q) => { calls++; return q.ids.includes("burger") ? [burger] : [] })
    const layer = Layer.mergeAll(Preset.Ksa, source.pipe(Catalog.cached({ timeToLive: "1 minute" })))
    const input = { currency: Currency.SAR, merchant: "m1", lines: [{ id: "l1", quantity: 1, item: { id: "burger", variant: "single" } }] } satisfies Order.Input
    const twice = Effect.all([Order.price(input), Order.price(input)]).pipe(Effect.provide(layer))
    await run(twice)
    expect(calls).toBe(1)
  })

  it("a menu file", async () => {
    const menu = Schema.decodeUnknownSync(Catalog.Menu)({ version: "9", items: [{ id: "water", name: "Water", version: "7", variants: [{ id: "std", name: "Std", price: "500" }] }] })
    const priced = await run(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 3, item: { id: "water" } }] }).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, Catalog.layer(menu)))))
    expect(priced.totals.payable).toBe(1500n)
  })

  it("a price override is audited, and allowed only on listed channels", async () => {
    const layer = Preset.ksa({ priceOverrides: { channels: ["pos"], requireReason: true } })
    const priced = await run(Order.price({
      currency: Currency.SAR, channel: "pos",
      lines: [{ id: "l1", quantity: 1, item: { id: "burger", variant: "double" }, priceOverride: { unitPrice: 2000n, reason: "damaged", by: "sam" } }]
    }).pipe(Catalog.with([burger]), Effect.provide(layer)))
    expect(priced.line("l1").override).toEqual({ from: 2800n, to: 2000n, reason: "damaged", by: "sam" })
    const denied = await fail(Order.price({
      currency: Currency.SAR, channel: "online",
      lines: [{ id: "l1", quantity: 1, item: { id: "burger", variant: "double" }, priceOverride: { unitPrice: 2000n, reason: "x" } }]
    }).pipe(Catalog.with([burger]), Effect.provide(layer)))
    expect(denied).toMatchObject({ issues: [{ code: "price.overrideNotAllowed" }] })
  })
})

describe("currencies", () => {
  const rates = Fx.fixed({ base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } }) // 1.00 USD = 3.75 SAR

  it("a foreign price converts; a report currency gets its own rounded totals", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR, reportCurrencies: [Currency.USD],
      lines: [
        { id: "l1", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) },
        { id: "l2", quantity: 1, unitPrice: 2500n }
      ]
    }).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, rates))))
    expect(priced.totals.payable).toBe(6250n) // 10.00 USD = 37.50 SAR, plus 25.00
    expect(priced.fx?.rates[0]).toMatchObject({ ratio: { from: 100, to: 375 }, source: "fixed", lines: ["l1"] })
    expect(priced.fx?.reports?.[0]).toMatchObject({ taxExclusive: 1449n, vat: 217n, taxInclusive: 1666n })
  })

  it("a missing rate is FxRateMissing", async () => {
    const e = await fail(Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) }] }).pipe(Effect.provide(Preset.Ksa)))
    expect(e._tag).toBe("FxRateMissing")
  })

  it("fixed prices per currency: the order currency's own wins", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, unitPrice: { SAR: 2800n, AED: 2700n } }]
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals.payable).toBe(2800n)
  })

  it("a custom currency and a three-decimal one", async () => {
    const PTS = Currency.make({ code: "PTS", exponent: 0 })
    const priced = await run(Order.price({ currency: PTS, lines: [{ id: "l1", quantity: 3, unitPrice: 40n }] }).pipe(Effect.provide(Preset.Generic)))
    expect(priced.totals.payable).toBe(120n)
    expect(Money.toDecimal(8978n, Currency.KWD)).toBe("8.978")
  })

  it("a JSON order uses the currency code", async () => {
    const priced = await run(Order.price({ currency: "SAR", lines: [{ id: "l1", quantity: 1, unitPrice: 11500n }] }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.currency.code).toBe("SAR")
  })
})

describe("refunds and splits", () => {
  const price = () => run(Order.price({
    currency: Currency.SAR,
    lines: [{ id: "a", quantity: 3, unitPrice: 1000n }, { id: "b", quantity: 1, unitPrice: 2500n }],
    charges: [Charge.percent({ id: "svc", bps: 1000, tax: Tax.vat({ bps: 1500 }) })]
  }).pipe(Effect.provide(Preset.Ksa)))

  it("refund by lines, cumulative, and fees on request", async () => {
    const priced = await price()
    expect(priced.totals).toMatchObject({ payable: 6050n, vat: 789n })
    const first = await run(Order.refund(priced, { lines: [{ id: "a", quantity: 1 }] }))
    expect(first.returnAmounts).toEqual({ goods: 1000n, fees: 0n, total: 1000n })
    expect(first.netAmounts).toEqual({ net: 870n, vat: 130n, discounts: 0n, fees: 0n })
    expect(first.remaining.gross).toBe(5050n)
    expect(first.original).toBe(priced.hash)

    const withFees = await run(Order.refund(priced, { lines: [{ id: "a", quantity: 1 }], fees: "refund" }))
    expect(withFees.returnAmounts).toEqual({ goods: 1000n, fees: 100n, total: 1100n })
    expect(withFees.netAmounts).toMatchObject({ net: 957n, vat: 143n })

    const second = await run(Order.refund(priced, { amount: 1000n, previous: [first] }))
    expect(second.cumulative).toMatchObject({ gross: 2000n, overReversal: 0n })
  })

  it("asking for more than is left is RefundExceeded", async () => {
    const priced = await price()
    const first = await run(Order.refund(priced, { lines: [{ id: "a", quantity: 1 }] }))
    const e = await fail(Order.refund(priced, { lines: [{ id: "a", quantity: 3 }], previous: [first, first] }))
    expect(e).toMatchObject({ _tag: "RefundExceeded", what: "quantity", available: 1n })
  })

  it("split: ways, byLines and amounts", async () => {
    const priced = await price()
    const even = await run(Order.split(priced, { ways: 3 }))
    expect(even.shares.map((s) => s.amount)).toEqual([2017n, 2017n, 2016n])
    const byLines = await run(Order.split(priced, { byLines: [["a"], ["b"]] }))
    expect(byLines.shares.map((s) => s.amount)).toEqual([3300n, 2750n])
    const bad = await fail(Order.split(priced, { amounts: [1n] }))
    expect(bad.issues[0]).toMatchObject({ code: "split.amountsMismatch", fix: "Make them add up to 6050" })
  })

  it("the Promise client has refund and split too", async () => {
    await using pricing = PricingClient.make({ layer: Preset.Ksa })
    const priced = await pricing.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 2, unitPrice: 5000n }] })
    const refund = await pricing.refund(priced, { lines: [{ id: "a", quantity: 1 }] })
    expect(refund.returnAmounts.total).toBe(5000n)
    const split = await pricing.split(priced, { ways: 2 })
    expect(split.shares.map((s) => s.amount)).toEqual([5000n, 5000n])
  })
})

describe("promise api", () => {
  it("failures reject with the tagged error class", async () => {
    await using pricing = PricingClient.make({ layer: Layer.empty })
    const e = await pricing.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 100n }] }).catch((x: unknown) => x)
    expect(isPricingError(e)).toBe(true)
    expect(e).toMatchObject({ _tag: "TaxesNotConfigured" })
  })

  it("an aborted signal rejects with signal.reason", async () => {
    await using pricing = PricingClient.make({ layer: Preset.Ksa })
    const controller = new AbortController()
    controller.abort(new Error("cancelled"))
    await expect(
      pricing.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 100n }] }, { signal: controller.signal })
    ).rejects.toThrow("cancelled")
  })
})

describe("testing", () => {
  it.effect("PricingTest.layer is the KSA preset", () =>
    Effect.gen(function* () {
      const priced = yield* Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, unitPrice: 11500n }] })
      expect(priced.totals.vat).toBe(1500n)
    }).pipe(Effect.provide(PricingTest.layer())))

  it.effect("taxes, options and a frozen clock", () =>
    Effect.gen(function* () {
      const priced = yield* Order.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, unitPrice: 11500n }] })
      expect(priced.totals.vat).toBe(548n)
      expect(DateTime.formatIso(priced.pricedAt!)).toBe("2026-12-09T09:00:00.000Z")
    }).pipe(Effect.provide(PricingTest.layer({ taxes: [Tax.vat({ bps: 500 })], now: "2026-12-09T09:00:00Z" }))))
})

describe("errors", () => {
  it("InvalidInput lists every issue at once", async () => {
    const e = await fail(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "a", quantity: 1.5, unitPrice: 100n }, { id: "a", quantity: 1, unitPrice: 100n }]
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(e._tag).toBe("InvalidInput")
    if (e._tag === "InvalidInput") expect(e.issues.map((i) => [i.code, i.path])).toEqual([["count.notInteger", ["lines", 0, "quantity"]], ["line.duplicateId", ["lines", 1, "id"]]])
  })

  it("UnitMismatch: grams priced per litre", async () => {
    const e = await fail(Order.price({
      currency: Currency.SAR, lines: [{ id: "a", quantity: 500, unit: Unit.g, unitPrice: 100n, per: { quantity: 1, unit: Unit.l } }]
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(e._tag).toBe("UnitMismatch")
  })

  it("a defect is not a PricingError", async () => {
    const exit = await Effect.runPromiseExit(Effect.die("boom"))
    expect(exit._tag === "Failure" && Cause.hasDies(exit.cause)).toBe(true)
  })
})

describe("advanced", () => {
  it("Engine.compute is pure and synchronous", () => {
    const result = Engine.compute(
      { currency: Currency.SAR, lines: [{ id: "a", quantity: 2, unitPrice: 11500n }] },
      { options: Pricing.defaults, taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] } }
    )
    if (result._tag !== "Success") throw result.failure
    expect(result.success.totals).toMatchObject({ taxExclusive: 23000n, vat: 3450n, payable: 26450n })
  })

  it("Engine.compute with rules and rates, no Effect runtime", () => {
    const result = Engine.compute(
      {
        currency: Currency.SAR,
        lines: [
          { id: "a", quantity: 1, unitPrice: 10000n, item: { id: "latte", categories: ["drinks"] } },
          { id: "b", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) }
        ]
      },
      {
        options: Pricing.defaults,
        taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] },
        rules: {
          rules: [Discount.percent({ id: "drinks10", bps: 1000, on: Match.categories(["drinks"]) })],
          pricedAt: DateTime.toUtc(DateTime.makeUnsafe("2027-03-01T13:00:00Z")),
          source: "provided"
        },
        rates: new Map([["USD>SAR", { from: 100, to: 375 }]]) // keyed "from>to": 100 USD cents = 375 SAR halalas
      }
    )
    if (result._tag !== "Success") throw result.failure
    expect(result.success.line("a").itemDiscountNet).toBe(1000n)
    expect(result.success.line("b").merchandiseNet).toBe(3750n)
    expect(result.success.totals.taxExclusive).toBe(12750n)
  })

  it("Rational and Allocate", () => {
    expect(Rational.round(Rational.make(5n, 2n), "half-even")).toBe(2n)
    expect(Rational.round(Rational.make(5n, 2n), "half-from-zero")).toBe(3n)
    const share = (id: string) => ({ id, weight: Rational.int(1n) })
    expect(Allocate.allocate(100n, [share("a"), share("b"), share("c")])).toEqual([["a", 34n], ["b", 33n], ["c", 33n]])
  })
})
