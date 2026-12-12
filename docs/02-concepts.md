# Concepts

```mermaid
flowchart LR
  A["Merchandise<br/>quantity × price"] --> B["Item discounts<br/>sequential"]
  B --> C["Order discounts<br/>document allowances,<br/>allocated over lines"]
  C --> D["Item charges"]
  D --> E["Order charges<br/>document fees"]
  E --> F["VAT per category<br/>(S, Z, E, O) × rate"]
  F --> G["Payable<br/>− prepaid ± rounding + tip"]
```

## 🔢 Integer money

| Thing | Type | Example |
|---|---|---|
| Money | `bigint` of minor units | `2850n` is 28.50 SAR; `2850n` is 2.850 KWD; `2850n` is 2850 JPY |
| Rates | integer `number`, basis points | `1500` is 15%; `1250` is 12.5% |
| Quantities | integer `number`, steps of the unit's precision | `1250` of `Unit.kg` is 1.250 kg |
| FX ratios | two integer `number`s | `{ from: 100, to: 375 }`: 100 USD cents are worth 375 SAR halalas |

The currency says how many decimals the minor unit has (`Currency.SAR.exponent` is 2, `Currency.KWD` 3, `Currency.JPY` 0). Decimal strings exist only at the edge: `Money.parse("28.50", Currency.SAR)` gives `2850n`, `Money.toDecimal(2850n, Currency.SAR)` gives `"28.50"`. Neither goes through a float. See [Currencies](07-currencies.md).

A non-integer count, a `number` where money belongs or a decimal string is an `InvalidInput` with a fix, never a silent rounding.

## ➗ Exact rationals

Inside the engine every intermediate is a rational: a `bigint` numerator and denominator. 15% of 0.10 is `15/10000 × 10/100`, not `0.015000000000000001`. Nothing rounds until a named point, so `3 × 0.335` is `1.005`, not `3 × 0.34`.

You never touch rationals unless you use [`pricing-kit/advanced`](12-advanced.md).

## 🏷️ Named rounding

Every rounding happens at a named point with a named `RoundingMode`. Nothing else rounds.

| Policy field | Rounds | Default |
|---|---|---|
| `rounding.price` | Line amounts (quantity × price, once), charge amounts, converted prices, cash rounding, tip | `half-from-zero` |
| `rounding.tax` | VAT, once per (category, rate) bucket, and per line for `lineVat` | `half-from-zero` |
| `rounding.discount` | Percentage and gross-basis discount amounts | `half-from-zero` |

Modes: `ceil`, `floor`, `to-zero`, `from-zero`, `half-ceil`, `half-floor`, `half-to-zero`, `half-from-zero`, `half-even`, `half-odd`. `half-from-zero` is ZATCA's HALF_UP on non-negative amounts.

```ts
import { Preset } from "pricing-kit"

const policy = Preset.ksa({ rounding: { tax: "half-even" } }) // change one mode, keep the rest
```

Allocation (sharing an amount over lines) is not rounding: it is largest remainder with ties to the lowest line id, so the parts always add up to the whole and reordering lines never moves a halala.

## 📥 Input = facts, context = policy

| | Input (`Order.Input`) | Context (Layers) |
|---|---|---|
| Says | What happened: lines, quantities, codes entered, customer groups, channel, payment method | How to price: taxes, rules, catalog, FX rates, rounding, time zone |
| Owned by | The caller (a POS, a cart) | The merchant, the app |
| Changes | Per order | Per merchant, per deploy |

```ts
import { Effect } from "effect"
import { Order, Preset } from "pricing-kit"

declare const input: Order.Input

const priced = Order.price(input).pipe(Effect.provide(Preset.Ksa))
```

A client can send ids, quantities and codes. It cannot send a price (a catalog item's price is locked), a tax or a rule. The result records the policy it was priced under in `priced.policy`.

## 🧾 The waterfall

| # | Stage | Field | Notes |
|---|---|---|---|
| 1 | Merchandise | `merchandiseNet` | quantity × price, rounded once. Inclusive prices are backed out to net here |
| 2 | Item discounts | `itemDiscountNet` | Sequential: 10% then 10% is 19%, not 20% |
| 3 | Order discounts | `orderDiscountNet` | Document allowances, allocated over eligible lines by their merchandise after item discounts |
| 4 | Item charges | `itemChargeNet` | Not discounted by order discounts |
| 5 | Order charges | `documentCharges` | Fees with their own tax class, or `"proportional"` over the items' classes |
| 6 | VAT | `taxes` | One bucket per category and rate; one rounding per bucket |
| 7 | Payable | `totals.payable` | `taxInclusive − prepaid + payableRounding + cashRounding + tip` |

Per line:

```text
invoiceNet   = merchandiseNet − itemDiscountNet + itemChargeNet      // the line as an invoice shows it
effectiveNet = invoiceNet − orderDiscountNet                         // what the customer really pays, net
```

Per order:

```text
lineNetTotal − documentDiscountNet + documentChargeNet = taxExclusive
taxExclusive + vat = taxInclusive
taxInclusive − prepaid + payableRounding + cashRounding + tip = payable
```

Order discounts are **document allowances**, not line edits: lines keep their invoice amounts and the allowance is a separate document-level figure per tax class. This is how an e-invoice carries them, so the numbers map one to one.

A worked example, exclusive prices at 15% VAT with one zero-rated line:

```ts
import { Charge, Currency, Discount, Order, Tax } from "pricing-kit"

export const input = {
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
```

Priced with `Preset.ksa({ pricesIncludeTax: false })`:

| Line a | | Line b | |
|---|---:|---|---:|
| `merchandiseNet` (2 × 100.00) | 200.00 | `merchandiseNet` | 50.00 |
| `itemDiscountNet` (10%) | −20.00 | `orderDiscountNet` (share of 10.00) | −2.17 |
| `itemChargeNet` (wrap) | +5.00 | | |
| `invoiceNet` | 185.00 | `invoiceNet` | 50.00 |
| `orderDiscountNet` (share of 10.00) | −7.83 | `effectiveNet` | 47.83 |
| `effectiveNet` | 177.17 | | |

| Order | |
|---|---:|
| `lineNetTotal` | 235.00 |
| `documentDiscountNet` (coupon: 7.83 on `S`, 2.17 on `Z`) | −10.00 |
| `documentChargeNet` (service 10% of 220.00) | +22.00 |
| `taxExclusive` | 247.00 |
| VAT: `S` 199.17 → 29.88, `Z` 47.83 → 0.00 | 29.88 |
| `taxInclusive` = `payable` | 276.88 |

The coupon is shared by each line's merchandise after item discounts and before item charges (180.00 and 50.00), which is why 7.83 and 2.17 are not 5.00 each. The service charge is 10% of the merchandise after item and order discounts (`afterDiscounts`, 250.00 − 20.00 − 10.00): item charges are not in its base unless you say `of: "afterItemCharges"`.

## 🧊 Frozen results

A `Priced` is a snapshot: the policy it used (`policy`), the catalog item versions (`policy.source.catalog.versions`), the FX rates (`fx`), the rule decisions (`explain`) and a `hash`. Refunds and splits read only that. Change a catalog price, a rule or a tax rate afterwards and a refund of an old order still reverses what was charged.

## 🔁 Same input, same result

`Order.price` is deterministic: the same input under the same policy gives the same `hash`. It depends on the clock only when rules were consulted, and then the instant is in the hash (`priced.pricedAt`). Pass `at` in the input to re-price a past order.

Next: [Orders](03-orders.md)
