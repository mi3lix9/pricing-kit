# Taxes

```ts
import { Effect } from "effect"
import { Currency, Order, Preset, Tax, Taxes } from "pricing-kit"

declare const input: Order.Input

// KSA: prices include 15% VAT
Order.price(input).pipe(Effect.provide(Preset.Ksa))

// your own set, exclusive prices
Order.price(input).pipe(Effect.provide(Taxes.layer([Tax.vat({ bps: 1500 })])))
```

## 🧾 Categories

A `Tax` is a category and a rate in basis points. The categories are the UBL / ZATCA ones:

| Category | Constructor | Rate | Meaning |
|---|---|---|---|
| `S` | `Tax.vat({ bps: 1500 })` | above 0 | Standard-rated |
| `Z` | `Tax.zero(code?)` | 0 | Zero-rated |
| `E` | `Tax.exempt(code?)` | 0 | Exempt |
| `O` | `Tax.outOfScope(code?)` | 0 | Outside the scope of the tax |

`code` is the exemption or reason code (`"VATEX-SA-35"`) for `Z`, `E` and `O`. It is carried to the result; pricing-kit does not validate it.

Zero-rated, exempt and outside-scope never merge, even though all three are 0%. Each (category, rate) pair is its own bucket in `priced.taxes`, and the buckets are ordered by category then rate. A standard rate of 0, a nonzero rate on `Z`, `E` or `O`, a negative rate and an unknown category all fail (`tax.rateMismatch`, `tax.negativeRate`, `tax.category`).

## 🧰 The `Taxes` service

Taxes are policy, so they live in the context. They have **no safe default**: pricing without a tax set fails `TaxesNotConfigured` rather than silently changing money.

| Layer | Meaning |
|---|---|
| `Preset.Ksa` | VAT 15%, prices include tax, `Asia/Riyadh`, half-up |
| `Preset.ksa(patch)` | The same, with a deep patch over its options |
| `Preset.Generic` | Default options, no taxes: every line without a `tax` is `O` at 0% |
| `Taxes.layer([...])` | One tax set for every order |
| `Taxes.none` | Price without taxes, on purpose |
| `Taxes.make(load)` | A loader that runs for every order: one layer serves every merchant |
| `Taxes.cached({ timeToLive })(layer)` | Cache a loader per merchant, channel and customer groups |
| `Taxes.withTaxes(taxes)` / `Taxes.with` | One effect with another tax set |

A line without its own `tax` gets the standard-rated (`S`) entry of the set; if there is none, the first entry; if the set is empty, `O`.

```ts
import { Effect } from "effect"
import { Tax, Taxes } from "pricing-kit"

// one layer, every branch
export const branchTaxes = Taxes.make((query) =>
  Effect.succeed(query.merchant === "uae-branch" ? [Tax.vat({ bps: 500 })] : [Tax.vat({ bps: 1500 })])
)
```

A loader gets `{ merchant, channel, customer, at }` and returns the tax set. When it cannot answer, fail `SourceUnavailable({ source: "taxes" })`: the order is not priced and the caller can retry. A loader runs only while `Taxes` is unconfigured, so a fixed `Taxes.layer` wins over it. `Taxes.cached` keys on merchant, channel and customer groups, never on `at` or the customer id: a loader that depends on those must not be cached.

## 💸 Inclusive and exclusive prices

`Pricing.Options.pricesIncludeTax` is the default for every line (`false` by default, `true` in `Preset.Ksa`). A line says otherwise with `priceIncludesTax`.

| Price | What the engine does |
|---|---|
| Exclusive | `merchandiseNet = round(quantity × price)` |
| Inclusive | `merchandiseNet = round(quantity × price ÷ (1 + rate))`: backed out once, at line level |

VAT is then computed on the net. So an inclusive price round-trips only when the arithmetic allows it:

| Gross price | Net | VAT | Total |
|---|---:|---:|---:|
| 1 × 115.00 | 100.00 | 15.00 | 115.00 |
| 1 × 100.00 | 86.96 | 13.04 | 100.00 |
| 2 × 28.00 | 48.70 | 7.31 | **56.01** |

The last row is not a bug: 56.00 ÷ 1.15 = 48.6957 → 48.70, and 48.70 × 15% = 7.305 → 7.31. The sticker price and the VAT-on-net rule cannot both hold to the halala. Use `quotedPayable` to catch it ([Orders](03-orders.md#quote-protection)), or sell the unit price that gives the total you want. See [Errors](11-errors.md#-my-total-is-off-by-one-halala).

### Prices that include VAT

At 15% some gross prices have **no 2-decimal net** whose bucket VAT lands exactly on the gross. 2 × 28.00 is one: the payable is 56.01, not 56.00. To charge exactly 56.00, say so in the order, and have tax and accounting approve it:

```ts
import { Effect } from "effect"
import { Currency, Order, Preset } from "pricing-kit"

export const priced = Order.price({
  currency: Currency.SAR,
  lines: [{ id: "l1", quantity: 2, unitPrice: 2800n }],
  payableRounding: { amount: -1n, approved: true }, // 56.01 → 56.00; without `approved`: rounding.unapproved
  quotedPayable: 5600n // what the customer was shown
}).pipe(Effect.provide(Preset.Ksa))
```

| | Without `payableRounding` | With `-1n`, approved |
|---|---:|---:|
| `taxExclusive` | 48.70 | 48.70 |
| `vat` | 7.31 | 7.31 |
| `taxInclusive` | 56.01 | 56.01 |
| `payable` | 56.01 | **56.00** |
| `quote` | `{ quotedPayable: 5600n, difference: 1n, canCapture: false }` | `{ quotedPayable: 5600n, difference: 0n, canCapture: true }` |

The tax figures never change: only the payable does. `payableRounding` is **on the invoice** as BT-114 ([fatoora-kit integration](15-fatoora.md)). For a cash payment, `cashRounding` (`{ increment: 5n, mode: "down" }`) also reaches 56.00, but stays off the invoice. `quote` never fixes a mismatch silently: with `canCapture: false`, do not charge the quoted amount.

## 🧺 Backing out per bucket: `inclusiveBackOut`

By default each line, charge and discount is backed out on its own (`"line"`), and VAT is computed on the sum. That is exact per line but can miss the menu total by several halalas on a basket. `inclusiveBackOut: "bucket"` backs out the **gross of a whole bucket** once, the way a ZATCA invoice is built:

```ts
import { Effect } from "effect"
import { Currency, Order, Preset } from "pricing-kit"

export const priced = Order.price({
  currency: Currency.SAR,
  lines: [{ id: "a", quantity: 1, unitPrice: 4500n }, { id: "b", quantity: 1, unitPrice: 600n }, { id: "c", quantity: 1, unitPrice: 700n }]
}).pipe(Effect.provide(Preset.ksa({ inclusiveBackOut: "bucket" })))
// taxExclusive 5043n, vat 756n, taxInclusive 5799n (gross 5800n)
```

Enable it with `Preset.ksa({ inclusiveBackOut: "bucket" })`, `Pricing.layer({ inclusiveBackOut: "bucket" })` or `Pricing.withOptions({ inclusiveBackOut: "bucket" })` for one call. Absent or `"line"` is the default: nothing changes, and neither does any `hash`.

| | `"line"` (default) | `"bucket"` |
|---|---|---|
| Back-out | `round(gross ÷ (1 + rate))` per line, charge and discount | once per bucket |
| VAT | `round(Σ nets × rate)` | `round(bucket net × rate)`: the same, on the bucket net |
| Line nets | each rounded alone | the bucket net spread over the lines by largest remainder (ties to the lowest id) |
| Choose it when | prices are exclusive, or each line stands alone | an invoice must match the menu total as closely as ZATCA's rounding allows |

**The rule.** A bucket is the lines that share a (category, rate, exemption code) and the same inclusive levies. Its net is the integer net whose `net + round(net × rate)` is closest to the bucket's gross; on a tie the lower total wins. Zero-rated, exempt and out-of-scope lines (rate 0) keep their gross as net.

| Gross | Per line | Bucket |
|---|---|---|
| 1 × 33.00 | net 28.70, VAT 4.31, total 33.01 | net 28.69, VAT 4.30, total **32.99** |
| 45.00 + 6.00 + 7.00 | net 50.44, VAT 7.57, total 58.01 | net 50.43, VAT 7.56, total **57.99** |
| 2 × 28.00 | net 48.70, VAT 7.31, total 56.01 | net 48.69, VAT 7.30, total **55.99** |

A gross has no exact net whenever neither candidate lands on it, as in the table. The gap is **never hidden**: `quote` shows it before you capture, and an approved `payableRounding` closes it on the invoice ([Orders](03-orders.md#quote-protection)).

**Discounts and charges** follow the gross until the back-out:

- Item and order discounts and item charges work on the line's gross: percentages take their share of it, `basis: "inclusive"` amounts are subtracted or added as they are, and `basis: "exclusive"` amounts and `maxNet` / `minNet` caps are grossed up by the line's rate.
- A line's discount, charge and merchandise nets are its share of the bucket net, split in proportion to their gross (`rounding.discount`, `rounding.price`); merchandise takes the remainder, so `merchandiseNet − itemDiscountNet + itemChargeNet = invoiceNet` always holds.
- **Order charges** are net amounts: they are added to their bucket after the back-out, like document charges. A percentage order charge is a percentage of the net.
- An order discount takes its share from the lines' gross, then the bucket is backed out. Keep an order discount's `eligible` lines to one price basis: a discount over inclusive and exclusive-priced lines mixes gross and net weights.

**Levies.** VAT and inclusive levies are backed out together (net = gross ÷ (1 + VAT + levies), as above), per bucket of the same levies. Each is rounded on its own bucket, so a levy that spans several VAT buckets can leave a halala of gap: it shows in `quote`, like any other.

Only lines whose price includes VAT are affected. Refunds and splits read the frozen result, so every bucket is conserved exactly as before ([Refunds and splits](08-refunds-and-splits.md)).

## 🪣 VAT per bucket

VAT is rounded **once per (category, rate) bucket**, on the sum of the bucket's net: lines, minus document allowances of that class, plus document charges of that class.

```text
bucket.net = Σ invoiceNet of its lines − its document discounts + its document charges
bucket.vat = round(bucket.net × rate)        // rounding.tax
totals.vat = Σ bucket.vat
```

Never the sum of rounded line VAT: that over- or under-states.

## 🧮 Line VAT vs attributed VAT

Each priced line carries two VAT figures, for two different jobs:

| Field | What | Use it for |
|---|---|---|
| `lineVat` | VAT of the line's `invoiceNet`, rounded on its own | An invoice line (XML line VAT) |
| `attributedVat` | The line's share of the **bucket** VAT, by largest remainder | A customer receipt that adds up to the total |

Two lines of 0.10 net at 15%:

| | Line a | Line b | Sum |
|---|---:|---:|---:|
| `lineVat` (0.015 each, rounded) | 0.02 | 0.02 | 0.04 |
| `attributedVat` (bucket 0.20 × 15% = 0.03) | 0.02 | 0.01 | **0.03** |
| `totals.vat` | | | **0.03** |

`totals.vat` is always the bucket figure. The sum of `lineVat` can differ from it: that is expected, and it is why the document total comes from the buckets, not from the lines. `attributedVat` always sums to `totals.vat`, so use it for anything a customer adds up.

Order charges carry `attributedVat` too (`documentCharges[i].attributedVat`).

## 🏷️ Charges and discounts across categories

| Case | Result |
|---|---|
| Order charge with its own `tax` | Its own bucket |
| Order charge with `tax: "proportional"` | Split over the items' tax classes by their net |
| Order discount over mixed categories | One document discount per class, allocated by each line's net |
| Gross-basis discount | Converted to net by each class's rate |
| `eligible` limited to taxable lines | Zero-rated lines are untouched |

A service fee that is a separate supply with its own tax is `tax: Tax.vat(...)`; one classified as additional consideration for the goods is `"proportional"`. Which one applies to your business is a tax question, not a pricing one.

## 🏛️ More than one tax: levies

VAT is the line's `tax`. Any other tax stacked on it (municipality, tourism, a service levy) is a **levy**: an ordered list on the line, or on an order charge. Levies have their own buckets and never touch the VAT breakdown.

```ts
import { Levy } from "pricing-kit"

Order.price({
  currency: Currency.SAR,
  lines: [{ id: "a", quantity: 1, unitPrice: 10000n, levies: [Levy.additive({ id: "muni", bps: 500 })] }]
})
// totals: taxExclusive 10000, vat 1500, levy 500, taxInclusive 12000
// priced.levies: [{ id: "muni", bps: 500, net: 10000n, amount: 500n }]
```

| | |
|---|---|
| `Levy.additive({ id, bps, name? })` | Added on top of the net |
| `Levy.inclusive({ id, bps, name? })` | Already in the price: backed out of it together with an inclusive VAT |
| `levies: [...]` on a line | That line's levies (`[]` for none) |
| `levies: [...]` on an order charge | Taxes the charge's net. With `tax: "proportional"` they tax the whole charge. Not allowed on an item charge (`levy.itemCharge`) |
| `Taxes.layer(taxes, levies)` | Levies for every line their `on` / `exclude` matcher accepts (default: all lines), unless the line sets `levies` |

**The math.** A line's net is `price / (1 + Σ inclusive rates)`: the inclusive rates are VAT (when the price includes it) and every inclusive levy, taken together. A levy's amount is `round(bucket net × bps)` (`rounding.tax`, once per bucket, shares attributed by largest remainder like VAT). The base is the line's `effectiveNet` (after item and order discounts, with item charges) or the charge's net.

**No compounding.** Each tax applies to its own base, the net. VAT is not charged on a levy, a levy is not charged on VAT or on another levy. This is how the old Jaicome calculator worked.

**Gross-basis amounts** (`basis: "inclusive"` on a discount or charge) contain VAT and every levy of the line, so `1200n` at 15% + 5% is `1000n` of net.

**Totals.** `totals.levy` is the sum of all buckets and is present only when there are levies; `taxInclusive = taxExclusive + vat + levy`. `totals.vat` is VAT only. Lines carry `levies: [{ id, bps, amount }]` (their share of each bucket, inside `attributedGross`), and so do `documentCharges`. A report currency converts each bucket once (`fx.reports[].levy`).

**An order without levies prices exactly as before**: no levy field appears anywhere in the result, and the `hash` is unchanged.

| Rule | |
|---|---|
| `bps` | An integer above 0 |
| Same `id` and `bps` | One bucket. Listing one twice on a line fails `levy.duplicate` |
| `Taxes.make` loaders | Return VAT only. Use `Taxes.layer(taxes, levies)` or per-line `levies` |

Refunds return each levy bucket with its goods and fees (`refund.levies`, `lines[].levies`, `cumulative.levy`); a full reversal returns every bucket exactly. A split divides the `payable`, which includes levies. ZATCA invoices do not carry levies: see [fatoora-kit integration](15-fatoora.md#-levies).

## ⚙️ Pricing options

```ts
import { Pricing } from "pricing-kit"

Pricing.layer({ pricesIncludeTax: true, timeZone: "Asia/Riyadh", rounding: { tax: "half-even" } })
```

| Option | Default | |
|---|---|---|
| `pricesIncludeTax` | `false` | Whether a line's `unitPrice` includes tax when the line does not say |
| `timeZone` | `"UTC"` | IANA zone for rule `hours` |
| `rounding` | `half-from-zero` ×3 | `price`, `tax`, `discount` modes |
| `inclusiveBackOut` | `"line"` | `"line"` or `"bucket"`: how an inclusive price is backed out to net ([above](#-backing-out-per-bucket-inclusivebackout)) |
| `priceOverrides` | none | `{ channels, requireReason }` ([Catalog](06-catalog.md#-price-overrides)) |

| Where | How |
|---|---|
| App-wide | `Pricing.layer(patch)`, or `Preset.ksa(patch)` to patch the preset |
| One call | `effect.pipe(Pricing.withOptions(patch))` |

A patch is a deep merge: `{ rounding: { tax: "half-even" } }` keeps `price` and `discount`. Do not `Layer.mergeAll(Preset.Ksa, Pricing.layer(patch))`: that replaces the preset's options with defaults plus the patch. Use `Preset.ksa(patch)`.

Next: [Rules](05-rules.md)
