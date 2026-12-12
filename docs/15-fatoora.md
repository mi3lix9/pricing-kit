# 🧾 fatoora-kit integration

> [!NOTE]
> **Unofficial.** pricing-kit and [fatoora-kit](https://github.com/mi3lix9/fatoora-kit) are community projects. Neither is affiliated with, or endorsed by, ZATCA.

`pricing-kit/fatoora` turns a priced order, or a refund, into **the input of fatoora-kit's `Invoice.simplified` / `Invoice.standard`**. pricing-kit decides the money; fatoora-kit signs, validates and submits it. The adapter does no pricing of its own: it maps amounts across, recomputes the invoice totals the way fatoora-kit does, and fails instead of returning an invoice whose totals differ from the order's.

There is **no runtime dependency** on fatoora-kit (it is not on npm; nothing here imports it). The result is a plain object of decimal strings, typed as `Fatoora.Input`.

```ts
import { Effect } from "effect"
import { Currency, Order, Preset } from "pricing-kit"
import { Fatoora } from "pricing-kit/fatoora"

export const program = Effect.gen(function* () {
  const priced = yield* Order.price({
    currency: Currency.SAR,
    lines: [{ id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n }]
  })
  // pass `input` to fatoora-kit's Invoice.simplified(input) as is
  const input = yield* Fatoora.simplified(priced, { number: "INV-1001", payment: { means: "card" } })
  return { input, totals: Fatoora.totals(input) }
}).pipe(Effect.provide(Preset.Ksa))
```

With `Preset.Ksa` (prices include 15% VAT) the line is `quantity: "2"`, `unitPrice: "12.175"` (the net each, to 6 decimals), and `Fatoora.totals(input)` is `lineExtension` 24.35, `vat` 3.65, `taxInclusive` 28.00, `payable` 28.00: the order's own totals.

## 📥 The three adapters

| Function | Returns input for | Options |
|---|---|---|
| `Fatoora.simplified(priced, options)` | `Invoice.simplified` (B2C, reported) | `number` |
| `Fatoora.standard(priced, { buyer, ... })` | `Invoice.standard` (B2B, cleared) | `number`, `buyer` |
| `Fatoora.creditNote(refund, { priced, original, number, reason, ... })` | A credit note: `type: "credit-note"` | `priced`, `original`, `number`, `reason` |

Each returns an `Effect<Fatoora.Input, FatooraError>`. The other options are the invoice's own fields and pass through unchanged:

| Option | |
|---|---|
| `uuid`, `issueDate`, `issueTime` | Identity and time of the invoice |
| `buyer`, `supplyDate`, `supplyPeriod`, `payment`, `notes`, `orderReference`, `contractReference`, `flags` | Document fields |
| `rate` | SAR per 1 unit of the order's currency. **Required** when the order is not in SAR |
| `reasonCodes` | UNCL reason codes: `allowance` (default `"95"`, discount), `charge` (default `"ZZZ"`, mutually defined), and `byId` to set one per rule id |

### What maps to what

| pricing-kit | Invoice |
|---|---|
| A line | A line: quantity × net price (`merchandiseNet`), its item discounts as the line allowance, its item charges as the line charge |
| Order discounts (`documentDiscounts`) | Document allowances, each with its tax class |
| Order charges (`documentCharges`) | Document charges, each with its tax class |
| `Tax` | The line's VAT category and rate; `Z`, `E` and `O` carry a VATEX code and its reason text |
| `totals.prepaid` | `paid` (BT-113) |
| `totals.payableRounding` | `rounding` (BT-114) |
| `Unit.code` | `unitCode` |
| `Currency` | `currency` (absent for SAR) |
| Tip and cash rounding | **Not on the invoice**: they are payment, not supply |

Order discounts stay document allowances on both sides: lines keep their amounts, and the allowance is a separate document-level figure.

### Tax categories

| Category | Needs |
|---|---|
| `S` | Nothing. The rate is the tax's rate |
| `Z`, `E` | A VATEX code of that category on the tax: `Tax.zero("VATEX-SA-35")`, `Tax.exempt("VATEX-SA-29")`. Without one, or with another category's code, the adapter fails `ExemptionCodeInvalid` |
| `O` | Nothing: it defaults to `VATEX-SA-OOS`. Category `O` carries no VAT in the totals |

## 🏛️ Levies

VAT is the only tax an invoice input carries. An order with [levies](04-taxes.md#-more-than-one-tax-levies) (a non-VAT tax on a line or an order charge) is **refused**: `simplified`, `standard` and `creditNote` fail `NotExpressible`, naming the levy ids. A levy is never folded into VAT, which would misstate both the VAT figure and its base. fatoora-kit has no field for it, and its recomputed `taxInclusive` would differ from the order's anyway.

If a fee must appear on the invoice, price it as an order charge with its own VAT class and no levy; if it is a levy, issue that document outside ZATCA.

## ✅ Totals reconciliation

`Fatoora.totals(input)` computes what fatoora-kit computes from an input (XML standard §9, §10): a line is quantity × price rounded to 2 decimals, minus its allowance, plus its charge; VAT is rounded half-up **once per category and rate** over lines, charges and allowances. It returns nine decimal strings: `lineExtension`, `allowances`, `charges`, `taxExclusive`, `vat`, `taxInclusive`, `prepaid`, `rounding`, `payable`.

The adapter compares each with the order's. The tip and cash rounding are taken out of the order's `payable` first, because they are not on the invoice.

On any difference it fails `TotalsMismatch { mismatches: [{ field, expected, computed }] }`, with `expected` the order's amount and `computed` the invoice's, and **nothing is issued**. A mismatch means a policy difference (a rounding mode, a tax rate) or a line the adapter cannot express, never a figure to patch.

```ts
import { Effect } from "effect"
import { Fatoora } from "pricing-kit/fatoora"
import type { Order } from "pricing-kit"

declare const priced: Order.Priced

export const safe = Fatoora.simplified(priced, { number: "INV-1002" }).pipe(
  Effect.catchTag("TotalsMismatch", (e) =>
    Effect.fail(`do not issue: ${e.mismatches.map((m) => `${m.field} ${m.computed} vs ${m.expected}`).join(", ")}`))
)
```

| Error | When |
|---|---|
| `TotalsMismatch` | The invoice's totals differ from the order's |
| `ExemptionCodeInvalid` | A `Z`, `E` or `O` tax has no valid VATEX code for its category. Carries `path`, `category`, `code?` |
| `NotExpressible` | The order cannot be an invoice: a currency without 2 decimals, a non-SAR order without `rate`, no lines, a refund of another order, a fees-only refund, a line refunding more charge than goods |

`FatooraError` is the union of the three. A foreign-currency order:

```ts
Fatoora.simplified(priced, { number: "INV-1003", rate: "3.75" }) // 3.75 SAR per 1 USD: currency { code: "USD", rate: "3.75" }
```

## ↩️ Credit notes from refunds

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"
import { Fatoora } from "pricing-kit/fatoora"

declare const priced: Order.Priced

export const note = Effect.gen(function* () {
  const refund = yield* Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] })
  return yield* Fatoora.creditNote(refund, {
    priced,
    original: { number: "INV-1001", issueDate: "2026-12-09" },
    number: "CN-0001",
    reason: "Goods returned by customer"
  })
})
```

| Option | |
|---|---|
| `priced` | The order the refund is from. It carries the names, units and tax classes a refund does not. Another order's refund fails `NotExpressible` |
| `original` | The invoice being corrected: `{ number, uuid?, issueDate?, issueTime? }`. It is a reference, not the invoice |
| `reason` | Required by ZATCA for a credit note (BR-KSA-17) |

Each line is the refunded quantity with its goods value, and the discount share it gets back is the line allowance. Refunded fees become document charges. The credit note carries the VAT of an independent credit note for its net: `refund.standaloneVat`, rounded **once per category and rate**, as an invoice would be ([Refunds and splits](08-refunds-and-splits.md)). For several partial refunds, pass each `Refund` to its own credit note.

## 🧭 The whole flow

```mermaid
flowchart LR
  A["Order.price"] --> B["Fatoora.simplified / standard"]
  B --> C{"TotalsMismatch?"}
  C -- no --> D["fatoora-kit Invoice.simplified / standard"]
  D --> E["sign → submit"]
  A --> F["Order.refund"] --> G["Fatoora.creditNote"] --> D
```

Keep the `Priced` with the order and the signed invoice. A credit note is built from the stored `Refund` and `Priced`, never from today's catalog or tax rate.

Next: back to the [index](README.md).
