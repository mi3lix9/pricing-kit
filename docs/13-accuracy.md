# Accuracy

Pricing money wrong by one halala is a bug in an invoice. pricing-kit proves its arithmetic four ways, and every check is exact: **no tolerances anywhere**.

| Proof | Size | What it pins |
|---|---|---|
| 🥇 Golden cases | 136 | Every line, document discount, document charge, tax bucket, allocation and total, against hand-worked values |
| 🧬 Property tests | 24 | The accounting invariants over generated carts |
| 🚫 Invalid-input fixtures | 36 | Each bad input maps to a stable issue code, or cannot be written at all |
| ↩️ Refund and split tests | IT-01..IT-06, PR-24 | Conservation across sequences of refunds |

## 🥇 The golden cases

`test/fixtures/checkout-golden.json` holds 136 cases of a fixed reference checkout profile (`SAR-VAT-CHECKOUT-REFERENCE-1`): SAR, VAT-exclusive pricing by default, standard 15% VAT, sequential item then order discounts, followed by non-compounding service charges on discounted merchandise. Gross inputs are marked. Each finalized monetary field is posted to the minor unit; fractions inside a field are not rounded early.

`test/fixtures/checkout-golden.md` is the readable index. Every case passes through both `Order.price` and the pure `Engine.compute`, and every field is compared with `toEqual`.

| Group | Cases | Covers |
|---|---:|---|
| A. Baseline and quantities | 16 | Quantity multiplies price, inclusive back-out, fractional and three-decimal quantities, price base, distinct lines |
| D. Item discounts | 20 | Percent, fixed net, fixed gross, per line and per unit, sequential order, caps, 100%, 99.99% |
| O. Order discounts | 16 | Allocation by largest remainder, eligibility, caps, zero-weight lines, sequential order |
| C. Charges | 26 | Item and order charges, bases (`of`), compounding, min and max, taxed or untaxed, after a 100% discount |
| V. VAT categories | 18 | `S`, `Z`, `E`, `O` kept apart, mixed baskets, gross discounts over mixed categories, proportional charges |
| R. Rounding and boundaries | 26 | Half-up VAT, bucket vs line VAT, sub-halala prices, allocation remainders, line-order independence |
| X. Cross-feature | 8 | Item and order discounts with charges, inclusive equivalents, weighted goods |
| P. Settlement | 6 | Prepaid, approved payable rounding, quote protection |

The rounding cases are the sharpest. R-02 (two 0.03 lines: bucket VAT 0.01, not 0.00), R-03 (two 0.10 lines: bucket VAT 0.03, not 0.04) and R-05 (3 × 0.335 is 1.01, not 3 × 0.34) fail any engine that rounds early or sums rounded line VAT.

## 🧬 The invariants

These hold for **every** valid order, in integer minor units:

```text
invoiceNet   = merchandiseNet − itemDiscountNet + itemChargeNet        (per line)
effectiveNet = invoiceNet − orderDiscountNet                           (per line)
Σ invoiceNet = lineNetTotal
lineNetTotal − documentDiscountNet + documentChargeNet = taxExclusive
bucket.vat   = round(bucket.net × rate)                                (never Σ rounded line VAT)
Σ bucket.vat = totals.vat
taxExclusive + vat = taxInclusive
taxInclusive − prepaid + payableRounding + cashRounding + tip = payable
Σ attributedVat (lines and charges) = totals.vat
```

## 🧪 The property tests

`test/property/properties.test.ts` runs PR-01 to PR-23 over generated carts (fast-check, fixed seed and 250 runs, so a failure is reproducible). The oracles are plain `bigint` integer formulas, independent of the engine's rational code. PR-24 (refunds) is in `test/refund/`.

| Property | Asserts |
|---|---|
| PR-01..06 | Every line, the invoice net, the bucket bases, the bucket VAT, the invoice VAT, and gross and payable reconcile |
| PR-07, 08 | Discount allocation conserves net money, and a gross coupon conserves its requested gross |
| PR-09 | Attributed VAT sums to the invoice VAT |
| PR-10 | No negative line, discount, charge or bucket |
| PR-11 | Exclusions are respected; a zero-weight line gets zero |
| PR-12, 13, 14 | Repeatable (same input and policy, same hash), input never mutated, independent of line order (adjustment order does matter) |
| PR-15 | Zero discounts and charges change nothing |
| PR-16, 17 | Monotonicity of discounts and charges, under stated preconditions |
| PR-18 | Inclusive and exclusive equivalents price the same |
| PR-19 | Money formats as a fixed decimal string and survives JSON exactly |
| PR-20 | The Effect shell and the pure `Engine.compute` agree exactly |
| PR-21 | `Z`, `E` and `O` never merge |
| PR-22 | Large values and fine quantities match an independent exact oracle |
| PR-23 | Split and merge equality only where posted boundaries are unchanged |
| PR-24 | Over any sequence of partial refunds, cumulative net, VAT, discounts, fees and gross never pass the original, and a full reversal exhausts each balance exactly |

## 📍 The rounding points

Every rounding happens at a named point. Nothing else rounds.

| Point | Mode | Where |
|---|---|---|
| Line amount (quantity × price, once) | `rounding.price` | `merchandiseNet` |
| Converted foreign price | the rate's `rounding`, else `rounding.price` | `merchandiseNet` |
| Item and order charge amounts | `rounding.price` | `itemChargeNet`, `documentCharges` |
| Percentage and gross-basis discount amounts | `rounding.discount` | `itemDiscountNet`, `documentDiscounts` |
| VAT per (category, rate) bucket, and per line | `rounding.tax` | `taxes`, `lineVat` |
| Cash rounding and tip | `rounding.price` | `cashRounding`, `tip` |
| Refund shares | `rounding.price`, `rounding.tax` from the frozen policy | `Order.refund` |

Allocation is not rounding: the parts of an allocated amount always add up to the whole.

## 🛡️ Never

- No `number` arithmetic on money inside the engine. Intermediates are `bigint` rationals.
- No floating point anywhere. Decimal strings exist only in `Money.parse` and `Money.toDecimal`.
- No silent fix of a mismatch: a quote mismatch is reported, not patched; unapproved payable rounding is refused.
- No hidden default for tax: pricing without a tax set fails.
- No dependence on array order: ties go to the lowest id.

## 🔁 Adding your own

When you add a case to your own suite, work the value out by hand in minor units, with the arithmetic in a comment, and assert it exactly. Never copy an expected value from the engine. See [Testing](10-testing.md#-your-own-golden-tests).

Next: [Runtimes](14-runtimes.md)
