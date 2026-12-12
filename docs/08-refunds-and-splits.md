# Refunds and splits

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"

declare const priced: Order.Priced // stored with the sale

export const program = Effect.gen(function* () {
  const first = yield* Order.refund(priced, { lines: [{ id: "a", quantity: 1 }] })
  const second = yield* Order.refund(priced, { amount: 1000n, previous: [first] })
  const shares = yield* Order.split(priced, { ways: 3 })
  return { first, second, shares }
})
```

Both read the **frozen `Priced` only**: its line allocations, its rounding policy, its FX. Never the current catalog, taxes, rules or clock. Change a price or a tax rate after the sale and a refund still reverses what was charged.

## ↩️ `Order.refund(priced, request)`

| Request | |
|---|---|
| `{ lines: [{ id, quantity }] }` | Refund quantities, in the line's unit steps |
| `{ amount: 1000n }` | A flat amount, split over what is left of each frozen piece |
| `previous` | Earlier `Refund`s of the same order, in any order |
| `fees` | `"retain"` (default): goods only. `"refund"`: document charges (fees) are refunded too |

A sample order, used on this page:

```ts
import { Effect } from "effect"
import { Charge, Currency, Order, Preset, Tax } from "pricing-kit"

export const sale = Order.price({
  currency: Currency.SAR,
  lines: [{ id: "a", quantity: 3, unitPrice: 1000n }, { id: "b", quantity: 1, unitPrice: 2500n }],
  charges: [Charge.percent({ id: "svc", bps: 1000, tax: Tax.vat({ bps: 1500 }) })]
}).pipe(Effect.provide(Preset.Ksa))
```

The payable is 60.50 and the VAT 7.89.

| Refund | `returnAmounts.total` | Net | VAT |
|---|---:|---:|---:|
| 1 of line `a` (goods only) | 10.00 | 8.70 | 1.30 |
| 1 of line `a`, `fees: "refund"` | 11.00 (10.00 goods + 1.00 fee) | 9.57 | 1.43 |

### The result

| Field | What |
|---|---|
| `original` | The `hash` of the priced order: reference it on the credit note |
| `lines` | Per line: `quantity`, `net`, `discount`, `charge`, `vat`, `gross`. A flat amount lists the lines it reached with `quantity: 0` |
| `fees` | Per document charge: `index`, `id`, `tax`, `net`, `vat` |
| `returnAmounts` | Money going back to the customer, VAT included: `goods`, `fees`, `total` |
| `netAmounts` | The ledger side: `net` (fees included), `vat`, `discounts` unwound, `fees` |
| `standaloneVat` | The VAT an independent credit note for just this refund's net would carry: rounded once per (category, rate) bucket, like an invoice |
| `cumulative` | Everything refunded so far, this refund included, plus `overReversal` |
| `remaining` | What is left to refund: `net`, `vat`, `discounts`, `fees`, `gross` |
| `fx` | This refund in each report currency, at the frozen rate |

### Cumulative, to the last halala

Each refund records the pieces it reversed. Pass the earlier ones as `previous` and every balance (net, VAT, discounts, fees, gross) is tracked against the original. A line's cumulative share is rounded once from the original, and each refund takes the difference, so **the last refund of a line takes the last halala** and a full reversal exhausts every balance exactly.

Three single-unit refunds of 3 × 0.10 (net 0.30, VAT 0.05, gross 0.35) reverse VAT 0.02 + 0.01 + 0.02 and return 0.12 + 0.11 + 0.12 = 0.35. Three independent credit notes of 0.10 net would each carry VAT 0.02 and over-reverse the original by 0.01. `standaloneVat` and `cumulative.overReversal` expose that, so you can detect it and choose an accountant-approved document workflow.

### Discounts are not re-applied

Returning one line of a coupon-discounted order reverses that line's frozen share of the coupon, not a new calculation on the remaining basket. Item discounts and order discounts are unwound in `lines[].discount` and `netAmounts.discounts`.

### Not refunded

Tips, prepaid, payable rounding and cash rounding are not part of the invoice, so a refund never includes them.

### Limits

Asking for more than is left fails `RefundExceeded`:

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"

declare const priced: Order.Priced
declare const first: Order.Refund

export const tooMuch = Order.refund(priced, { lines: [{ id: "a", quantity: 3 }], previous: [first, first] }).pipe(
  Effect.catchTag("RefundExceeded", (e) => Effect.succeed(`${e.what}: ${e.requested} asked, ${e.available} left`))
)
```

| Error | When |
|---|---|
| `RefundExceeded` | `what: "quantity"` (steps) or `"amount"` (minor units); `requested`, `available` |
| `InvalidInput` `refund.empty`, `refund.unknownLine`, `refund.duplicateLine` | Bad line list |
| `InvalidInput` `count.notInteger`, `count.notPositive` | Quantity not a positive integer |
| `InvalidInput` `refund.amountInvalid` | Amount not a `bigint` above 0 |
| `InvalidInput` `refund.foreign` | A `previous` refund belongs to another order |

Keep each `Refund` with the sale and pass them all as `previous`. `Refund` is a schema class: `Schema.encodeSync(Order.Refund)` writes JSON.

## ➗ `Order.split(priced, request)`

Divides what is payable between payers so the shares add up to `totals.payable` **exactly**. Remainders go by largest remainder, ties to the lowest index.

| Request | |
|---|---|
| `{ ways: 3 }` | Equal shares |
| `{ byLines: [["a"], ["b"]] }` | Each payer pays their lines (`attributedGross`). Everything that is not a line (fees, tip, roundings, prepaid) is shared in proportion to what each payer's lines cost |
| `{ amounts: [3000n, 7000n] }` | Payers name their shares; they must add up to the payable |

For the sample order: `{ ways: 3 }` gives 20.17, 20.17, 20.16, and `{ byLines: [["a"], ["b"]] }` gives 33.00 and 27.50.

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"

declare const priced: Order.Priced

export const bill = Order.split(priced, { byLines: [["a"], ["b"]] }).pipe(
  Effect.map((split) => split.shares.map((s) => ({ payer: s.index, owes: s.amount, lines: s.lines })))
)
```

The result: `{ currency, original, payable, shares: [{ index, amount, lines? }] }`. Bad requests fail `InvalidInput`: `split.waysInvalid`, `split.amountInvalid`, `split.amountsMismatch` (the shares do not add up; the fix says to what), `split.unknownLine`, `split.duplicateLine`, `split.unassignedLine` (every line needs a payer).

## ⏳ With Promises

`PricingClient` has both: `pricing.refund(priced, request, { signal })` and `pricing.split(priced, request)`. See [Promise API](09-promise-api.md).

Next: [Promise API](09-promise-api.md)
