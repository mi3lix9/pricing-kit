# Getting started

## 📦 Install

```sh
npm install pricing-kit effect
```

Pure JavaScript: no native modules, no `fetch`, no Web Crypto, no file system. It runs wherever ES2022 and `bigint` run (Node, Bun, Cloudflare Workers, Hermes, browsers). `effect` (v4) is a peer dependency: install it next to pricing-kit. See [Runtimes](14-runtimes.md).

> 🤖 Using a coding agent? The README has a [copy-paste prompt](../README.md#-or-let-your-coding-agent-do-it) that installs pricing-kit, loads its skills and integrates your app.

## 🧪 Your first order with Effect

```ts
import { Effect } from "effect"
import { Currency, Discount, Money, Order, Preset, Unit } from "pricing-kit"

const lunch = Discount.percent({ id: "lunch", bps: 1000 }) // 10%

const program = Effect.gen(function* () {
  const priced = yield* Order.price({
    currency: Currency.SAR,
    lines: [
      { id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n, discounts: [lunch] },
      { id: "l2", name: "Rice", quantity: 1250, unit: Unit.kg, unitPrice: 1200n } // 1.250 kg
    ]
  })
  return {
    payable: priced.totals.payable, // 6540n
    vat: priced.totals.vat, // 853n
    shown: Money.toDecimal(priced.totals.payable, priced.currency) // "65.40"
  }
})

Effect.runPromise(program.pipe(Effect.provide(Preset.Ksa))).then(console.log)
```

What to notice:

| | |
|---|---|
| `2800n` | Money is a `bigint` of minor units: 28.00 SAR. Never a `number` |
| `quantity: 1250` with `Unit.kg` | Quantities are integer steps of the unit: `Unit.kg` has precision 3, so 1250 is 1.250 kg |
| `bps: 1000` | Rates are basis points: 10% |
| `Preset.Ksa` | The policy: prices include 15% VAT, half-up rounding, `Asia/Riyadh` hours |
| `id` | Every line needs a stable id. Ties in allocation go to the lowest id, never to array position |

Pricing needs a tax set. Forget the preset and the program fails with `TaxesNotConfigured`, so nothing is priced without a decision about VAT. Opt out on purpose with `Preset.Generic` or `Taxes.none`.

## 🤝 Your first order with Promises

```ts
import { Currency, Preset } from "pricing-kit"
import { PricingClient } from "pricing-kit/promise"

await using pricing = PricingClient.make({ layer: Preset.Ksa })

const priced = await pricing.price({
  currency: Currency.SAR,
  lines: [{ id: "l1", name: "Burger", quantity: 1, unitPrice: 2800n }]
})

priced.totals.payable // 2800n
```

`await using` releases the client. Without it call `await pricing.dispose()`. See [Promise API](09-promise-api.md).

## 🧾 What comes back

`Order.price` returns a `Priced`. Every amount is a `bigint` of minor units.

| Field | What |
|---|---|
| `totals` | `lineNetTotal`, `documentDiscountNet`, `documentChargeNet`, `taxExclusive`, `vat`, `taxInclusive`, `prepaid`, `payableRounding`, `cashRounding`, `tip`, `payable` |
| `lines` | Per line: `merchandiseNet`, `itemDiscountNet`, `orderDiscountNet`, `itemChargeNet`, `invoiceNet`, `effectiveNet`, `lineVat`, `attributedVat`, `attributedGross` |
| `taxes` | One bucket per (category, rate): `{ tax, net, vat }` |
| `documentDiscounts`, `documentCharges` | Order-level allowances and fees, per tax class |
| `adjustments` | Every discount and charge that applied, signed |
| `explain`, `available` | Rules that did not apply and why; manual rules on offer |
| `quote` | Present when you sent `quotedPayable` |
| `fx` | Rates used and report-currency totals, when another currency was involved |
| `policy` | The options and sources the result was priced under |
| `hash` | Content fingerprint: same input and policy, same hash |

Helpers: `priced.line(id)`, `priced.discount(id)`, `priced.charge(id)`.

## 💾 Keep the result

Store the whole `Priced` (JSON-safe: `bigint`s travel as integer strings with `Schema.encodeSync(Order.Priced)`) with the order. Refunds and splits read it, never the current catalog, taxes or clock. See [Refunds and splits](08-refunds-and-splits.md).

Next: [Concepts](02-concepts.md)
