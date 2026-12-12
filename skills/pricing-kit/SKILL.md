---
name: pricing-kit
description: >-
  Use the `pricing-kit` npm package (unofficial TypeScript library for exact order pricing on Effect v4
  or plain Promises) to price a checkout: lines with quantity, units and price base (per), modifiers,
  item and order discounts, item and order charges (service, delivery), inclusive and exclusive VAT
  with S/Z/E/O categories, prepaid, payable rounding, quote protection, cash rounding and tips; rules
  (happy hour, codes, manual apply, block, combining, explain); catalog items and price selection;
  multi-currency with FX and report currencies; refunds and bill splits from the frozen result. Money
  is bigint minor units, rates are basis points, quantities are unit steps. Use whenever code imports
  `pricing-kit`, or the task mentions order pricing, checkout totals, POS totals, discounts and VAT
  to the halala, Order.price, PricingClient, Preset.Ksa, bigint money, basis points, Order.refund or
  Order.split.
---

# pricing-kit

Unofficial TypeScript library for exact order pricing. Every function takes plain data. Source of truth is the package types: read `node_modules/pricing-kit/src/` when unsure.

Related skills: `pricing-kit-integration` (database catalog and rules, loaders, caching, POS offline), `pricing-kit-troubleshooting` (error tags, issue codes, "off by one halala").

## Entry points

| Import | What |
|---|---|
| `pricing-kit` | Effect API: `Order`, `Discount`, `Charge`, `Tax`, `Taxes`, `Rules`, `Match`, `Catalog`, `Currency`, `Currencies`, `Money`, `Fx`, `FxRates`, `Unit`, `Quantity`, `Preset`, `Pricing`, error classes |
| `pricing-kit/promise` | `PricingClient.make({ layer })`: `price`, `check`, `refund`, `split` with Promises; failures reject with the tagged error |
| `pricing-kit/testing` | `PricingTest.layer({ now?, options?, taxes?, rules?, catalog?, fx? })`: a ready KSA test policy |
| `pricing-kit/advanced` | `Engine.compute` (pure, sync), `resolveCatalog` + `CatalogFacts` (catalog step without Effect), `Rational`, `Allocate` |
| `pricing-kit/fatoora` | `Fatoora.simplified`, `.standard`, `.creditNote`: priced order or refund to fatoora-kit invoice input |

## Hard rules

1. **Money is `bigint` minor units** (`2800n` = 28.00 SAR). Rates are integer basis points (`1500` = 15%). Quantities are integer steps of the unit's precision (`1250` of `Unit.kg` = 1.250 kg). Never `number` for money, never `0.1 + 0.2` anywhere near it.
2. **Never round by hand.** Every rounding has a named `RoundingMode` in the policy (`price`, `tax`, `discount`).
3. **Input = facts, context = policy.** Lines send ids, quantities, codes. Taxes, rules, catalog, FX and options come from layers.
4. **No tax set, no price.** Pricing without `Preset.Ksa`, `Taxes.layer`, `Taxes.make` or `Taxes.none` fails `TaxesNotConfigured`.
5. Every line has a stable unique `id`. Ties go to the lowest id, never array order.
6. Keep the whole `Priced` with the order (it has a `hash`). Refund and split from it, never from today's catalog or taxes.

## Golden path (Effect)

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
  return Money.toDecimal(priced.totals.payable, priced.currency) // "65.40"
})

Effect.runPromise(program.pipe(Effect.provide(Preset.Ksa)))
```

## Golden path (Promise)

```ts
import { Currency, Preset } from "pricing-kit"
import { PricingClient } from "pricing-kit/promise"

await using pricing = PricingClient.make({ layer: Preset.Ksa })
const priced = await pricing.price({ currency: Currency.SAR, lines: [{ id: "l1", quantity: 1, unitPrice: 2800n }] })
const refund = await pricing.refund(priced, { lines: [{ id: "l1", quantity: 1 }] })
const split = await pricing.split(priced, { ways: 2 })
```

## The waterfall

merchandise (quantity × price, rounded once; inclusive prices backed out to net here) → item discounts (sequential) → order discounts (document allowances, allocated by largest remainder) → item charges → order charges → VAT per (category, rate) bucket → payable = `taxInclusive − prepaid + payableRounding + cashRounding + tip`.

Per line: `invoiceNet = merchandiseNet − itemDiscountNet + itemChargeNet`; `effectiveNet = invoiceNet − orderDiscountNet`. VAT is rounded once per bucket; `lineVat` is each line alone, `attributedVat` is the bucket's VAT shared by largest remainder (sums to `totals.vat`).

## Decisions

| Need | Use |
|---|---|
| KSA 15%, prices include VAT | `Preset.Ksa` |
| Exclusive prices, own tax set | `Preset.ksa({ pricesIncludeTax: false })` or `Taxes.layer([Tax.vat({ bps })])` with `Pricing.layer(...)` |
| Invoice must match the menu total (back out inclusive prices per bucket, not per line) | `Preset.ksa({ inclusiveBackOut: "bucket" })`: default is `"line"`; any gap still shows in `quote` |
| No taxes on purpose | `Preset.Generic` or `Taxes.none` |
| Change one option | `Preset.ksa({ rounding: { tax: "half-even" } })`. Not `Layer.mergeAll(Preset.Ksa, Pricing.layer(...))` (that resets the preset) |
| 10% off a line / the order | `Discount.percent` in `line.discounts` / `input.discounts` |
| Fixed discount | `Discount.amount({ id, amount, basis: "exclusive" \| "inclusive", per })`: `basis` is required; write `per: "order"` on order-level |
| Service fee | `Charge.percent({ id, bps, tax: Tax.vat({ bps: 1500 }) })` on `input.charges`; order charges need `tax` or `"proportional"` |
| Zero-rated, exempt, outside scope | `Tax.zero(code)`, `Tax.exempt(code)`, `Tax.outOfScope(code)`; they never merge |
| Price per 100 g | `per: { quantity: 100, unit: Unit.g }` |
| Happy hour, code, staff discount | A rule: `hours`, `trigger: { code }`, `trigger: "manual"` + `apply` ([references/recipes.md](references/recipes.md)) |
| Menu items | `Catalog.layer(items)`; lines send `item: { id, variant }` |
| Foreign price, report currency | `unitPrice: Money.make(1000n, Currency.USD)` or `{ SAR: 2800n }`, `reportCurrencies`, with `Fx.fixed(...)` |
| Protect the shown total | `quotedPayable`; capture only if `priced.quote.canCapture` |
| Credit note data | `Order.refund(priced, { lines \| amount, previous, fees })` |
| Split the bill | `Order.split(priced, { ways \| byLines \| amounts })` |
| Test | `PricingTest.layer({ now? })` |
| No Effect runtime | `PricingClient` (Promise) or `Engine.compute` (sync) |

## Reading a result

`priced.totals` (all `bigint`), `priced.lines`, `priced.taxes` (VAT buckets), `priced.levies` (non-VAT buckets, only when used), `priced.documentDiscounts`, `priced.documentCharges`, `priced.adjustments`, `priced.explain` (rules that did not apply, and why), `priced.available` (manual rules on offer), `priced.quote`, `priced.fx`, `priced.policy`, `priced.hash`. Helpers: `priced.line(id)`, `priced.discount(id)` and `priced.charge(id)` (these **throw** if the rule did not apply: check `explain`).

JSON: `Schema.encodeSync(Order.Priced)(priced)` writes integer strings for money; `Schema.decodeUnknownSync(Order.Priced)` reads it back.

## Errors

Eight tags: `InvalidInput` (all issues at once, each `{ code, path, message, fix }`), `TaxesNotConfigured`, `UnitMismatch`, `CatalogUnavailable` (never a zero price), `SourceUnavailable` (a loader is down: retry), `RuleConflict`, `FxRateMissing`, `RefundExceeded`. Effect: `Effect.catchTag`. Promise: `instanceof` or `isPricingError`. Codes and fixes: `pricing-kit-troubleshooting`.

## Do not

- Do not send a price for a catalog item (`price.locked`): sell by id, or use `priceOverride` on an allowed channel.
- Do not "fix" a total by editing `payableRounding`: it needs `approved: true` and is for approved policy only.
- Do not sum `lineVat` for the document VAT: use `totals.vat`.
- Do not reprice a refund: pass the stored `Priced`.
- Do not use `Preset.Ksa` for another country's rates: build the tax set.

More: [references/api.md](references/api.md) (cheat sheet), [references/recipes.md](references/recipes.md) (worked snippets).
