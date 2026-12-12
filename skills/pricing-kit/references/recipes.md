# pricing-kit recipes

Snippets run inside `Effect.gen(function* () { ... })` unless noted, provided with a policy such as `Preset.Ksa`. Types in `api.md`. Every number here is asserted in `test/docs/docs.test.ts`.

## Inclusive price, VAT backed out

```ts
const priced = yield* Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n }] })
// Preset.Ksa: taxExclusive 8696n, vat 1304n, taxInclusive 10000n
```

## Inclusive price, backed out per bucket

```ts
Order.price(input).pipe(Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" })))
// 45.00 + 6.00 + 7.00: taxExclusive 5043n, vat 756n, taxInclusive 5799n (gross 5800n; `quote` shows the 1n gap)
// default "line": the sum of per-line nets gives vat 757n
```

Use it when the invoice must match the menu total as closely as ZATCA rounding allows; the gap is never hidden. Default stays `"line"`.

## Exclusive prices

```ts
Order.price(input).pipe(Effect.provide(Preset.ksa({ pricesIncludeTax: false })))
// 10000n at 15% → payable 11500n
```

## Item discount, order discount, item charge, order charge

```ts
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
// exclusive prices: taxExclusive 24700n, vat 2988n, payable 27688n
// buckets: S net 19917n vat 2988n; Z net 4783n vat 0n
```

## Weighed goods, price per 100 g

```ts
{ id: "s", quantity: 250, unit: Unit.g, unitPrice: 4500n, per: { quantity: 100, unit: Unit.g } } // 112.50
```

## Modifier

```ts
{ id: "l1", quantity: 2, unitPrice: 2800n, modifiers: [{ id: "cheese", name: "Extra cheese", quantity: 1, unitPrice: 200n }] }
// lines: "l1" and "l1/cheese"
```

## Quote protection

```ts
const priced = yield* Order.price({ ...input, quotedPayable: 11500n })
if (!priced.quote?.canCapture) {
  // re-quote: priced.quote.difference is payable − quotedPayable. Never patch payableRounding.
}
```

## Cash rounding and tip

```ts
{ payment: { method: "cash" }, cashRounding: { increment: 5n, mode: "nearest", only: ["cash"] }, tip: { bps: 1000, of: "beforeTax" } }
// 12.37 → cashRounding −0.02, tip 1.08 → payable 13.43
```

## Prepaid and approved rounding

```ts
{ prepaid: 3000n, payableRounding: { amount: -5n, approved: true } } // payable 6995n on a 10000n total
```

## Happy hour (rule)

```ts
const happy = Discount.percent({
  id: "happy", bps: 2000, on: Match.categories(["drinks"]),
  hours: [{ days: ["MO", "TU", "WE", "TH", "FR"], from: "16:00", until: "19:00" }]
})
Order.price(input).pipe(Rules.with([happy]), Effect.provide(PricingTest.layer({ now: "2027-03-01T13:00:00Z" })))
// Monday 16:00 in Riyadh (UTC+3): applies. At 10:00Z it is explained: outsideHours
```

Lines need `item: { id, categories }` (or `tags`) to be matched.

## Code, and staff discount

```ts
const welcome = Discount.amount({ id: "welcome", amount: 1000n, basis: "inclusive", per: "order", trigger: { code: "WELCOME" } })
const staff = Discount.percent({ id: "staff", bps: 5000, trigger: "manual" })
Order.price({ ...input, codes: ["welcome"], apply: ["staff"] }).pipe(Rules.with([welcome, staff]))
// priced.available lists manual rules on offer; priced.explain says why a rule did not apply
```

## Catalog item with delivery price and a free modifier

```ts
Order.price({
  currency: Currency.SAR, channel: "delivery",
  lines: [{ id: "l1", quantity: 2, item: { id: "burger", variant: "double" }, modifiers: [{ option: "cheese", quantity: 2 }] }]
}).pipe(Catalog.with([burger]), Effect.provide(Preset.Ksa))
// double burger 31.00 on delivery; 1 cheese per burger included → "l1/cheese" × 2
```

## Foreign price and a report currency

```ts
const rates = Fx.fixed({ base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } })
Order.price({
  currency: Currency.SAR, reportCurrencies: [Currency.USD],
  lines: [{ id: "l1", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) }, { id: "l2", quantity: 1, unitPrice: 2500n }]
}).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, rates)))
// payable 6250n; priced.fx.reports[0]: taxExclusive 1449n, vat 217n, taxInclusive 1666n (USD)
```

## VAT plus a municipality or tourism tax

```ts
const muni = Levy.additive({ id: "muni", bps: 500 })           // added on the net
yield* Order.price({ currency: Currency.SAR, lines: [{ id: "a", quantity: 1, unitPrice: 10000n, levies: [muni] }] })
// vat 1500n (VAT only), levy 500n, taxInclusive 12000n; priced.levies has the bucket
Taxes.layer([Tax.vat({ bps: 1500 })], [Levy.additive({ id: "tourism", bps: 200, on: Match.tags(["lodging"]) })]) // only lodging lines
// Levy.inclusive: the price already holds it; backed out together with an inclusive VAT
```

No compounding: VAT and levies each take the net. `Fatoora.*` refuses an order with levies (`NotExpressible`).

## Partial refunds, cumulative

```ts
const first = yield* Order.refund(priced, { lines: [{ id: "a", quantity: 1 }] })
const second = yield* Order.refund(priced, { lines: [{ id: "a", quantity: 1 }], previous: [first] })
// fees are goods-only unless fees: "refund"; the last refund of a line takes the last halala
```

Store every `Refund`; pass them all as `previous`. Over-asking fails `RefundExceeded`.

## Split a bill

```ts
yield* Order.split(priced, { ways: 3 }) // 2017n, 2017n, 2016n of 6050n
yield* Order.split(priced, { byLines: [["a"], ["b"]] })
```

## Decimal strings at the edge

```ts
yield* Money.parse("28.50", Currency.SAR) // 2850n
Money.toDecimal(2850n, Currency.SAR) // "28.50"
Quantity.toDecimal(1250, Unit.kg) // "1.250"
```

## Test

```ts
it.effect("prices", () => Order.price(input).pipe(Effect.provide(PricingTest.layer()), Effect.map((p) => expect(p.totals.payable).toBe(11500n))))
```
