---
name: pricing-kit-troubleshooting
description: >-
  Diagnose and fix failures and surprising totals when using `pricing-kit` (exact order pricing for
  TypeScript). Read InvalidInput issues (code, path, fix), tell the error tags apart (InvalidInput,
  TaxesNotConfigured, UnitMismatch, CatalogUnavailable, RuleConflict, FxRateMissing, RefundExceeded),
  and map every issue code to a fix: count.notInteger, price.locked, item.unknown, rounding.unapproved,
  charge.taxMissing, adjustment.basisMissing, ref.unknown, split.amountsMismatch and the rest. Explains
  "my total is off by one halala": inclusive price back-out, line VAT vs bucket VAT vs attributed VAT,
  quote mismatch (quotedPayable, canCapture), rule not applying (explain, outsideHours, time zone,
  codeNotEntered), refund over-reversal, bigint and JSON errors. Use when Order.price fails, a total
  differs from an expected value or a sticker price, a discount or happy hour does not apply, VAT
  rounding looks wrong, or a refund or split is refused.
---

# pricing-kit troubleshooting

Start from the error, not from the totals. Every error is tagged and carries enough to fix it: read `issues[].fix` first.

Related: `pricing-kit` (usage), `pricing-kit-integration` (loaders, caching).

## 1. Read the error

Effect: `Effect.catchTag("InvalidInput", (e) => ...)`, or `Effect.flip` in tests. Promise: `catch (e)` with `e instanceof InvalidInput` or `isPricingError(e)`, then `e._tag`, `e.fix`, `e.issues`.

| Tag | Meaning | Where the problem is | Retry? |
|---|---|---|---|
| `InvalidInput` | The input is invalid. **Every issue is listed at once** | `issues[]`: `{ code, path, message, fix }`; `path` points into your input | No: fix the input |
| `TaxesNotConfigured` | No tax set in the context | The policy layer | No: add `Preset.Ksa`, `Taxes.layer`, `Taxes.make` or `Taxes.none` |
| `UnitMismatch` | Quantity unit and price base in different dimensions | `path`, `quantityUnit`, `priceUnit` | No: fix `per` |
| `CatalogUnavailable` | The lookup `failed`, or a row is `invalid` (never priced as zero) | `reason`, `id`, `cause` | `failed`: yes. `invalid`: fix the row |
| `RuleConflict` | Two rules cannot combine and tie on priority | `rules`, `lineId` | No: set `priority` or `combinesWith` |
| `FxRateMissing` | No exchange rate for a price or report currency | `from`, `to`, `path` | Depends on the source |
| `RefundExceeded` | A refund asks for more than is left | `what`, `requested`, `available` | No: request at most `available` |

Anything else is a **defect** (a thrown value in your loader, a bug): rethrow it. A quick triage in a handler: `isPricingError(e) ? 4xx/5xx by tag : throw e`.

## 2. The totals are not what I expected

Work down this list; most surprises are one of the first three.

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 | Inclusive price 28.00 × 2 gives 56.01 | The price is backed out to net (48.6957 → 48.70) and VAT is computed on that net (7.305 → 7.31) | Expected. Send `quotedPayable` to detect it, or pick prices that round-trip |
| 2 | Sum of `lineVat` ≠ `totals.vat` | `lineVat` is each line rounded alone; `totals.vat` is one rounding per (category, rate) bucket | Use `totals.vat` for the document, `attributedVat` on receipts (sums to the total) |
| 3 | `quote.difference` ≠ 0, `canCapture: false` | The shown total and the priced total differ: a changed price, rule, tax or clock | Re-quote and get acceptance. Do not patch `payableRounding` |
| 4 | A discount takes more or less than expected | `basis`: `"inclusive"` is gross (what the customer sees), `"exclusive"` is net | State the basis you mean |
| 5 | Two 10% discounts give 19% | Item discounts are sequential | Use `stack: "additive"` on rules, or one 20% discount |
| 6 | A service charge ignores the item charges | `of` defaults to `"afterDiscounts"` | `of: "afterItemCharges"` (order charges only) |
| 7 | A second percentage charge does not compound | Charges do not compound by default | `of: "afterCharges"` |
| 8 | Zero-rated and exempt lines show as separate buckets | `Z`, `E`, `O` never merge | Expected |
| 9 | Order discount is not 50/50 over two equal lines | Allocation is by largest remainder; ties go to the lowest line id | Expected, and stable under reordering |
| 10 | Tip, prepaid or cash rounding missing from a refund | They are not part of the invoice | Expected |
| 11 | A rule does not apply | See the next table | Read `priced.explain` |
| 12 | Price is zero | It cannot be: a missing price is `price.required` / `price.missing`; a failed lookup is `CatalogUnavailable` | Read the error |

## 3. A rule does not apply

`priced.explain` lists every rule that matched a line but did not apply. A rule that matches no line leaves no trace: check `on` / `exclude` and that the line has `item` or `tags`.

| `reason` | Check |
|---|---|
| `outsideHours` | `hours` are in `Pricing.Options.timeZone` (default `UTC`; `Preset.Ksa` is `Asia/Riyadh`). `until` is exclusive. A window past midnight belongs to the day it starts |
| `notStarted`, `ended` | `valid` is `[from, until)` at `priced.pricedAt` (`input.at`, else the clock) |
| `codeNotEntered` | `input.codes` must include the code (case-insensitive) |
| `manualNotApplied` | Staff must `apply` it: it is in `priced.available` |
| `minNotMet` | `minSubtotal` is net after item discounts, before order discounts and charges |
| `groupNotMet`, `channelNotMet` | `customer.groups`, `channel` |
| `blocked` | The line's `block` wins over everything |
| `lostToCombination` | A higher-priority rule excluded it, or `stopAfter` |
| `ineffective` | It applied but changed nothing |

`priced.discount(id)` and `priced.charge(id)` **throw** when the rule did not apply: read `explain` first.

## 4. Issue codes

`InvalidInput` codes are grouped by what you change in [references/codes.md](references/codes.md). The most common:

| Code | Fix |
|---|---|
| `input.invalid` | Money is `bigint` (`2800n`), counts are integers |
| `count.notInteger` | Quantity is unit steps: 1.25 kg is `1250` with `Unit.kg`; 12.5% is `1250` bps |
| `price.required` | Set `unitPrice`, or sell a catalog item |
| `price.locked` | A catalog item's price is the catalog's: remove `unitPrice`, or `priceOverride` on an allowed channel |
| `item.unknown`, `variant.unknown` | Use an id from the catalog (the message suggests one) |
| `adjustment.basisMissing` | A fixed amount needs `basis` |
| `charge.taxMissing` | An order charge needs `tax` or `"proportional"` |
| `rounding.unapproved` | `payableRounding` needs `approved: true` |
| `prepaid.exceedsTotal` | Prepay at most `taxInclusive` |
| `ref.unknown` | `apply` / `block` id is not in `Rules` |
| `split.amountsMismatch` | The shares must add up to `totals.payable` |
| `currency.unknown` | ISO 4217, or `Currencies.layer([custom])` |

## 5. Other traps

| Symptom | Cause | Fix |
|---|---|---|
| `TypeError: Do not know how to serialize a BigInt` | `JSON.stringify` on money | `.toString()` or `Schema.encodeSync(Order.Priced)` |
| A refund of an old order uses new prices | It does not: it reads the stored `Priced`. If you re-priced instead, pass the stored one | Store the `Priced` |
| `Layer.mergeAll(Preset.Ksa, Pricing.layer(x))` loses KSA settings | The second layer replaces the options with defaults + `x` | `Preset.ksa(x)` |
| `Taxes.make` loader ignored | A fixed `Taxes` layer (or `Preset.ksa`) is also provided and wins | Use `Pricing.layer(...)` with the loader |
| A cached loader returns another merchant's data | The loader depends on something the cache key ignores | Load by merchant only |
| A rule loader never errors but orders fail | It has no error channel: a defect (`Effect.orDie`) is a failed order | Catch in the loader |
| `priced.hash` changed between runs | Rules were consulted and the instant moved (`pricedAt` is in the hash) | Pass `at` |
| Over-reversal in `cumulative.overReversal` | Separate credit notes would each round VAT up | Use `Order.refund` with `previous`; take the cumulative VAT |

## 6. Reproduce

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"
import { PricingTest } from "pricing-kit/testing"

declare const input: Order.Input

const e = await Effect.runPromise(Effect.flip(Order.price(input).pipe(Effect.provide(PricingTest.layer()))))
console.log(e._tag, "issues" in e ? e.issues : e.message)
```

In a bug report give: the `Order.Input` (money as `bigint`), the policy, the result and the expected value **worked by hand in minor units**, the error `_tag` and `issues`, and the `priced.hash`.
