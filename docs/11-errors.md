# Errors

```ts
import { Effect } from "effect"
import { Order } from "pricing-kit"

declare const input: Order.Input

export const handled = Order.price(input).pipe(
  Effect.catchTag("TaxesNotConfigured", (e) => Effect.succeed(`configure taxes: ${e.fix}`)),
  Effect.catchTag("InvalidInput", (e) => Effect.succeed(e.issues.map((i) => `${i.path.join(".")}: ${i.code}: ${i.fix}`).join("\n")))
)
```

Every error is a tagged class with a `_tag`. Catch by tag with `Effect.catchTag`, or by `instanceof` / `_tag` in the [Promise API](09-promise-api.md#-errors). Errors carry what a person or an agent needs to fix the cause: a stable `code`, the `path` into the input, a `message` and a one-line `fix`.

| Tag | Retry? | Where |
|---|---|---|
| [`InvalidInput`](#invalidinput) | No | `Order.price`, `Order.refund`, `Order.split`, `Money.parse`, `Currency.fromCode` |
| [`TaxesNotConfigured`](#taxesnotconfigured) | No | `Order.price` |
| [`UnitMismatch`](#unitmismatch) | No | `Order.price` |
| [`CatalogUnavailable`](#catalogunavailable) | **Yes** (`failed`) | `Order.price` with a catalog |
| [`SourceUnavailable`](#sourceunavailable) | **Yes** | `Order.price` with a loader (`Rules.make`, `Taxes.make`, `FxRates`) |
| [`RuleConflict`](#ruleconflict) | No | `Order.price` with rules |
| [`FxRateMissing`](#fxratemissing) | Depends | `Order.price` with foreign prices or report currencies |
| [`RefundExceeded`](#refundexceeded) | No | `Order.refund` |

`PricingError` is the union of the eight. `isPricingError(value)` tells them from a defect.

## `InvalidInput`

| | |
|---|---|
| Fields | `issues: Issue[]`, `message` (first issue, plus a count), `fix` (first issue's) |
| When | The input is invalid in one or more ways. **Every issue is reported at once**, not just the first |
| Do | Read `issues[].path` and `fix`. The issue `code`s are below |

An `Issue` is `{ code, path, message, fix }`. `path` points into the input: `["lines", 0, "quantity"]`.

## `TaxesNotConfigured`

| | |
|---|---|
| Fields | none |
| When | No tax set was provided. Pricing without one would silently change money |
| Do | Provide `Preset.Ksa`, `Taxes.layer([...])`, `Taxes.make(loader)`, or `Taxes.none` on purpose |

## `UnitMismatch`

| | |
|---|---|
| Fields | `path`, `quantityUnit`, `priceUnit` |
| When | A quantity and its price base are in different dimensions (grams priced per litre) |
| Do | Use a `per` in the same dimension as the line's `unit`, e.g. `per: { quantity: 1, unit: Unit.kg }` for a quantity in kg |

## `CatalogUnavailable`

| | |
|---|---|
| Fields | `reason: "failed" \| "invalid"`, `id?`, `cause?` |
| When | `failed`: the catalog lookup threw or rejected. `invalid`: a row did not decode as `Catalog.Item` (`id` is the row). **Never a zero price**: the order is not priced |
| Do | `failed`: check the source (database, network) and retry. `invalid`: map your rows to `Catalog.Item` (money is `bigint`, ids and names are strings) |

## `SourceUnavailable`

| | |
|---|---|
| Fields | `source: "rules" \| "taxes" \| "catalog" \| "fx"`, `cause?` |
| When | A loader you provided (`Rules.make`, `Taxes.make`, `FxRates.Source.rate`) could not answer. A catalog source still fails `CatalogUnavailable` |
| Do | Check the source (database, network) and retry. The order was not priced |

`Order.check` fails with it too: a source that is down is not an input problem.

## `RuleConflict`

| | |
|---|---|
| Fields | `rules: string[]`, `lineId?` |
| When | Two discounts that cannot combine have the same priority and apply to the same line |
| Do | Give one a higher `priority`, or list the other's class in its `combinesWith` ([Rules](05-rules.md#-combining)) |

## `FxRateMissing`

| | |
|---|---|
| Fields | `from`, `to`, `path` |
| When | A price in another currency, or a report currency, needs a rate the `FxRates` service does not have. The default has none |
| Do | Provide `Fx.fixed({ base, rates })` or `Fx.layer(source)`. If the source is down, retry |

## Issues from `Order.check`

`Order.check` does not fail on these: it returns them as `Checked.issues` with `ok: false`. They are the `InvalidInput` issues plus the other order failures, as issue codes:

| Code | The failure it stands for | Do |
|---|---|---|
| `rule.conflict` | [`RuleConflict`](#ruleconflict) | Give one rule a higher `priority`, or `combinesWith` |
| `unit.mismatch` | [`UnitMismatch`](#unitmismatch) | A `per` in the same dimension as the line's `unit` |
| `fx.rateMissing` | [`FxRateMissing`](#fxratemissing) | Provide the rate |

`TaxesNotConfigured` and [`SourceUnavailable`](#sourceunavailable) still fail `check`.

## `RefundExceeded`

| | |
|---|---|
| Fields | `what: "quantity" \| "amount"`, `path`, `requested`, `available` (`bigint`s) |
| When | A refund asks for more than is left of the original, counting `previous` refunds |
| Do | Request at most `available` |

## 🔤 Issue codes

Every `InvalidInput` issue has a stable `code`. Codes are grouped by what you change.

### Shape and counts

| Code | When | Fix |
|---|---|---|
| `input.invalid` | The input does not match `Order.Input` (a `number` for money, a missing field) | Money is `bigint`, counts are integers |
| `count.notInteger` | A quantity, rate or count is not a safe integer | Quantities are unit steps (1.25 kg is `1250` with `Unit.kg`); percent is basis points (12.5% is `1250`) |
| `count.notPositive` | A quantity is 0 or negative | Remove the line instead of selling zero or negative |
| `amount.notBigint` | Money is not a `bigint` | Write `2850n`, not `28.50` |
| `amount.invalid` | `Money.parse`: not a plain decimal (NaN, exponent, grouping, blank) | Digits with an optional fraction, e.g. `"28.50"` |
| `amount.imprecise` | `Money.parse`: more decimals than the currency has | Round first, or price below one minor unit with `per` |
| `lines.empty` | No lines in a checkout | Add a line, or `mode: "preview"` |
| `line.duplicateId` | Two lines share an id | Give each line its own id |

### Prices and units

| Code | When | Fix |
|---|---|---|
| `price.required` | An ad hoc or open-price line has no `unitPrice` | Set `unitPrice: 2850n`, or sell a catalog item |
| `price.negative` | A negative unit price | Use a `Discount` for money off |
| `price.empty` | `unitPrice: {}`: a per-currency price lists no currency | Write `{ SAR: 2800n }` or a plain `bigint` |
| `per.notPositive` | `per.quantity` is 0 or negative | Use 1 or more |
| `unit.invalid` | A unit with a bad factor or precision (precision 0 to 9, factor above 0) | Build units with `Unit.make({ code, dimension, precision, factor })` |
| `unit.locked` | A catalog line sets its own `unit` | Remove the line's unit |
| `price.locked` | A catalog line sets `unitPrice` or `per` | Remove it, or use `priceOverride` where the channel allows |

### Tax

| Code | When | Fix |
|---|---|---|
| `tax.category` | A category other than `S`, `Z`, `E`, `O` | Use one of the four |
| `tax.negativeRate` | A negative `bps` | Use 0 or more |
| `tax.rateMismatch` | `S` with 0 bps, or `Z`/`E`/`O` with a rate | `Tax.vat({ bps })` for taxable; `Tax.zero()`, `Tax.exempt()`, `Tax.outOfScope()` for 0% |

### Discounts and charges

| Code | When | Fix |
|---|---|---|
| `discount.percentRange` | A discount over 10000 bps (100%) or negative | At most 10000 |
| `discount.negative` | A negative fixed discount | A negative discount is a surcharge: use a `Charge` |
| `charge.negative` | A negative charge | A negative charge is an allowance: use a `Discount` |
| `adjustment.basisMissing` | A fixed amount without `basis` | `"exclusive"` (net) or `"inclusive"` (gross) |
| `adjustment.capNeedsNetBasis` | `maxNet` on a gross-basis amount | Use `basis: "exclusive"` with a cap |
| `adjustment.boundsInvalid` | Negative `minNet`/`maxNet`, or `minNet` above `maxNet` | Fix the bounds |
| `adjustment.duplicateId` | Two discounts or two charges share an id in one list | Ids are unique within a list |
| `adjustment.unknownLine` | `eligible` names a line that is not on the order | List ids of lines on this order |
| `adjustment.duplicateLine` | `eligible` lists a line twice | List each once |
| `charge.baseUnknown` | A bad `of` (or `afterItemCharges` on a line charge) | Use a base from the table in [Orders](03-orders.md#-charges) |
| `charge.taxMissing` | An order charge without `tax` | `Tax.vat(...)`, `Tax.exempt()`, ... or `"proportional"` |
| `charge.proportionalNoBase` | A `"proportional"` order charge whose eligible lines are worth nothing (free items, 100% discount, empty preview): there is no tax class to give it | Give the charge an explicit `tax`, or leave it off the order |
| `payable.negative` | An approved `payableRounding` (or prepaid amount) would take the payable below zero | Reduce the rounding; a sale cannot pay out |
| `charge.inclusiveProportional` | A gross amount with `tax: "proportional"` | Use `basis: "exclusive"` or one tax class |

### Settlement

| Code | When | Fix |
|---|---|---|
| `prepaid.negative` | A negative `prepaid` | 0 or more |
| `prepaid.exceedsTotal` | `prepaid` above the tax-inclusive total | Prepay at most the total |
| `rounding.unapproved` | A nonzero `payableRounding` without `approved: true` | Approve it once tax and accounting agree |
| `rounding.increment` | `cashRounding.increment` is 0 or less | e.g. `5n` for 0.05 |
| `tip.invalid` | A negative tip, or a non-integer `bps` | `{ amount: 500n }` or `{ bps: 1000, of: "afterTax" }` |

### Currencies and FX

| Code | When | Fix |
|---|---|---|
| `currency.unknown` | A currency code that is not ISO 4217 or registered | Use `"SAR"`, or `Currency.make` plus `Currencies.layer` |
| `fx.rateInvalid` | A rate that is not a positive integer ratio, or a negative fee | `{ from: 100, to: 375 }`; fee in bps, 0 or more |

### Catalog

| Code | When | Fix |
|---|---|---|
| `item.unknown` | The id is not in the catalog (the message suggests a near match) | Use an id from the merchant's catalog |
| `item.unavailable` | The item has `available: false` | Remove the line, or mark the item available |
| `variant.unknown` | The variant is missing or wrong (required when the item has several) | Set `item.variant` to one of the item's variant ids |
| `price.missing` | No variant price for this currency, channel or group | Add a matching entry to the variant's `prices` |
| `price.overrideNotAllowed` | An override on a channel that is not allowed, without a channel, or without a reason | Allow the channel in `Pricing.Options.priceOverrides.channels`, or set `reason` |
| `modifier.unknown` | The option is not on the item | Use an option id from the item's modifier lists, or an ad hoc `{ name, unitPrice }` |
| `modifier.count` | The selection is outside the list's `min`/`max` | Select a quantity within the list's bounds |
| `modifier.duplicate` | Two ad hoc modifiers share an `id`, or one reuses a catalog option's id | Give each ad hoc modifier its own id; list a repeated option once with its total quantity |

### Rules

| Code | When | Fix |
|---|---|---|
| `rule.kindMissing` | A rule row has no `kind` | Build rules with `Discount.*` / `Charge.*`, which set it |
| `rule.duplicateId` | Two rules share an id | Rule ids are unique |
| `ref.unknown` | `apply` or `block` names a rule that is not in `Rules` | The fix suggests the nearest id, or says no rules are provided |
| `options.timeZone` | `Pricing.Options.timeZone` is not an IANA zone | e.g. `"Asia/Riyadh"` |

### Refunds and splits

| Code | When | Fix |
|---|---|---|
| `refund.empty` | `lines: []` | List at least one line, or refund an amount |
| `refund.unknownLine` | A line id that is not on the order | Use an id from `priced.lines` |
| `refund.duplicateLine` | A line listed twice | List each once, with its total quantity |
| `refund.amountInvalid` | A flat amount that is not a `bigint` above 0 | `2000n` for 20.00 |
| `refund.foreign` | A `previous` refund belongs to another order | Pass only refunds of this same priced order |
| `split.waysInvalid` | `ways` is not a whole number of 1 or more, or `byLines: []` | Use a whole number of 1 or more |
| `split.amountInvalid` | An empty list, or a negative or non-`bigint` share | `[3000n, 7000n]` |
| `split.amountsMismatch` | The shares do not add up to the payable | The fix gives the payable |
| `split.unknownLine` | A line id that is not on the order | Use ids from `priced.lines` |
| `split.duplicateLine` | A line is on two payers | One payer per line |
| `split.unassignedLine` | A line has no payer | Every line goes to one payer |

## 🧮 My total is off by one halala

Almost always one of three things, and none is a bug.

| Symptom | Cause | What to do |
|---|---|---|
| An inclusive price of 28.00 × 2 gives 56.01 | The price is backed out to net, rounded once, and VAT is computed on that net: 56.00 ÷ 1.15 = 48.70, 48.70 × 15% = 7.31 ([Taxes](04-taxes.md#-inclusive-and-exclusive-prices)) | Send `quotedPayable` to catch it, choose prices that round-trip, or back out per bucket with `inclusiveBackOut: "bucket"` ([Taxes](04-taxes.md#-backing-out-per-bucket-inclusivebackout)) |
| The sum of `lineVat` is not `totals.vat` | `lineVat` is each line rounded alone; `totals.vat` is one rounding per bucket ([Taxes](04-taxes.md#-line-vat-vs-attributed-vat)) | Show `attributedVat` on receipts; use the bucket total for the document |
| `quote.difference` is not 0 | The customer was shown another number than the one priced now | Re-quote and get acceptance. Never auto-fill `payableRounding` to hide it |

Also check: a discount in `inclusive` basis (gross) versus `exclusive`; a percentage charge base (`of`); and whether the order was priced at another instant (`pricedAt`) so a different rule applied.

Next: [Advanced](12-advanced.md)
