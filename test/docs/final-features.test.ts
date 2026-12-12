/**
 * Samples of docs/15-fatoora.md, docs/04-taxes.md (prices that include VAT), docs/03-orders.md (check,
 * modifiers) and docs/12-advanced.md (resolveCatalog), typechecked and run. Change a sample here and in its page together.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Result } from "effect"
import { Catalog, Currency, Order, Preset, Rules, SourceUnavailable, Tax } from "../../src/index.js"
import { Engine, resolveCatalog } from "../../src/advanced.js"
import { Pricing } from "../../src/index.js"
import { Fatoora } from "../../src/fatoora.js"
import { PricingClient } from "../../src/promise.js"
import { PricingTest } from "../../src/testing.js"

const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect)

describe("docs/15-fatoora.md", () => {
  const latte = Order.price({ currency: Currency.SAR, lines: [{ id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n }] })

  it("simplified: the sample and its numbers", async () => {
    const program = Effect.gen(function* () {
      const priced = yield* latte
      const input = yield* Fatoora.simplified(priced, { number: "INV-1001", payment: { means: "card" } })
      return { input, totals: Fatoora.totals(input) }
    }).pipe(Effect.provide(Preset.Ksa))
    const { input, totals } = await run(program)
    expect(input.lines[0]).toMatchObject({ quantity: "2", unitPrice: "12.175" })
    expect(totals).toMatchObject({ lineExtension: "24.35", vat: "3.65", taxInclusive: "28.00", payable: "28.00" })
  })

  it("TotalsMismatch is catchable and carries each field", async () => {
    const priced = await run(latte.pipe(Effect.provide(Preset.Ksa)))
    const safe = Fatoora.simplified(priced, { number: "INV-1002" }).pipe(
      Effect.catchTag("TotalsMismatch", (e) => Effect.fail(`do not issue: ${e.mismatches.map((m) => m.field).join(", ")}`))
    )
    expect(await run(safe)).toMatchObject({ number: "INV-1002" })
  })

  it("a foreign order needs rate; Z and E need a VATEX code; O defaults", async () => {
    const usd = await run(Order.price({ currency: Currency.USD, lines: [{ id: "u", name: "U", quantity: 1, unitPrice: 1000n }] }).pipe(Effect.provide(Preset.Ksa)))
    expect((await run(Effect.flip(Fatoora.simplified(usd, { number: "INV-1003" }))))._tag).toBe("NotExpressible")
    expect((await run(Fatoora.simplified(usd, { number: "INV-1003", rate: "3.75" }))).currency).toEqual({ code: "USD", rate: "3.75" })
    const layer = PricingTest.layer({ taxes: [Tax.vat({ bps: 1500 }), Tax.zero("VATEX-SA-35"), Tax.zero(), Tax.outOfScope()] })
    const line = (tax: Tax.Tax) => Order.price({ currency: Currency.SAR, lines: [{ id: "x", name: "X", quantity: 1, unitPrice: 1000n, tax }] }).pipe(Effect.provide(layer))
    expect((await run(Effect.flip(Fatoora.simplified(await run(line(Tax.zero())), { number: "n" }))))._tag).toBe("ExemptionCodeInvalid")
    expect((await run(Fatoora.simplified(await run(line(Tax.zero("VATEX-SA-35"))), { number: "n" }))).lines[0]?.vat.exemptionCode).toBe("VATEX-SA-35")
    expect((await run(Fatoora.simplified(await run(line(Tax.outOfScope())), { number: "n" }))).lines[0]?.vat.exemptionCode).toBe("VATEX-SA-OOS")
  })

  it("credit note from a refund", async () => {
    const note = Effect.gen(function* () {
      const priced = yield* latte
      const refund = yield* Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] })
      const input = yield* Fatoora.creditNote(refund, {
        priced,
        original: { number: "INV-1001", issueDate: "2026-12-09" },
        number: "CN-0001",
        reason: "Goods returned by customer"
      })
      return { input, refund }
    }).pipe(Effect.provide(Preset.Ksa))
    const { input, refund } = await run(note)
    expect(input).toMatchObject({ type: "credit-note", number: "CN-0001", reason: "Goods returned by customer", original: { number: "INV-1001" } })
    expect(Fatoora.totals(input).vat).toBe(`${refund.standaloneVat / 100n}.${String(refund.standaloneVat % 100n).padStart(2, "0")}`)
  })
})

describe("docs/04-taxes.md: prices that include VAT", () => {
  const base = { currency: Currency.SAR, lines: [{ id: "l1", quantity: 2, unitPrice: 2800n }] } as const

  it("2 × 28.00 is 56.01, and the quote says it cannot capture 56.00", async () => {
    const priced = await run(Order.price({ ...base, quotedPayable: 5600n }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ taxExclusive: 4870n, vat: 731n, taxInclusive: 5601n, payable: 5601n })
    expect(priced.quote).toEqual({ quotedPayable: 5600n, difference: 1n, canCapture: false })
  })

  it("an approved payableRounding of -1n charges 56.00 and reaches the invoice as BT-114", async () => {
    const priced = await run(Order.price({
      ...base, payableRounding: { amount: -1n, approved: true }, quotedPayable: 5600n
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ taxExclusive: 4870n, vat: 731n, taxInclusive: 5601n, payableRounding: -1n, payable: 5600n })
    expect(priced.quote).toEqual({ quotedPayable: 5600n, difference: 0n, canCapture: true })
    const input = await run(Fatoora.simplified(priced, { number: "INV-1" }))
    expect(input.rounding).toBe("-0.01")
    expect(Fatoora.totals(input).payable).toBe("56.00")
  })

  it("without approval it is rounding.unapproved", async () => {
    const e = await run(Effect.flip(Order.price({ ...base, payableRounding: { amount: -1n } }).pipe(Effect.provide(Preset.Ksa))))
    expect(e).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "rounding.unapproved" }] })
  })

  it("cash rounding down also reaches 56.00, off the invoice", async () => {
    const priced = await run(Order.price({
      ...base, cashRounding: { increment: 5n, mode: "down" }, payment: { method: "cash" }
    }).pipe(Effect.provide(Preset.Ksa)))
    expect(priced.totals).toMatchObject({ cashRounding: -1n, payable: 5600n })
    const input = await run(Fatoora.simplified(priced, { number: "INV-2" }))
    expect(input.rounding).toBeUndefined()
    expect(Fatoora.totals(input).payable).toBe("56.01")
  })
})

describe("docs/03-orders.md: Order.check and modifiers", () => {
  const burger: Catalog.Item = {
    id: "burger", name: "Burger", version: "41", categories: ["mains"],
    variants: [{ id: "single", name: "Single", price: 2200n }],
    modifierLists: [{ id: "extras", name: "Extras", included: 1, options: [{ id: "cheese", name: "Cheese", price: 200n }] }]
  }

  it("check returns data: ok, issues, available, explain", async () => {
    const layer = PricingTest.layer({ catalog: [burger] })
    const good = await run(Order.check({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, item: { id: "burger" } }] }).pipe(Effect.provide(layer)))
    expect(good).toEqual({ ok: true, issues: [], available: [], explain: [] })
    const bad = await run(Order.check({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, item: { id: "burgr" } }] }).pipe(Effect.provide(layer)))
    expect(bad.ok).toBe(false)
    expect(bad.issues.map((i) => i.code)).toEqual(["item.unknown"])
  })

  it("the Promise twin checks too", async () => {
    await using pricing = PricingClient.make({ layer: PricingTest.layer() })
    const checked = await pricing.check({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 0, unitPrice: 100n }] })
    expect(checked.ok).toBe(false)
  })

  it("PricedLine.modifiers lists free and charged modifiers", async () => {
    const priced = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "l1", quantity: 1, item: { id: "burger" }, modifiers: [{ option: "cheese", quantity: 2 }] }]
    }).pipe(Effect.provide(PricingTest.layer({ catalog: [burger] }))))
    expect(priced.line("l1").modifiers).toEqual([{ id: "cheese", name: "Cheese", quantity: 2, free: 1, charged: 1, line: "l1/cheese" }])
    const free = await run(Order.price({
      currency: Currency.SAR,
      lines: [{ id: "l1", quantity: 1, item: { id: "burger" }, modifiers: [{ option: "cheese", quantity: 1 }] }]
    }).pipe(Effect.provide(PricingTest.layer({ catalog: [burger] }))))
    expect(free.line("l1").modifiers).toEqual([{ id: "cheese", name: "Cheese", quantity: 1, free: 1, charged: 0 }])
  })
})

describe("docs/12-advanced.md: a catalog without Effect", () => {
  it("resolveCatalog then Engine.compute", () => {
    const menu: ReadonlyArray<Catalog.Item> = [
      { id: "latte", name: "Latte", version: "7", categories: ["drinks"], variants: [{ id: "regular", name: "Regular", price: 1400n }] }
    ]
    const resolved = resolveCatalog(
      { currency: Currency.SAR, lines: [{ id: "l1", quantity: 2, item: { id: "latte" } }] },
      menu,
      Pricing.defaults
    )
    if (Result.isFailure(resolved)) throw resolved.failure
    const result = Engine.compute(resolved.success.input, {
      options: Pricing.defaults,
      taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] },
      catalog: resolved.success.catalog
    })
    if (Result.isFailure(result)) throw result.failure
    expect(result.success.totals).toMatchObject({ taxExclusive: 2800n, vat: 420n, payable: 3220n })
    expect(result.success.line("l1").item?.version).toBe("7")
  })
})

describe("skills loaders: a rules loader that fails SourceUnavailable", () => {
  it("maps a down database to SourceUnavailable { source: rules }", async () => {
    const db = { activeRules: (_m: string | undefined): Promise<ReadonlyArray<{ json: unknown }>> => Promise.reject(new Error("db down")) }
    const load = (merchant: string | undefined) =>
      Effect.tryPromise(() => db.activeRules(merchant)).pipe(
        Effect.map(() => [] as ReadonlyArray<never>),
        Effect.mapError((cause) => new SourceUnavailable({ source: "rules", cause }))
      )
    const layer = Layer.merge(Preset.Ksa, Rules.layerLoader(Rules.make((q) => load(q.merchant))))
    const e = await run(Effect.flip(Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 100n }] }).pipe(Effect.provide(layer))))
    expect(e).toMatchObject({ _tag: "SourceUnavailable", source: "rules" })
  })
})
