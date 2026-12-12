# pricing-kit API cheat sheet

Source of truth: `node_modules/pricing-kit/src/` (types and TSDoc). Effect functions return `Effect`; the Promise API mirrors `price`, `check`, `refund`, `split`.

## `Order`

| Name | Use |
|---|---|
| `Order.price(input)` | `Effect<Priced, PricingError>`. Reads `Pricing`, `Taxes`, `Rules`, `Catalog`, `FxRates`, `Currencies` and the `Clock` from the context |
| `Order.refund(priced, request)` | `Effect<Refund, InvalidInput \| RefundExceeded>`. `request`: `{ lines: [{ id, quantity }] }` or `{ amount }`, plus `previous?`, `fees?: "refund" \| "retain"` |
| `Order.split(priced, request)` | `Effect<Split, InvalidInput>`. `request`: `{ ways }`, `{ byLines: string[][] }` or `{ amounts: bigint[] }` |
| `Order.Input`, `Order.Line`, `Order.Priced`, `Order.Refund`, `Order.Split` | Schemas and types |

### `Order.Input`

`currency` (`Currency` or `"SAR"`), `lines`, `reportCurrencies?`, `merchant?`, `channel?`, `customer?: { id?, groups? }`, `at?: DateTime.Utc`, `mode?: "checkout" | "preview"`, `codes?`, `apply?`, `discounts?`, `charges?`, `prepaid?: bigint`, `payableRounding?: { amount, approved? }`, `quotedPayable?: bigint`, `cashRounding?: { increment, mode: "nearest" | "up" | "down", only? }`, `tip?: { amount } | { bps, of: "beforeTax" | "afterTax" }`, `payment?: { method }`.

### `Order.Line`

`id`, `name?`, `quantity` (integer steps), `unit?` (default `Unit.piece`), `unitPrice?` (`bigint` | `Money` | `{ SAR: bigint }`), `per?: { quantity, unit? }`, `tax?`, `levies?: Levy[]` (non-VAT taxes), `priceIncludesTax?`, `item?: { id, variant?, categories? }`, `tags?`, `relatedTo?`, `discounts?`, `charges?`, `modifiers?` (`{ option, quantity? }` or `{ id?, name, quantity?, unitPrice, included?, tax? }`), `priceOverride?: { unitPrice, reason?, by? }`, `apply?`, `block?`.

### `Priced`

`currency`, `merchant?`, `lines`, `documentDiscounts`, `documentCharges`, `taxes` (VAT buckets), `levies?` (non-VAT buckets `{ id, name?, bps, net, amount }`), `adjustments`, `totals`, `quote?`, `pricedAt?`, `available`, `explain`, `policy`, `fx?`, `hash`; methods `line(id)`, `discount(id)`, `charge(id)`.

`totals`: `lineNetTotal`, `documentDiscountNet`, `documentChargeNet`, `taxExclusive`, `vat`, `levy?` (only with levies; inside `taxInclusive`), `taxInclusive`, `prepaid`, `payableRounding`, `cashRounding`, `tip`, `payable`.

`lines[]`: `id`, `name?`, `quantity`, `unit`, `tax`, `merchandiseNet`, `itemDiscountNet`, `orderDiscountNet`, `itemChargeNet`, `invoiceNet`, `effectiveNet`, `lineVat`, `attributedVat`, `attributedGross`, `levies?` (`{ id, bps, amount }` shares), `relatedTo?`, `item?` (frozen catalog facts), `override?`.

## Policy

| Name | Use |
|---|---|
| `Preset.Ksa`, `Preset.ksa(patch)`, `Preset.Generic` | KSA VAT 15% inclusive; the same with a patch; no taxes |
| `Pricing.layer(patch)`, `Pricing.withOptions(patch)`, `Pricing.defaults`, `Pricing.merge(base, patch)` | Options: `timeZone`, `pricesIncludeTax`, `rounding: { price, tax, discount }`, `inclusiveBackOut: "line" | "bucket"` (default `"line"`), `priceOverrides: { channels, requireReason }` |
| `Taxes.layer(taxes, levies?)`, `Taxes.none`, `Taxes.make(load)`, `Taxes.cached({ timeToLive })(layer)`, `Taxes.with(taxes, levies?)` | Tax set (VAT), plus targeted non-VAT levies (a `make` loader returns VAT only) |
| `Rules.layer(rules)`, `Rules.layerEffect`, `Rules.make(load)`, `Rules.layerLoader(loader)`, `Rules.cached({ timeToLive })(loader)`, `Rules.with(rules)`, `Rules.none` | Rules |
| `Catalog.layer(items \| menu)`, `Catalog.make(load)`, `Catalog.layerEffect`, `Catalog.fromPromise(load)`, `Catalog.with(items)`, `Catalog.cached({ timeToLive })(layer)`, `Catalog.invalidate(merchant?)`, `Catalog.Menu` | Catalog |
| `Fx.fixed({ base, rates, fee?, rounding?, source? })`, `Fx.layer(source)` | FX rates (`rates: { USD: { from: 100, to: 375 } }`) |
| `Currencies.layer([custom])` | Register custom currencies for JSON codes |

## Data

| Name | Use |
|---|---|
| `Discount.percent({ id, bps, ... })`, `Discount.amount({ id, amount, basis, per?, ... })`, `Discount.perUnit({ id, amount, basis })` | Discounts. Options: `maxNet`, `eligible`, `name`, rule fields |
| `Charge.percent({ id, bps, of?, tax?, ... })`, `Charge.amount({ id, amount, basis, per?, tax?, ... })`, `Charge.perUnit` | Charges. `of`: `afterDiscounts` (default), `beforeDiscounts`, `afterItemCharges`, `afterCharges`. Options: `minNet`, `maxNet` |
| Rule fields | `on`, `exclude` (`Match`), `trigger` (`"automatic"` \| `"manual"` \| `{ code }`), `valid: { from?, until? }`, `hours: [{ days, from, until }]`, `conditions: { minSubtotal?, customerGroups?, channels? }`, `priority`, `combinesWith`, `stopAfter`, `stack` |
| `Match.all`, `items`, `variants` (`"item:variant"`), `categories`, `tags`, `any`, `every`, `not`, `Match.test(m, facts)` | Matchers |
| `Tax.vat({ bps })`, `Tax.zero(code?)`, `Tax.exempt(code?)`, `Tax.outOfScope(code?)` | Tax classes (`S`, `Z`, `E`, `O`) |
| `Levy.additive({ id, bps, name?, on?, exclude? })`, `Levy.inclusive(...)` | Non-VAT tax on a line (`levies`) or an order charge (`Charge.* ({ levies })`). Each on its own net, no compounding; `on`/`exclude` (`Match`) only on `Taxes.layer` |
| `Unit.piece`, `kg`, `g`, `l`, `ml`, `m`, `cm`, `h`, `min`, `Unit.make(...)`, `Unit.withPrecision(unit, n)` | Units |
| `Quantity.toDecimal(steps, unit)` | `1250` of `Unit.kg` to `"1.250"` |
| `Currency.SAR`, `USD`, ... (ISO 4217), `Currency.make({ code, exponent })`, `Currency.fromCode(code)` | Currencies |
| `Money.make(amount, currency)`, `Money.parse(text, currency)`, `Money.toDecimal(amount, currency)`, `Money.format(amount, currency, locale?)` | Decimal bridge |

## `Costing`

| Name | Use |
|---|---|
| `Costing.calculateRecipe(input)` | `RecipeResult`: ingredient costs, labour, `costPerPiece`, online fee, `suggestedPrice`, profit, margin, `issues`. Money fields are `Rational \| null` (major units) |
| `Costing.calculateStudio(input, policy)` | `StudioResult`: `costPlus`, `floorPreVat`, `basis`, `vat`, `suggestedShelf`, `chosen`, `issues` |
| `Costing.studioPolicyFor(currency, vatRate)`, `Costing.ingredientCost(i)`, `Costing.profitOutcome(q)` | Policy (`null` if unknown), one ingredient, loss / breakEven / profit |
| `Costing.toNumber(q)`, `Costing.toMinor(q, currency, mode)` | Display number; `bigint` minor units with a named rounding mode |
| `Costing.ONLINE_FEE_RATE`, `ONLINE_FEE_FIXED`, `MAX_MARGIN_PERCENT`, `STUDIO_WASTE_RATE` | Constants |

Inputs are decimal `number` or string; invalid ones are named in `issues`, never thrown.

## Promise (`pricing-kit/promise`)

`PricingClient.make({ layer })` returns `{ price, check, refund, split, dispose }` (and `Symbol.asyncDispose`). Each takes `{ signal }` last. One lazy `ManagedRuntime` per client.

## Testing (`pricing-kit/testing`)

`PricingTest.layer({ taxes?, options?, now? })`. `now` freezes the `Clock`.

## Advanced (`pricing-kit/advanced`)

`Engine.compute(input, { options, taxes, rules?, rates?, currencies?, catalog? })` returns `Result<Priced, PricingError>`. `Rational.make/int/add/sub/mul/div/cmp/round(r, mode)`, `Allocate.allocate(total, [{ id, weight }])`.

## Errors

`InvalidInput { issues }`, `TaxesNotConfigured`, `UnitMismatch { path, quantityUnit, priceUnit }`, `CatalogUnavailable { reason, id?, cause? }`, `SourceUnavailable { source, cause? }`, `RuleConflict { rules, lineId? }`, `FxRateMissing { from, to, path }`, `RefundExceeded { what, path, requested, available }`. `isPricingError(x)`. Every one has `message` and `fix`.

## Fatoora (`pricing-kit/fatoora`)

`Fatoora.simplified(priced, { number, ... })`, `Fatoora.standard(priced, { number, buyer, ... })`, `Fatoora.creditNote(refund, { priced, original, number, reason, ... })` (`original` is the invoice reference `{ number, uuid?, issueDate?, issueTime? }`), `Fatoora.totals(input)`. Fail `FatooraError`: `TotalsMismatch`, `ExemptionCodeInvalid`, `NotExpressible`. Z and E lines need a VATEX code; O defaults to `VATEX-SA-OOS`; a non-SAR order needs `rate`. An order with `levies` fails `NotExpressible` (invoice inputs carry VAT only).

`Order.check(input)` returns `Order.Checked { ok, issues, available, explain }`; the Promise twin is `pricing.check(input, { signal })`.
