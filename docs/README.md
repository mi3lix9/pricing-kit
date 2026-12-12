# pricing-kit documentation

Exact order pricing for TypeScript: lines, modifiers, units, discounts, charges, inclusive and exclusive VAT, rules, catalogs, multi-currency, refunds and splits. One API with [Effect](https://effect.website), the same API with plain Promises.

> **Unofficial: not affiliated with ZATCA or any tax authority.**

```ts
import { Effect } from "effect"
import { Currency, Discount, Order, Preset, Unit } from "pricing-kit"

const lunch = Discount.percent({ id: "lunch", bps: 1000 })

const program = Effect.gen(function* () {
  const priced = yield* Order.price({
    currency: Currency.SAR,
    lines: [
      { id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n, discounts: [lunch] },
      { id: "l2", name: "Rice", quantity: 1250, unit: Unit.kg, unitPrice: 1200n }
    ]
  })
  return priced.totals.payable // 6540n
})

program.pipe(Effect.provide(Preset.Ksa))
```

## 🚀 Start here

| Page | What you get |
|---|---|
| [Getting started](01-getting-started.md) | Install, then price an order with Effect and with Promises |
| [Concepts](02-concepts.md) | Integer money, exact rationals, named rounding, facts vs policy, the waterfall |

## 📘 Guides

| Page | What you get |
|---|---|
| [Orders](03-orders.md) | The input model: lines, units, per, modifiers, discounts, charges, prepaid, quotes, cash rounding, tip |
| [Taxes](04-taxes.md) | The `Taxes` service, categories, inclusive prices, rounding per category, line vs attributed VAT |
| [Rules](05-rules.md) | `Match`, triggers, schedules, conditions, apply and block, combining, `explain` |
| [Catalog](06-catalog.md) | The `Catalog` service, price selection, modifiers, overrides, loaders, cache, offline |
| [Currencies](07-currencies.md) | `Currency`, `Money`, FX, report currencies |
| [Refunds and splits](08-refunds-and-splits.md) | `Order.refund` and `Order.split` from the frozen result |
| [Promise API](09-promise-api.md) | Using pricing-kit without Effect; abort signals |
| [Testing](10-testing.md) | `PricingTest`, frozen clocks, golden tests of your own |
| [Runtimes](14-runtimes.md) | Node, Bun, Workers, React Native, browsers |
| [fatoora-kit integration](15-fatoora.md) | From a priced order to a ZATCA invoice |
| [Costing](16-costing.md) | Recipe cost and studio shelf prices in exact rationals |

## 📚 Reference

| Page | What you get |
|---|---|
| [Errors](11-errors.md) | Every error tag and issue code: when it happens, what to do |
| [Advanced](12-advanced.md) | `Engine.compute`, `Rational`, `Allocate` from `pricing-kit/advanced` |
| [Accuracy](13-accuracy.md) | The golden cases, the invariants, the property tests, the rounding points |

## 📦 Entry points

| Import | What |
|---|---|
| `pricing-kit` | `Order`, `Discount`, `Charge`, `Tax`, `Taxes`, `Rules`, `Match`, `Catalog`, `Currency`, `Currencies`, `Money`, `Fx`, `FxRates`, `Unit`, `Quantity`, `Preset`, `Pricing` and all errors |
| `pricing-kit/promise` | `PricingClient` |
| `pricing-kit/testing` | `PricingTest` |
| `pricing-kit/advanced` | `Engine`, `resolveCatalog`, `CatalogFacts`, `Rational`, `Allocate` |
| `pricing-kit/fatoora` | `Fatoora.simplified`, `Fatoora.standard`, `Fatoora.creditNote`, `Fatoora.totals` |

Next: [Getting started](01-getting-started.md)
