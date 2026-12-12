import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Ref, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Catalog, CatalogUnavailable, Currency, Discount, Order, Pricing, Tax, Taxes, Unit } from "../../src/index.js"

const burger: Catalog.Item = {
  id: "burger", name: "Burger", version: "41", unit: Unit.piece, categories: ["mains"], tags: ["grill"],
  variants: [
    { id: "single", name: "Single", price: 2200n },
    { id: "double", name: "Double", prices: [
      { amount: 2800n },
      { amount: 3100n, channel: "delivery" },
      { amount: 2700n, currency: Currency.AED },
      { amount: 2600n, customerGroup: "staff" }
    ] }
  ],
  modifierLists: [{ id: "extras", name: "Extras", min: 0, max: 5, included: 1,
    options: [{ id: "cheese", name: "Cheese", price: 200n }, { id: "bacon", name: "Bacon", price: 300n, tax: Tax.zero() }] }]
}
const water: Catalog.Item = { id: "water", name: "Water", version: "7", variants: [{ id: "std", name: "Std", price: 500n }], tax: Tax.exempt() }
const cake: Catalog.Item = { id: "cake", name: "Cake", version: "2", variants: [{ id: "std", name: "Std" }], openPrice: true }
const gone: Catalog.Item = { id: "gone", name: "Gone", version: "1", variants: [{ id: "std", name: "Std", price: 100n }], available: false }
const sized: Catalog.Item = {
  id: "sized", name: "Sized", version: "1", variants: [{ id: "a", name: "A", price: 100n }, { id: "b", name: "B", price: 200n }],
  modifierLists: [{ id: "pick", name: "Pick", min: 1, max: 2, options: [{ id: "x", name: "X", price: 50n }, { id: "y", name: "Y", price: 60n }] }]
}
const menu = [burger, water, cake, gone, sized]

const Base = Layer.mergeAll(Pricing.layer({}), Taxes.layer([Tax.vat({ bps: 1500 })]))
const price = (input: Order.Input, items: ReadonlyArray<Catalog.Item> = menu) =>
  Order.price(input).pipe(Catalog.with(items), Effect.provide(Base))

const order = (lines: Order.Input["lines"], extra: Partial<Order.Input> = {}): Order.Input =>
  ({ currency: Currency.SAR, lines, ...extra })
const dbl = (extra: Partial<Order.Line> = {}): Order.Line => ({ id: "l1", item: { id: "burger", variant: "double" }, quantity: 1, ...extra })

const failure = (input: Order.Input, items?: ReadonlyArray<Catalog.Item>) => Effect.flip(price(input, items))
const issues = (e: unknown) => (e as { issues: ReadonlyArray<{ code: string; message: string; path: ReadonlyArray<unknown> }> }).issues
const codes = (e: unknown) => issues(e).map((i) => i.code)

describe("lookup", () => {
  it.effect("one batched call per order with every distinct item id; none when no line has an item", () =>
    Effect.gen(function*() {
      const calls = yield* Ref.make<Array<ReadonlyArray<string>>>([])
      const L = Layer.mergeAll(Base, Catalog.make((q) => Ref.update(calls, (c) => [...c, q.ids]).pipe(Effect.as(menu))))
      yield* Order.price(order([dbl(), dbl({ id: "l2" }), { id: "l3", item: { id: "water" }, quantity: 1 }])).pipe(Effect.provide(L))
      expect(yield* Ref.get(calls)).toEqual([["burger", "water"]])
      yield* Order.price(order([{ id: "a", name: "Custom", quantity: 1, unitPrice: 100n }])).pipe(Effect.provide(L))
      expect((yield* Ref.get(calls)).length).toBe(1)
    }))

  it.effect("the query carries merchant, channel, customer, currency and the pricing instant", () =>
    Effect.gen(function*() {
      const seen = yield* Ref.make<Catalog.Query | undefined>(undefined)
      const L = Layer.mergeAll(Base, Catalog.make((q) => Ref.set(seen, q).pipe(Effect.as(menu))))
      yield* Order.price(order([dbl()], { merchant: "m1", channel: "pos", customer: { groups: ["staff"] } })).pipe(Effect.provide(L))
      const q = (yield* Ref.get(seen))!
      expect([q.merchant, q.channel, q.currency.code, q.customer?.groups]).toEqual(["m1", "pos", "SAR", ["staff"]])
    }))
})

describe("price selection", () => {
  const unit = (extra: Partial<Order.Input> = {}) =>
    price(order([dbl()], extra)).pipe(Effect.map((p) => p.line("l1").merchandiseNet))
  it.effect("a single price applies; the generic price is the fallback", () =>
    Effect.gen(function*() {
      expect(yield* unit()).toBe(2800n)
      expect((yield* price(order([{ id: "l1", item: { id: "burger", variant: "single" }, quantity: 2 }]))).line("l1").merchandiseNet).toBe(4400n)
    }))
  it.effect("channel, currency and customer group each win over the generic price", () =>
    Effect.gen(function*() {
      expect(yield* unit({ channel: "delivery" })).toBe(3100n)
      expect(yield* unit({ currency: Currency.AED })).toBe(2700n)
      expect(yield* unit({ customer: { groups: ["staff"] } })).toBe(2600n)
      expect(yield* unit({ channel: "pos" })).toBe(2800n)
    }))
  it.effect("currency beats channel beats customer group", () =>
    Effect.gen(function*() {
      expect(yield* unit({ currency: Currency.AED, channel: "delivery" })).toBe(2700n)
      expect(yield* unit({ channel: "delivery", customer: { groups: ["staff"] } })).toBe(3100n)
    }))
  it.effect("a variant is optional when the item has exactly one", () =>
    Effect.gen(function*() {
      const p = yield* price(order([{ id: "l1", item: { id: "water" }, quantity: 3 }]))
      expect(p.line("l1").merchandiseNet).toBe(1500n)
      expect(p.line("l1").item?.variant).toBe("std")
    }))
  it.effect("the catalog's tax applies, and the line's own tax wins", () =>
    Effect.gen(function*() {
      const a = yield* price(order([{ id: "l1", item: { id: "water" }, quantity: 1 }]))
      expect(a.line("l1").tax).toEqual(Tax.exempt())
      expect(a.totals.vat).toBe(0n)
      const b = yield* price(order([{ id: "l1", item: { id: "water" }, quantity: 1, tax: Tax.vat({ bps: 500 }) }]))
      expect(b.totals.vat).toBe(25n)
    }))
  it.effect("the line name is display only; the catalog name is kept in the facts", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ name: "House burger" })]))
      expect(p.line("l1").name).toBe("House burger")
      expect(p.line("l1").item?.name).toBe("Burger (Double)")
    }))
})

describe("modifiers", () => {
  it.effect("included is per parent unit; charged quantity is (quantity - included) x parent quantity", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ quantity: 2, modifiers: [{ option: "cheese", quantity: 3 }] })]))
      const m = p.line("l1/cheese")
      expect([m.quantity, m.merchandiseNet, m.relatedTo, m.name]).toEqual([4, 800n, "l1", "Cheese"])
      expect(p.line("l1").merchandiseNet).toBe(5600n)
      expect(p.totals.taxExclusive).toBe(6400n)
    }))
  it.effect("a modifier covered by included produces no line", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ modifiers: [{ option: "cheese" }] })]))
      expect(p.lines.map((l) => l.id)).toEqual(["l1"])
    }))
  it.effect("a free modifier is recorded on its parent line and changes no money", () =>
    Effect.gen(function*() {
      const plain = yield* price(order([dbl()]))
      const p = yield* price(order([dbl({ modifiers: [{ option: "cheese" }] })]))
      expect(p.line("l1").modifiers).toEqual([{ id: "cheese", name: "Cheese", quantity: 1, free: 1, charged: 0 }])
      expect(p.totals).toEqual(plain.totals)
      expect(p.lines.length).toBe(1)
    }))
  it.effect("modifiers record charged and free quantities (totals over the parent quantity) and their line", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ quantity: 2, modifiers: [{ option: "cheese", quantity: 3 }] })]))
      // 3 per burger, 1 free: 6 selected, 2 free, 4 charged on line l1/cheese
      expect(p.line("l1").modifiers).toEqual([{ id: "cheese", name: "Cheese", quantity: 6, free: 2, charged: 4, line: "l1/cheese" }])
      const q = yield* price(order([dbl({ modifiers: [{ option: "bacon" }, { option: "cheese" }] })]))
      expect(q.line("l1").modifiers).toEqual([
        { id: "bacon", name: "Bacon", quantity: 1, free: 1, charged: 0 },
        { id: "cheese", name: "Cheese", quantity: 1, free: 0, charged: 1, line: "l1/cheese" }
      ])
      expect(p.line("l1/cheese").modifiers).toBeUndefined()
    }))
  it.effect("a modifier keeps its own tax class, otherwise inherits the parent's", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ modifiers: [{ option: "cheese", quantity: 2 }, { option: "bacon", quantity: 1 }] })]))
      expect(p.line("l1/cheese").tax).toEqual(Tax.vat({ bps: 1500 }))
      expect(p.line("l1/bacon").tax).toEqual(Tax.zero())
      expect(p.taxes.map((t) => [t.tax.category, t.net])).toEqual([["S", 3000n], ["Z", 300n]])
    }))
  it.effect("the included quantity of a list is used up in selection order", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ modifiers: [{ option: "bacon" }, { option: "cheese" }] })]))
      expect(p.lines.map((l) => l.id)).toEqual(["l1", "l1/cheese"])
    }))
  it.effect("the parent's own discounts do not cover its modifiers", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl({ modifiers: [{ option: "cheese", quantity: 2 }], discounts: [Discount.percent({ id: "d", bps: 1000 })] })]))
      expect(p.line("l1").itemDiscountNet).toBe(280n)
      expect(p.line("l1/cheese").itemDiscountNet).toBe(0n)
    }))
  it.effect("ad hoc modifiers work on a line without a catalog", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(order([
        { id: "l1", name: "Pizza", quantity: 2, unitPrice: 4000n, modifiers: [{ name: "Olives", quantity: 3, unitPrice: 150n, included: 1 }] }
      ])).pipe(Effect.provide(Base))
      expect(p.line("l1/0").quantity).toBe(4)
      expect(p.line("l1/0").merchandiseNet).toBe(600n)
    }))
  it.effect("min and max count the selected quantity per list", () =>
    Effect.gen(function*() {
      expect(codes(yield* failure(order([dbl({ modifiers: [{ option: "cheese", quantity: 6 }] })])))).toEqual(["modifier.count"])
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "sized", variant: "a" }, quantity: 1 }])))).toEqual(["modifier.count"])
      const ok = yield* price(order([{ id: "l1", item: { id: "sized", variant: "a" }, quantity: 1, modifiers: [{ option: "x" }, { option: "y" }] }]))
      expect(ok.totals.taxExclusive).toBe(210n)
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "sized", variant: "a" }, quantity: 1, modifiers: [{ option: "x", quantity: 3 }] }])))).toEqual(["modifier.count"])
    }))
})

describe("price rules", () => {
  it.effect("an open-price item takes the line's unitPrice", () =>
    Effect.gen(function*() {
      const p = yield* price(order([{ id: "l1", item: { id: "cake" }, quantity: 1, unitPrice: 9500n }]))
      expect(p.line("l1").merchandiseNet).toBe(9500n)
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "cake" }, quantity: 1 }])))).toEqual(["price.required"])
    }))
  it.effect("an ad hoc line needs a unitPrice", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(Order.price(order([{ id: "a", name: "x", quantity: 1 }])).pipe(Effect.provide(Base)))
      expect(codes(e)).toEqual(["price.required"])
    }))
  it.effect("a unitPrice on a priced catalog item is locked", () =>
    Effect.gen(function*() {
      expect(codes(yield* failure(order([dbl({ unitPrice: 100n })])))).toEqual(["price.locked"])
      expect(codes(yield* failure(order([dbl({ per: { quantity: 2 } })])))).toEqual(["price.locked"])
      expect(codes(yield* failure(order([dbl({ unit: Unit.kg })])))).toEqual(["unit.locked"])
    }))
  const Override = Pricing.layer({ priceOverrides: { channels: ["pos"], requireReason: true } })
  const overridden = (extra: Partial<Order.Input>, ov: Order.Line["priceOverride"]) =>
    Order.price(order([dbl({ priceOverride: ov! })], extra)).pipe(Catalog.with(menu), Effect.provide(Layer.mergeAll(Taxes.layer([Tax.vat({ bps: 1500 })]), Override)))
  it.effect("an override is allowed on a listed channel and audited on the line", () =>
    Effect.gen(function*() {
      const p = yield* overridden({ channel: "pos" }, { unitPrice: 2000n, reason: "damaged", by: "sam" })
      expect(p.line("l1").merchandiseNet).toBe(2000n)
      expect(p.line("l1").override).toEqual({ from: 2800n, to: 2000n, reason: "damaged", by: "sam" })
      expect(p.line("l1").item?.price).toBe(2800n)
    }))
  it.effect("an override is denied on other channels, without a channel, by default, and without a reason", () =>
    Effect.gen(function*() {
      expect(codes(yield* Effect.flip(overridden({ channel: "online" }, { unitPrice: 1n, reason: "x" })))).toEqual(["price.overrideNotAllowed"])
      expect(codes(yield* Effect.flip(overridden({}, { unitPrice: 1n, reason: "x" })))).toEqual(["price.overrideNotAllowed"])
      expect(codes(yield* Effect.flip(overridden({ channel: "pos" }, { unitPrice: 1n })))).toEqual(["price.overrideNotAllowed"])
      expect(codes(yield* failure(order([dbl({ priceOverride: { unitPrice: 1n, reason: "x" } })], { channel: "pos" })))).toEqual(["price.overrideNotAllowed"])
    }))
  it.effect("requireReason: false lets an override through without one", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(order([dbl({ priceOverride: { unitPrice: 1000n } })], { channel: "pos" })).pipe(
        Catalog.with(menu), Effect.provide(Layer.mergeAll(Taxes.none, Pricing.layer({ priceOverrides: { channels: ["pos"], requireReason: false } }))))
      expect(p.line("l1").merchandiseNet).toBe(1000n)
    }))
})

describe("issues", () => {
  it.effect("item.unknown suggests the closest id", () =>
    Effect.gen(function*() {
      const e = yield* failure(order([{ id: "l1", item: { id: "burgr" }, quantity: 1 }]))
      expect(codes(e)).toEqual(["item.unknown"])
      expect(issues(e)[0]!.message).toContain("Did you mean \"burger\"?")
    }))
  it.effect("item.unavailable, variant.unknown, modifier.unknown, price.missing", () =>
    Effect.gen(function*() {
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "gone" }, quantity: 1 }])))).toEqual(["item.unavailable"])
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "burger" }, quantity: 1 }])))).toEqual(["variant.unknown"])
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "burger", variant: "triple" }, quantity: 1 }])))).toEqual(["variant.unknown"])
      expect(codes(yield* failure(order([dbl({ modifiers: [{ option: "chese" }] })])))).toEqual(["modifier.unknown"])
      expect(codes(yield* failure(order([{ id: "l1", name: "x", quantity: 1, unitPrice: 1n, modifiers: [{ option: "cheese" }] }])))).toEqual(["modifier.unknown"])
      const aedOnly: Catalog.Item = { ...water, variants: [{ id: "std", name: "Std", prices: [{ amount: 1n, currency: Currency.AED }] }] }
      expect(codes(yield* failure(order([{ id: "l1", item: { id: "water" }, quantity: 1 }]), [aedOnly]))).toEqual(["price.missing"])
    }))
  it.effect("every issue of an order is reported at once, with the caller's line path", () =>
    Effect.gen(function*() {
      const e = yield* failure(order([{ id: "l1", item: { id: "nope" }, quantity: 1 }, dbl({ id: "l2", unitPrice: 1n })]))
      expect(issues(e).map((i) => [i.code, i.path.join(".")]))
        .toEqual([["item.unknown", "lines.0.item.id"], ["price.locked", "lines.1.unitPrice"]])
    }))
  it.effect("without a catalog, item is only an identity and the line carries its own facts", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(order([{ id: "l1", item: { id: "burger" }, name: "Burger", quantity: 1, unitPrice: 2800n }])).pipe(Effect.provide(Base))
      expect(p.line("l1").merchandiseNet).toBe(2800n)
      expect(p.policy.source.catalog).toBeUndefined()
    }))
})

describe("CatalogUnavailable", () => {
  const run = (layer: Layer.Layer<never>) => Effect.flip(Order.price(order([dbl()])).pipe(Effect.provide(Layer.mergeAll(Base, layer))))
  it.effect("a failed lookup is reason failed", () =>
    Effect.gen(function*() {
      const cause = new Error("db down")
      const e = yield* run(Catalog.make(() => Effect.fail(new CatalogUnavailable({ reason: "failed", cause }))))
      expect(e).toBeInstanceOf(CatalogUnavailable)
      expect((e as CatalogUnavailable).reason).toBe("failed")
    }))
  it.effect("a row that does not decode is reason invalid, with its id", () =>
    Effect.gen(function*() {
      const bad = { id: "burger", name: "Burger", version: "1", variants: [{ id: "double", name: "Double", price: 28 }] } as unknown as Catalog.Item
      const e = yield* run(Catalog.make(() => Effect.succeed([bad])))
      expect([(e as CatalogUnavailable).reason, (e as CatalogUnavailable).id]).toEqual(["invalid", "burger"])
    }))
  it.effect("fromPromise turns a rejection into failed and a resolve into items", () =>
    Effect.gen(function*() {
      const e = yield* run(Catalog.fromPromise(() => Promise.reject(new Error("offline"))))
      expect((e as CatalogUnavailable).reason).toBe("failed")
      const p = yield* Order.price(order([dbl()])).pipe(Effect.provide(Layer.mergeAll(Base, Catalog.fromPromise(async () => menu))))
      expect(p.line("l1").merchandiseNet).toBe(2800n)
    }))
  it.effect("layerEffect builds the source from other services", () =>
    Effect.gen(function*() {
      const L = Catalog.layerEffect(Effect.succeed({ items: () => Effect.succeed(menu) }))
      const p = yield* Order.price(order([dbl()])).pipe(Effect.provide(Layer.mergeAll(Base, L)))
      expect(p.line("l1").merchandiseNet).toBe(2800n)
    }))
})

describe("cached", () => {
  const counting = (calls: Ref.Ref<Array<ReadonlyArray<string>>>) =>
    Catalog.make((q) => Ref.update(calls, (c) => [...c, q.ids]).pipe(Effect.as(menu.filter((i) => q.ids.includes(i.id)))))
  it.effect("hits skip the source until the entry expires", () =>
    Effect.gen(function*() {
      const calls = yield* Ref.make<Array<ReadonlyArray<string>>>([])
      const L = Layer.mergeAll(Base, counting(calls).pipe(Catalog.cached({ timeToLive: "1 minute" })))
      yield* Effect.gen(function*() {
        yield* Order.price(order([dbl()], { merchant: "m1" }))
        yield* Order.price(order([dbl()], { merchant: "m1" }))
        expect((yield* Ref.get(calls)).length).toBe(1)
        yield* Order.price(order([dbl()], { merchant: "m2" }))
        expect((yield* Ref.get(calls)).length).toBe(2)
        yield* TestClock.adjust("2 minutes")
        yield* Order.price(order([dbl()], { merchant: "m1" }))
        expect((yield* Ref.get(calls)).length).toBe(3)
      }).pipe(Effect.provide(L))
    }))
  it.effect("a lookup asks the source only for the missing ids; invalidate drops one merchant", () =>
    Effect.gen(function*() {
      const calls = yield* Ref.make<Array<ReadonlyArray<string>>>([])
      const L = Layer.mergeAll(Base, counting(calls).pipe(Catalog.cached({ timeToLive: "1 hour" })))
      yield* Effect.gen(function*() {
        yield* Order.price(order([dbl()], { merchant: "m1" }))
        yield* Order.price(order([dbl(), { id: "l2", item: { id: "water" }, quantity: 1 }], { merchant: "m1" }))
        yield* Order.price(order([dbl()], { merchant: "m2" }))
        expect(yield* Ref.get(calls)).toEqual([["burger"], ["water"], ["burger"]])
        yield* Catalog.invalidate("m1")
        yield* Order.price(order([dbl()], { merchant: "m1" }))
        yield* Order.price(order([dbl()], { merchant: "m2" }))
        expect((yield* Ref.get(calls)).length).toBe(4)
      }).pipe(Effect.provide(L))
    }))
  it.effect("invalidate without a cache does nothing", () => Catalog.invalidate("m1"))
})

describe("per-merchant tax loaders", () => {
  it.effect("Taxes.make loads per order with the merchant and the pricing instant", () =>
    Effect.gen(function*() {
      const seen = yield* Ref.make<Array<string | undefined>>([])
      const L = Taxes.make((q) => Ref.update(seen, (s) => [...s, q.merchant]).pipe(Effect.as([Tax.vat({ bps: q.merchant === "uae" ? 500 : 1500 })])))
      const a = yield* Order.price(order([{ id: "l", name: "x", quantity: 1, unitPrice: 10000n }], { merchant: "uae" })).pipe(Effect.provide(L))
      const b = yield* Order.price(order([{ id: "l", name: "x", quantity: 1, unitPrice: 10000n }], { merchant: "ksa" })).pipe(Effect.provide(L))
      expect([a.totals.vat, b.totals.vat]).toEqual([500n, 1500n])
      expect(yield* Ref.get(seen)).toEqual(["uae", "ksa"])
    }))
  it.effect("Taxes.cached keeps one load per merchant and channel until it expires", () =>
    Effect.gen(function*() {
      const n = yield* Ref.make(0)
      const L = Taxes.make(() => Ref.update(n, (x) => x + 1).pipe(Effect.as([Tax.vat({ bps: 1500 })]))).pipe(Taxes.cached({ timeToLive: "5 minutes" }))
      const go = (extra: Partial<Order.Input>) => Order.price(order([{ id: "l", name: "x", quantity: 1, unitPrice: 100n }], extra))
      yield* Effect.gen(function*() {
        yield* go({ merchant: "a" }); yield* go({ merchant: "a" })
        expect(yield* Ref.get(n)).toBe(1)
        yield* go({ merchant: "a", channel: "pos" }); yield* go({ merchant: "b" })
        expect(yield* Ref.get(n)).toBe(3)
        yield* TestClock.adjust("6 minutes")
        yield* go({ merchant: "a" })
        expect(yield* Ref.get(n)).toBe(4)
      }).pipe(Effect.provide(L))
    }))
  it.effect("static Taxes.layer layered over a loader wins, a loader layered over it wins in turn; unconfigured still fails", () =>
    Effect.gen(function*() {
      const loader = Taxes.make(() => Effect.succeed([Tax.vat({ bps: 500 })]))
      const stat = Taxes.layer([Tax.vat({ bps: 1500 })])
      const o = order([{ id: "l", name: "x", quantity: 1, unitPrice: 10000n }])
      const over = (l: Layer.Layer<never>) => Order.price(o).pipe(Effect.provide(l))
      expect((yield* over(Layer.provideMerge(stat, loader))).totals.vat).toBe(1500n)
      expect((yield* over(Layer.provideMerge(loader, stat))).totals.vat).toBe(500n)
      expect((yield* Effect.flip(Order.price(o)))._tag).toBe("TaxesNotConfigured")
    }))
})

describe("results", () => {
  it.effect("a catalog-priced order equals the same order priced ad hoc", () =>
    Effect.gen(function*() {
      const viaCatalog = yield* price(order([
        dbl({ quantity: 2, modifiers: [{ option: "cheese", quantity: 3 }, { option: "bacon" }] }),
        { id: "l2", item: { id: "water" }, quantity: 3 }
      ], { channel: "delivery" }))
      const adHoc = yield* Order.price(order([
        { id: "l1", name: "Burger (Double)", quantity: 2, unitPrice: 3100n },
        { id: "l2", name: "Water", quantity: 3, unitPrice: 500n, tax: Tax.exempt() },
        { id: "l1/cheese", name: "Cheese", quantity: 4, unitPrice: 200n },
        { id: "l1/bacon", name: "Bacon", quantity: 2, unitPrice: 300n, tax: Tax.zero() }
      ])).pipe(Effect.provide(Base))
      const strip = (p: Order.Priced) => p.lines.map(({ item: _i, relatedTo: _r, modifiers: _m, ...l }) => l)
      expect(strip(viaCatalog)).toEqual(strip(adHoc))
      expect(viaCatalog.totals).toEqual(adHoc.totals)
      expect(viaCatalog.taxes).toEqual(adHoc.taxes)
      expect(viaCatalog.totals.taxExclusive).toBe(9100n)
    }))
  it.effect("lines keep the catalog facts and the policy keeps the versions; both are in the hash and round-trip JSON", () =>
    Effect.gen(function*() {
      const p = yield* price(order([dbl(), { id: "l2", item: { id: "water" }, quantity: 1 }]))
      expect(p.line("l1").item).toEqual({
        id: "burger", variant: "double", name: "Burger (Double)", price: 2800n, unit: Unit.piece,
        categories: ["mains"], version: "41"
      })
      expect(p.line("l2").item?.tax).toEqual(Tax.exempt())
      expect(p.policy.source.catalog).toEqual({ provided: true, versions: { burger: "41", water: "7" } })
      const other = yield* price(order([dbl(), { id: "l2", item: { id: "water" }, quantity: 1 }]), menu.map((i) => (i.id === "burger" ? { ...i, version: "42" } : i)))
      expect(other.hash).not.toBe(p.hash)
      const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p)))
      expect(wire.lines[0].item.price).toBe("2800")
      const back = Schema.decodeUnknownSync(Order.Priced)(wire)
      expect(back.line("l1").item?.price).toBe(2800n)
      expect(back.policy.source.catalog?.versions.burger).toBe("41")
      expect(back.hash).toBe(p.hash)
    }))
  it.effect("an override and a modifier relation survive the JSON round trip", () =>
    Effect.gen(function*() {
      const p = yield* Order.price(order([dbl({ modifiers: [{ option: "cheese", quantity: 2 }], priceOverride: { unitPrice: 2000n, reason: "r" } })], { channel: "pos" })).pipe(
        Catalog.with(menu), Effect.provide(Layer.mergeAll(Taxes.none, Pricing.layer({ priceOverrides: { channels: ["pos"], requireReason: true } }))))
      const back = Schema.decodeUnknownSync(Order.Priced)(JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p))))
      expect(back.line("l1").override).toEqual({ from: 2800n, to: 2000n, reason: "r" })
      expect(back.line("l1/cheese").relatedTo).toBe("l1")
      expect(back.hash).toBe(p.hash)
    }))
  it.effect("a Catalog.Menu file decodes from JSON and serves a layer", () =>
    Effect.gen(function*() {
      const json = JSON.parse(JSON.stringify(Schema.encodeSync(Catalog.Menu)({ version: "9", items: [water] })))
      expect(json.items[0].variants[0].price).toBe("500")
      const decoded = Schema.decodeUnknownSync(Catalog.Menu)(json)
      const p = yield* Order.price(order([{ id: "l1", item: { id: "water" }, quantity: 2 }])).pipe(Effect.provide(Layer.mergeAll(Base, Catalog.layer(decoded))))
      expect(p.line("l1").merchandiseNet).toBe(1000n)
    }))
})
