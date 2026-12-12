# 🧾 fatoora-kit integration

<!-- verify after merge: this page documents pricing-kit/fatoora as specified; another change is building it. Check every name, option and error against src/Fatoora/ once it lands. -->

> [!NOTE]
> **Unofficial.** pricing-kit and [fatoora-kit](https://github.com/mi3lix9/fatoora-kit) are community projects. Neither is affiliated with, or endorsed by, ZATCA.

`pricing-kit/fatoora` turns a priced order, or a refund, into **fatoora-kit invoice input**. pricing-kit decides the money; fatoora-kit signs, validates and submits it. The adapter does no arithmetic of its own: it maps amounts across and checks that fatoora-kit computes the same totals.

```ts
import { Effect } from "effect"
import { Currency, Order, Preset } from "pricing-kit"
import { Fatoora } from "pricing-kit/fatoora"
import { Invoice } from "fatoora-kit"

const program = Effect.gen(function* () {
  const priced = yield* Order.price({
    currency: Currency.SAR,
    lines: [{ id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n }]
  })
  const input = yield* Fatoora.simplified(priced, { number: "INV-1001" })
  return yield* Invoice.simplified(input)
})

program.pipe(Effect.provide(Preset.Ksa))
```

fatoora-kit is a peer dependency of this entry only. Nothing else in pricing-kit imports it.

## 📥 The three adapters

| Function | Returns input for | Needs |
|---|---|---|
| `Fatoora.simplified(priced, { number, ... })` | `Invoice.simplified` (B2C, reported) | `number` |
| `Fatoora.standard(priced, { number, buyer, ... })` | `Invoice.standard` (B2B, cleared) | `number`, `buyer` |
| `Fatoora.creditNote(refund, { original, number, reason })` | A credit note: `Invoice.simplified` or `Invoice.standard` with `type: "credit-note"` | `original`, `number`, `reason` |

Each returns an `Effect` that fails `TotalsMismatch` or `InvalidInput`. Extra options mirror the fatoora-kit input (`issueDate`, `supplyDate`, `payment`, `notes`, ...): they pass through unchanged.

### What maps to what

| pricing-kit | fatoora-kit |
|---|---|
| `priced.lines[]` (`invoiceNet`, quantity, tax) | `lines[]`: net amounts, the VAT category, the line allowance and charge |
| `priced.documentDiscounts` | `allowances[]`, per tax class |
| `priced.documentCharges` | `charges[]`, per tax class |
| `Tax` (`S`, `Z`, `E`, `O` and `code`) | `Vat.standard`, `Vat.zero(code)`, `Vat.exempt(code)`, `Vat.outOfScope(code)` |
| `totals.prepaid` | `paid` |
| `totals.payableRounding` | `rounding` |
| `Unit.code` (UN/ECE Rec 20) | `unitCode` |
| `Currency` | `currency` |

Order discounts stay **document allowances** on both sides: lines keep their invoice amounts, and the allowance is a separate document-level figure. This is why pricing-kit models them that way.

## ✅ Totals reconciliation

The adapter builds the fatoora-kit invoice and compares its totals with `priced.totals`:

| Compared | |
|---|---|
| `taxExclusive` | pricing-kit's tax-exclusive total vs fatoora-kit's |
| `vat` | The document VAT, from buckets |
| `taxInclusive` | |
| `payable` | After prepaid and rounding |

On any difference it fails `TotalsMismatch`, carrying both sets of totals, and **nothing is signed**. A mismatch means a policy difference (a rounding mode, a tax rate) or a line the adapter cannot express, never a figure to patch.

```ts
import { Effect } from "effect"
import { Fatoora } from "pricing-kit/fatoora"
import type { Order } from "pricing-kit"

declare const priced: Order.Priced

export const safe = Fatoora.simplified(priced, { number: "INV-1002" }).pipe(
  Effect.catchTag("TotalsMismatch", (e) => Effect.fail(`pricing-kit and fatoora-kit disagree: ${JSON.stringify(e)}`))
)
```

| Error | When |
|---|---|
| `TotalsMismatch` | fatoora-kit computes different totals from the input the adapter built |
| `InvalidInput` | A required option is missing (`buyer` on a standard invoice, `reason` on a credit note), or the order cannot be expressed as an invoice |

## ↩️ Credit notes from refunds

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"
import { Fatoora } from "pricing-kit/fatoora"

declare const priced: Order.Priced

export const note = Effect.gen(function* () {
  const refund = yield* Order.refund(priced, { lines: [{ id: "l1", quantity: 1 }] })
  return yield* Fatoora.creditNote(refund, {
    original: { number: "INV-1001", issueDate: "2026-12-09" },
    number: "CN-0001",
    reason: "Goods returned by customer"
  })
})
```

`original` references the invoice being corrected, `reason` is required by ZATCA for credit notes. The refund carries the net, VAT and discount amounts it reversed, so the credit note matches the original invoice's allocations. For several partial refunds, pass each `Refund` to its own credit note: the cumulative rules of [`Order.refund`](08-refunds-and-splits.md) keep the VAT reversals within the original.

## 🧭 The whole flow

```mermaid
flowchart LR
  A["Order.price"] --> B["Fatoora.simplified / standard"]
  B --> C{"TotalsMismatch?"}
  C -- no --> D["Invoice.simplified / standard"]
  D --> E["egs.sign → egs.submit"]
  A --> F["Order.refund"] --> G["Fatoora.creditNote"] --> D
```

Keep the `Priced` with the order and the signed invoice. A credit note is built from the stored `Refund` and `Priced`, never from today's catalog or tax rate.

Next: back to the [index](README.md).
