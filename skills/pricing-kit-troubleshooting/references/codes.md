# Issue codes by cause

Every `InvalidInput` issue is `{ code, path, message, fix }`. This page groups the codes by what you change. Source: `src/Errors.ts` and the `issue("...")` calls in `src/Engine.ts`, `src/Money.ts`, `src/Currency.ts`, `src/Order/`, `src/internal/CatalogResolve.ts`, `src/internal/Fx.ts` and `src/internal/RuleResolver.ts`. The full table with "when" is in `docs/11-errors.md`.

All issues are reported together: fix the whole list, then retry.

## The input shape

| Code | Cause | Change |
|---|---|---|
| `input.invalid` | The input does not match `Order.Input` | Money is `bigint`, counts are integers; the message names the field |
| `lines.empty` | No lines | Add a line, or `mode: "preview"` |
| `line.duplicateId` | Two lines share an id | Unique `id` per line |

## Quantities, units and prices

| Code | Cause | Change |
|---|---|---|
| `count.notInteger` | A quantity, rate or count is not a safe integer | Unit steps (1.25 kg is `1250` with `Unit.kg`); basis points (12.5% is `1250`) |
| `count.notPositive` | A quantity of 0 or less (also modifiers, refunds) | Remove the line |
| `amount.notBigint` | Money is a `number` or string | `2850n` |
| `price.required` | An ad hoc or open-price line has no `unitPrice` | Set it |
| `price.negative` | A negative unit price | Use a `Discount` |
| `price.empty` | `unitPrice: {}` | `{ SAR: 2800n }` |
| `per.notPositive` | `per.quantity` of 0 or less | 1 or more |
| `unit.invalid` | A unit with a bad factor (above 0) or precision (0 to 9) | `Unit.make({ code, dimension, precision, factor })` |
| `UnitMismatch` (tag) | A price base in another dimension | `per` in the line unit's dimension |

## Decimal strings (`Money.parse`)

| Code | Cause | Change |
|---|---|---|
| `amount.invalid` | NaN, exponent, grouping, blank | Digits with an optional fraction |
| `amount.imprecise` | More decimals than the currency | Round first, or `per` |

## Tax

| Code | Cause | Change |
|---|---|---|
| `tax.category` | Not `S`, `Z`, `E`, `O` | One of the four |
| `tax.negativeRate` | Negative `bps` | 0 or more |
| `tax.rateMismatch` | `S` at 0, or `Z`/`E`/`O` above 0 | `Tax.vat({ bps })` for taxable; `Tax.zero()`, `.exempt()`, `.outOfScope()` for 0% |
| `TaxesNotConfigured` (tag) | No tax set | `Preset.Ksa`, `Taxes.layer`, `Taxes.make`, `Taxes.none` |

## Discounts and charges

| Code | Cause | Change |
|---|---|---|
| `discount.percentRange` | Over 10000 bps, or negative | At most 10000 |
| `discount.negative`, `charge.negative` | A negative amount | A negative discount is a `Charge`; a negative charge is a `Discount` |
| `adjustment.basisMissing` | A fixed amount has no `basis` | `"exclusive"` or `"inclusive"` |
| `adjustment.capNeedsNetBasis` | `maxNet` on a gross amount | `basis: "exclusive"` |
| `adjustment.boundsInvalid` | Negative bound, or `minNet` above `maxNet` | Fix the bounds |
| `adjustment.duplicateId` | Two in one list share an id | Unique ids per list |
| `adjustment.unknownLine`, `adjustment.duplicateLine` | `eligible` names an unknown line, or lists one twice | Ids of lines on this order, once each |
| `charge.baseUnknown` | A bad `of` | `afterDiscounts`, `beforeDiscounts`, `afterCharges`; `afterItemCharges` on order charges only |
| `levy.rate` | A levy at 0 or below | `bps` above 0; leave a 0% levy off |
| `levy.basis` | A basis that is not `"additive"` or `"inclusive"` | `Levy.additive(...)` or `Levy.inclusive(...)` |
| `levy.duplicate` | The same `id` and `bps` twice in one `levies` list | List each levy once |
| `levy.itemCharge` | `levies` on an item (line) charge | Put the levy on the line, or make the charge an order charge |
| `charge.taxMissing` | An order charge with no `tax` | `Tax.vat(...)`, `Tax.exempt()`, ... or `"proportional"` |
| `charge.proportionalNoBase` | A `"proportional"` order charge on lines worth nothing | Set an explicit `tax` on the charge |
| `payable.negative` | The payable would go below zero | Reduce `payableRounding` |
| `charge.inclusiveProportional` | A gross amount with `"proportional"` | `basis: "exclusive"` or one tax class |

## Settlement

| Code | Cause | Change |
|---|---|---|
| `prepaid.negative`, `prepaid.exceedsTotal` | Prepaid below 0 or above the tax-inclusive total | Within 0 and `taxInclusive` |
| `rounding.unapproved` | `payableRounding` nonzero, not approved | `approved: true`, once accounting agrees |
| `rounding.increment` | `cashRounding.increment` of 0 or less | `5n` for 0.05 |
| `tip.invalid` | A negative or non-integer tip | `{ amount: 500n }` or `{ bps: 1000, of: "afterTax" }` |

## Currencies and FX

| Code | Cause | Change |
|---|---|---|
| `currency.unknown` | A code that is not ISO 4217 or registered | `"SAR"`, or `Currency.make` + `Currencies.layer` |
| `fx.rateInvalid` | A non-positive or non-integer ratio, or a negative fee | `{ from: 100, to: 375 }` |
| `FxRateMissing` (tag) | No rate for a price or report currency | `Fx.fixed(...)` or `Fx.layer(source)` |

## Catalog

| Code | Cause | Change |
|---|---|---|
| `item.unknown` | The id is not in the catalog (the message suggests one) | A catalog id |
| `item.unavailable` | `available: false` | Remove the line, or enable the item |
| `variant.unknown` | No variant, or the wrong one | `item.variant` from the item's variants (optional with exactly one) |
| `price.missing` | No variant price for this currency, channel or group | Add a matching `prices` entry |
| `price.locked` | A catalog line sets `unitPrice` or `per` | Remove it, or use `priceOverride` |
| `unit.locked` | A catalog line sets `unit` | Remove it |
| `price.overrideNotAllowed` | Override on a channel not allowed, with no channel, or without a reason | `Pricing.Options.priceOverrides.channels`, `reason` |
| `modifier.unknown` | The option is not on the item (the message suggests one) | An option id, or an ad hoc `{ name, unitPrice }` |
| `modifier.count` | Outside the list's `min`/`max` | Select within the bounds |
| `modifier.duplicate` | An ad hoc modifier id used twice, or equal to a catalog option id | Unique ids; one entry per option with its total quantity |
| `CatalogUnavailable` (tag) | `failed`: lookup error. `invalid`: a row does not decode | Retry; fix the row (`id` says which) |

## Rules

| Code | Cause | Change |
|---|---|---|
| `rule.kindMissing` | A rule row has no `kind` | Build with `Discount.*` / `Charge.*`, or add `kind` |
| `rule.duplicateId` | Two rules share an id | Unique ids |
| `ref.unknown` | `apply` / `block` names a rule not in `Rules` | The fix suggests the nearest id |
| `options.timeZone` | Not an IANA zone | `"Asia/Riyadh"` |
| `RuleConflict` (tag) | Same priority, cannot combine | `priority`, or `combinesWith` |
| `rule.conflict`, `unit.mismatch`, `fx.rateMissing` | `Order.check` reports `RuleConflict`, `UnitMismatch`, `FxRateMissing` as issues (`ok: false`) | As the tag of the same name |
| `SourceUnavailable` (tag) | A loader (`source`: `rules`, `taxes`, `catalog`, `fx`) could not answer | Check the source and retry; the order was not priced |

## Refunds and splits

| Code | Cause | Change |
|---|---|---|
| `refund.empty` | `lines: []` | At least one line, or an amount |
| `refund.unknownLine`, `refund.duplicateLine` | Unknown or repeated line id | Ids from `priced.lines`, once each |
| `refund.amountInvalid` | Not a `bigint` above 0 | `2000n` |
| `refund.foreign` | A `previous` refund is of another order | Only refunds of this order |
| `RefundExceeded` (tag) | More than is left (`what`: `quantity` steps or `amount` minor units) | At most `available` |
| `split.waysInvalid` | `ways` below 1 or not whole; `byLines: []` | A whole number of 1 or more |
| `split.amountInvalid` | Empty, negative or non-`bigint` shares | `[3000n, 7000n]` |
| `split.amountsMismatch` | The shares do not add up to the payable | The fix gives the payable |
| `split.unknownLine`, `split.duplicateLine`, `split.unassignedLine` | Unknown, twice, or no payer | Every line on exactly one payer |

## Not an issue code

| Symptom | See |
|---|---|
| Off by one halala | `SKILL.md` section 2, and `docs/04-taxes.md` |
| A rule did not apply | `SKILL.md` section 3 and `priced.explain` |
