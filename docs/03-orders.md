# Orders

```ts
import { Effect } from "effect"
import { Charge, Currency, Discount, Order, Preset, Tax, Unit } from "pricing-kit"

export const input = {
  currency: Currency.SAR,
  lines: [
    { id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n, discounts: [Discount.percent({ id: "loyal", bps: 500 })] },
    { id: "l2", name: "Saffron", quantity: 250, unit: Unit.g, unitPrice: 4500n, per: { quantity: 100, unit: Unit.g } }
  ],
  charges: [Charge.percent({ id: "service", bps: 1000, tax: Tax.vat({ bps: 1500 }) })],
  prepaid: 2000n,
  payment: { method: "card" }
} satisfies Order.Input

export const priced = Order.price(input).pipe(Effect.provide(Preset.Ksa))
```

With `Preset.Ksa` the tax-inclusive total is 153.02 and the payable, after the 20.00 prepaid, is 133.02.

## 📋 `Order.Input`

| Field | Type | Notes |
|---|---|---|
| `currency` | `Currency` or `"SAR"` | Required. The currency of the totals |
| `lines` | `Line[]` | Required, unless `mode: "preview"` |
| `reportCurrencies` | currencies | Extra rounded totals ([Currencies](07-currencies.md)) |
| `merchant`, `channel`, `customer` | `string`, `string`, `{ id?, groups? }` | Passed to loaders; `channel` and `customer.groups` also select catalog prices and gate rules |
| `at` | `DateTime.Utc` | The instant to price at. Default: the Effect `Clock` |
| `mode` | `"checkout"` (default) or `"preview"` | `"preview"` allows an empty cart (all zeros) |
| `codes` | `string[]` | Codes the customer entered; they trigger `{ code }` rules, case-insensitively |
| `apply` | `(rule or id)[]` | Manual rules staff applied to the order ([Rules](05-rules.md)) |
| `discounts`, `charges` | `Discount[]`, `Charge[]` | Order-level |
| `prepaid` | `bigint` | Already paid. Reduces the payable, not the taxable amount |
| `payableRounding` | `{ amount, approved? }` | Explicit adjustment; nonzero needs `approved: true` |
| `quotedPayable` | `bigint` | The total the customer was shown |
| `cashRounding` | `{ increment, mode, only? }` | Cash rounding to a coin |
| `tip` | `{ amount }` or `{ bps, of }` | |
| `payment` | `{ method }` | Selects `cashRounding.only` |

## 📏 Lines

| Field | Notes |
|---|---|
| `id` | Required, unique. Stable: ties go to the lowest id |
| `name` | Display only |
| `quantity` | Required integer, above 0, in steps of the unit's precision |
| `unit` | `Unit.piece` by default. `Unit.kg`, `Unit.g`, `Unit.l`, `Unit.ml`, `Unit.m`, `Unit.cm`, `Unit.h`, `Unit.min`, or `Unit.make(...)` |
| `unitPrice` | Price of one whole `unit` (or of `per`), minor units. A `bigint`, `Money.make(...)` in another currency, or `{ SAR: 2800n, AED: 2700n }`. Required on an ad hoc line; locked on a catalog item |
| `per` | Price base: `{ quantity: 100, unit: Unit.g }` prices per 100 g, so a price can be below one minor unit per gram |
| `tax` | Default: the standard-rated entry of `Taxes` |
| `priceIncludesTax` | Default: `Pricing.Options.pricesIncludeTax` |
| `item`, `tags` | What was sold. Identity for [rules](05-rules.md) and the [catalog](06-catalog.md) |
| `discounts`, `charges` | Line-level |
| `modifiers` | Extras sold with the line |
| `priceOverride` | Audited price replacement, only on allowed channels ([Catalog](06-catalog.md#-price-overrides)) |
| `apply`, `block` | Manual rules for this line; rules that must not touch it |
| `relatedTo` | An item sold with another, carried for the invoice |

### Units and `per`

Quantities are integer steps: `Unit.kg` has precision 3, so `1250` is 1.250 kg. `Unit.withPrecision(Unit.piece, 1)` gives half portions (`5` is 0.5). `Quantity.toDecimal(1250, Unit.kg)` gives `"1.250"` for receipts.

`unitPrice` is the price of one whole `unit` unless `per` says otherwise. `per.unit` may differ from `unit` if it has the same dimension: 250 g at 45.00 per 100 g is 112.50.

```ts
import { Unit, type Order } from "pricing-kit"

export const saffron = {
  id: "s", quantity: 250, unit: Unit.g, unitPrice: 4500n, per: { quantity: 100, unit: Unit.g }
} satisfies Order.Line
```

Grams priced per litre fails `UnitMismatch`: a price and a quantity must be in the same dimension (`count`, `mass`, `volume`, `length`, `time`).

### Modifiers

An ad hoc modifier is its own priced line, `<lineId>/<id>`:

```ts
import type { Order } from "pricing-kit"

export const burger = {
  id: "l1", quantity: 2, unitPrice: 2800n,
  modifiers: [{ id: "cheese", name: "Extra cheese", quantity: 1, unitPrice: 200n }]
} satisfies Order.Line
```

`quantity` and `included` are per one parent unit, so 2 burgers with 1 cheese each is 2 cheeses. A modifier has its own `tax` (default: the parent's). Catalog modifiers are chosen by `{ option, quantity }` ([Catalog](06-catalog.md#-modifiers)).

The parent's `PricedLine.modifiers` lists every modifier sold with it, **free ones too** (for receipts and kitchen tickets):

```ts
// { id: "cheese", name: "Cheese", quantity: 2, free: 1, charged: 1, line: "l1/cheese" }
```

`quantity` is the total over the line's quantity, `free` was covered by `included`, `charged` is priced on `line` (absent when all of it was free).

## 🏷️ Discounts

| Constructor | Meaning |
|---|---|
| `Discount.percent({ id, bps })` | A percentage of what is left, in basis points |
| `Discount.amount({ id, amount, basis, per? })` | A fixed amount |
| `Discount.perUnit({ id, amount, basis })` | A fixed amount off every unit |

| Option | |
|---|---|
| `basis` | **Required** on amounts. `"exclusive"` is net of tax; `"inclusive"` is the gross the customer sees. 11.50 gross and 11.50 net are different discounts |
| `per` | `"line"` (once per line), `"unit"` (per unit, multiplied before rounding), `"order"`. Write `per: "order"` on order-level amounts |
| `maxNet` | Cap on the net a discount may take. On fixed amounts it needs `basis: "exclusive"` |
| `eligible` | Order discounts only: the line ids it may touch. Absent is every line; `[]` is none |
| rule fields | `on`, `exclude`, `trigger`, `valid`, `hours`, `conditions`, `priority`, `combinesWith`, `stopAfter`, `stack` ([Rules](05-rules.md)) |

Behavior:

| | |
|---|---|
| Sequential | 10% then 10% is 19%. Percentage then fixed, and fixed then percentage, differ |
| Capped | An oversized fixed discount takes only what is left. A line is never negative |
| Zero | A discount of 0, or on a free line, changes nothing |
| Gross basis | A gross discount is converted to net with the tax of the lines it reaches, so the customer sees the promised cash reduction. If a mix of categories makes that impossible to the halala, check `quote` |

A negative discount is a surcharge: use a `Charge`. A percentage above 10000 bps fails `discount.percentRange`.

## 💳 Charges

| Constructor | Meaning |
|---|---|
| `Charge.percent({ id, bps, of?, tax? })` | A percentage |
| `Charge.amount({ id, amount, basis, per?, tax? })` | A fixed amount |
| `Charge.perUnit({ id, amount, basis })` | A fixed amount per unit |

`of` chooses what a percentage is a percentage of:

| `of` | Base |
|---|---|
| `"afterDiscounts"` (default) | The eligible merchandise after item and order discounts |
| `"beforeDiscounts"` | The original merchandise |
| `"afterItemCharges"` | Order charges only: after discounts plus every item charge |
| `"afterCharges"` | After discounts plus every earlier charge (compounds) |

Two percentage charges do not compound unless you say `of: "afterCharges"`. An order charge must say how it is taxed: `tax: Tax.vat({ bps: 1500 })` (or `exempt()`, `zero()`, `outOfScope()`), or `tax: "proportional"` to split it across the tax classes of the items. A gross-basis amount cannot be proportional. `minNet` and `maxNet` bound a percentage charge. A fixed fee remains after a 100% goods discount; a percentage fee becomes 0.

## 🧮 Settlement

```ts
import { Currency, type Order } from "pricing-kit"

export const settled = {
  currency: Currency.SAR,
  lines: [{ id: "a", quantity: 1, unitPrice: 10000n }],
  prepaid: 3000n,
  payableRounding: { amount: -5n, approved: true }
} satisfies Order.Input
```

With `Preset.Ksa`: `taxInclusive` 100.00, `vat` 13.04, `payable` 69.95. Prepaid and rounding change only the payable, never the taxable base or the VAT.

| Field | Rule |
|---|---|
| `prepaid` | 0 or more, at most `taxInclusive`. Else `prepaid.negative`, `prepaid.exceedsTotal` |
| `payableRounding` | A nonzero amount needs `approved: true`, else `rounding.unapproved`. It is an explicit, audited adjustment, never a way to hide a mismatch |
| `quotedPayable` | See below |

### Quote protection

Send the total the customer was shown. A mismatch is reported, never fixed:

```ts
import { Currency, Discount, type Order } from "pricing-kit"

export const quoted = {
  currency: Currency.SAR,
  quotedPayable: 11500n,
  lines: [{ id: "a", quantity: 1, unitPrice: 10000n, discounts: [Discount.percent({ id: "x", bps: 1250 })] }]
} satisfies Order.Input
```

With `Preset.ksa({ pricesIncludeTax: false })` the payable is 100.63, so `priced.quote` is `{ quotedPayable: 11500n, difference: -1437n, canCapture: false }`. Capture only when `quote.canCapture` is `true`. `difference` is `payable − quotedPayable`. Pricing never rewrites the payable to fit the quote.

### Cash rounding and tip

```ts
import { Currency, type Order } from "pricing-kit"

export const atTheCounter = {
  currency: Currency.SAR,
  lines: [{ id: "a", quantity: 1, unitPrice: 1237n }],
  payment: { method: "cash" },
  cashRounding: { increment: 5n, mode: "nearest", only: ["cash"] },
  tip: { bps: 1000, of: "beforeTax" }
} satisfies Order.Input
```

With `Preset.Ksa`: `taxInclusive` 12.37, `cashRounding` −0.02 (to 12.35), `tip` 1.08 (10% of the 10.76 net), `payable` 13.43.

| | |
|---|---|
| `cashRounding.increment` | Above 0, in minor units (`5n` is 0.05) |
| `cashRounding.mode` | `"nearest"` (uses `rounding.price`), `"up"`, `"down"` |
| `cashRounding.only` | Payment methods it applies to. Absent is all |
| `tip` | `{ amount: 500n }`, or `{ bps, of: "beforeTax" \| "afterTax" }` |
| Order | VAT → prepaid and `payableRounding` → cash rounding → tip |

Tips, prepaid, payable rounding and cash rounding are not part of the invoice and are never refunded.

## 👀 Preview

`mode: "preview"` prices an empty cart as zeros, for a cart that is still being built. 

## 🔎 Check before pricing

`Order.check(input)` asks the same questions as `price`, before checkout, and returns data instead of failing:

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"

declare const input: Order.Input

export const checked = Order.check(input).pipe(
  Effect.map((c) => (c.ok ? c.available : c.issues.map((i) => `${i.path.join(".")}: ${i.code}`)))
)
```

| `Order.Checked` | |
|---|---|
| `ok` | `true` when `price` would succeed |
| `issues` | When `ok` is false: input problems (the `InvalidInput` issues), `rule.conflict`, `unit.mismatch`, `fx.rateMissing` |
| `available` | Manual rules staff could still apply, per line |
| `explain` | Rules that matched but did not apply, and why. A rejected rule is data, never an issue |

`check` still fails `TaxesNotConfigured` and [`SourceUnavailable`](11-errors.md#sourceunavailable): those are the deployment, not the order. The Promise twin is `pricing.check(input, { signal })`.

Next: [Taxes](04-taxes.md)
