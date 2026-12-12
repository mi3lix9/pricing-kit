# Currencies

```ts
import { Effect, Layer } from "effect"
import { Currency, Fx, Money, Order, Preset } from "pricing-kit"

const rates = Fx.fixed({ base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } }) // 1.00 USD = 3.75 SAR

Order.price({
  currency: Currency.SAR,
  reportCurrencies: [Currency.USD],
  lines: [
    { id: "l1", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) }, // 10.00 USD
    { id: "l2", quantity: 1, unitPrice: 2500n } // 25.00 SAR
  ]
}).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, rates)))
```

The payable is 62.50 SAR: 10.00 USD is 37.50 SAR, plus 25.00.

## 🪙 `Currency`

`Currency.SAR` is `{ code, exponent, numeric }`. The ISO 4217 table is built in (`Currency.USD`, `Currency.KWD`, `Currency.JPY`, ...). The exponent is the number of decimals of the minor unit: 2 for SAR, 3 for KWD, 0 for JPY.

| Function | What |
|---|---|
| `Currency.make({ code, exponent, numeric? })` | A custom currency: loyalty points, crypto, a test currency |
| `Currency.fromCode(code, extra?)` | Resolve a runtime code; fails `InvalidInput` (`currency.unknown`) |
| `Currencies.layer([custom])` | Register custom currencies so JSON codes (`"PTS"`) decode |

`Order.Input.currency` takes a `Currency` or its code (`"SAR"`), so a JSON order works as is. An unknown code fails `currency.unknown`.

## 💵 `Money`

Money is a `bigint` of minor units. `Money.make(1000n, Currency.USD)` is a value in a specific currency, for leaves that are not in the order currency (JSON: `{ amount: "1000", currency }`).

| Function | Example |
|---|---|
| `Money.parse(text, currency)` | `"28.50"` → `2850n`. `Effect<bigint, InvalidInput>`: `amount.invalid` for NaN, exponent notation, grouping or blanks; `amount.imprecise` for more decimals than the currency has |
| `Money.toDecimal(amount, currency)` | `2850n` in SAR → `"28.50"`; `8978n` in KWD → `"8.978"` |
| `Money.format(amount, currency, locale?)` | The exact decimal, or `Intl.NumberFormat` over that exact decimal for a locale |
| `Money.minorPerMajor(currency)` | `100n` for SAR |

These are the only bridges to decimal strings (a database `numeric` column, display). The engine never sees one.

## 💱 FX

A line price may be in another currency. It is converted to the order currency with an **exact integer ratio**, unrounded until the line amount. The default `FxRates` service has no rates, so converting without one fails `FxRateMissing` instead of guessing.

| Builder | What |
|---|---|
| `Fx.fixed({ base, rates, fee?, rounding?, source? })` | A table of integer ratios against a base currency. `rates: { USD: { from: 100, to: 375 } }` means 100 USD minor units = 375 `base` minor units. The inverse pair works too |
| `Fx.layer(source)` | Any source: `{ rate: (from, to) => Effect<Rate \| undefined> }` |

| `Rate` field | |
|---|---|
| `from`, `to` | Positive integers: `from` minor units of the source are worth `to` of the target |
| `feeBps` | Margin added when converting a price: `rate × (1 + fee)`. `Fx.fixed({ fee })` sets it |
| `source` | Where it came from; recorded on `priced.fx` |
| `rounding` | How the converted line amount is rounded. Default `rounding.price`. `Fx.fixed({ rounding: { USD: "half-even" } })` picks it by source currency |

A source is asked **once per pair per order**. `priced.fx.rates` records each rate used and the lines that used it, so a refund reuses it.

```ts
import { Effect } from "effect"
import { Currency, Fx } from "pricing-kit"

declare const ratesApi: { get(from: string, to: string): Promise<{ from: number; to: number } | undefined> }

// a source of your own: a database or a rates API
export const RatesLive = Fx.layer({
  rate: (from, to) => Effect.promise(() => ratesApi.get(from.code, to.code)).pipe(Effect.map((r) => (r ? { ...r, source: "rates-api" } : undefined)))
})
```

A non-positive or non-integer ratio fails `fx.rateInvalid`.

### Fixed prices per currency

A line may list prices per currency. The order currency's own price wins; otherwise the first one with a rate is converted:

```ts
import type { Order } from "pricing-kit"

export const line = { id: "l1", quantity: 1, unitPrice: { SAR: 2800n, AED: 2700n } } satisfies Order.Line
```

A catalog variant can do the same with `prices: [{ amount, currency }]` ([Catalog](06-catalog.md#-price-selection)).

## 📑 Report currencies

`reportCurrencies` gives the order's totals in another currency too (ZATCA BT-111: the VAT in SAR on an invoice in another currency). Each report is converted **per VAT bucket, then summed**, at the rate for the pair:

```ts
import type { Order } from "pricing-kit"

declare const priced: Order.Priced

priced.fx?.reports?.[0]
// { currency: USD, ratio: { from: 375, to: 100 }, source: "fixed",
//   taxExclusive: 1449n, vat: 217n, taxInclusive: 1666n, taxes: [{ tax, net, vat }] }
```

The report is rounded independently: it is not the order total times a rate. A missing rate for a report currency fails `FxRateMissing` with the path `["reportCurrencies", i]`.

## 🔢 Other exponents

Everything is in minor units of the order currency, so a three-decimal currency needs no special case: `3 × 2.850 KWD` at 5% VAT is `8550n` net, `428n` VAT (0.4275 rounded half up), `8978n` payable. A custom currency works the same:

```ts
import { Currency } from "pricing-kit"

export const PTS = Currency.make({ code: "PTS", exponent: 0 }) // loyalty points
```

Next: [Refunds and splits](08-refunds-and-splits.md)
