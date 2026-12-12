/**
 * The shapes of an order: `Input` (facts) and `Priced` (the result). Every money
 * field is a `bigint` of minor units; JSON writes it as an integer string and
 * decodes it back.
 */
import { Schema } from "effect"
import { Charge } from "../Charge.js"
import { Currency } from "../Currency.js"
import { Discount } from "../Discount.js"
import { Issue } from "../Errors.js"
import { Levy } from "../Levy.js"
import { Money } from "../Money.js"
import { Options, RoundingMode } from "../Pricing.js"
import { Ref } from "../RuleRef.js"
import { Tax } from "../Tax.js"
import { Unit } from "../Unit.js"

const Minor = Schema.BigIntFromString

export const Line = Schema.Struct({
  /** Stable id: ties in allocation go to the lowest id, never to array position. */
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  /** Integer steps of the unit's precision: 1250 of `Unit.kg` is 1.250 kg. */
  quantity: Schema.Number,
  /** Defaults to `Unit.piece`. */
  unit: Schema.optionalKey(Unit),
  /**
   * Price of one whole `unit` (or of `per`), in minor units. Required on an ad hoc line and on an
   * `openPrice` item; a catalog item with a price is locked (`price.locked`). A plain amount is in the
   * order currency; `Money.make(1000n, Currency.USD)` is converted with `FxRates`; `{ SAR: 2800n, AED: 2700n }`
   * lists fixed prices per currency (the order currency's own wins, else the first one with a rate is converted).
   */
  unitPrice: Schema.optionalKey(Schema.Union([Minor, Money, Schema.Record(Schema.String, Minor)])),
  /** Price base: `{ quantity: 100, unit: Unit.g }` prices per 100 g. Lets a price be below one minor unit. */
  per: Schema.optionalKey(Schema.Struct({ quantity: Schema.Number, unit: Schema.optionalKey(Unit) })),
  /** Defaults to the standard-rated entry of `Taxes`. */
  tax: Schema.optionalKey(Tax),
  /** Non-VAT taxes stacked on the line (`Levy`). Absent: the `Taxes` levies that match the line; `[]`: none. */
  levies: Schema.optionalKey(Schema.Array(Levy)),
  /** Defaults to `Pricing.Options.pricesIncludeTax`. */
  priceIncludesTax: Schema.optionalKey(Schema.Boolean),
  /** What was sold, for rule matching and catalog lookup (Square catalog_object_id, commercetools product/variant). */
  item: Schema.optionalKey(Schema.Struct({
    id: Schema.String,
    variant: Schema.optionalKey(Schema.String),
    categories: Schema.optionalKey(Schema.Array(Schema.String))
  })),
  /** Free-form labels for rule matching; added to the catalog item's tags. */
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
  /** An item sold with another (a service attached to goods); carried for the invoice, not priced. */
  relatedTo: Schema.optionalKey(Schema.String),
  discounts: Schema.optionalKey(Schema.Array(Discount)),
  charges: Schema.optionalKey(Schema.Array(Charge)),
  /**
   * Extras sold with the line. Quantity and `included` are per one parent unit; each charged modifier
   * becomes its own line `<lineId>/<option>` (or `<lineId>/<id>` when ad hoc) with its own tax class.
   */
  modifiers: Schema.optionalKey(Schema.Array(Schema.Union([
    Schema.Struct({ option: Schema.String, quantity: Schema.optionalKey(Schema.Number) }),
    Schema.Struct({
      id: Schema.optionalKey(Schema.String),
      name: Schema.String,
      quantity: Schema.optionalKey(Schema.Number),
      unitPrice: Minor,
      included: Schema.optionalKey(Schema.Number),
      tax: Schema.optionalKey(Tax)
    })
  ]))),
  /** An audited price replacement, allowed only on `Pricing.Options.priceOverrides.channels`. */
  priceOverride: Schema.optionalKey(Schema.Struct({
    unitPrice: Minor,
    reason: Schema.optionalKey(Schema.String),
    by: Schema.optionalKey(Schema.String)
  })),
  /** Manual rules staff applied to this line (a rule value or its id). They still honour `valid`, `hours` and `conditions`. */
  apply: Schema.optionalKey(Schema.Array(Ref)),
  /** Rules that must not touch this line. Wins over `apply` and automatic matches. */
  block: Schema.optionalKey(Schema.Array(Ref))
})
export type Line = typeof Line.Type

/** A currency value, or its ISO 4217 / registered `Currencies` code (`"SAR"`) in JSON. */
const CurrencyInput = Schema.Union([Currency, Schema.String])

export const Input = Schema.Struct({
  currency: CurrencyInput,
  /** Currencies that also get their own rounded totals (ZATCA BT-111), converted with `FxRates`. */
  reportCurrencies: Schema.optionalKey(Schema.Array(CurrencyInput)),
  merchant: Schema.optionalKey(Schema.String),
  /** Sales channel (`"pos"`, `"delivery"`, `"online"`): rule conditions and catalog price selection. */
  channel: Schema.optionalKey(Schema.String),
  customer: Schema.optionalKey(Schema.Struct({
    id: Schema.optionalKey(Schema.String),
    groups: Schema.optionalKey(Schema.Array(Schema.String))
  })),
  /** The instant to price at (re-pricing a past order). Defaults to the Effect `Clock`. */
  at: Schema.optionalKey(Schema.DateTimeUtc),
  /** `"preview"` allows an empty cart; `"checkout"` (default) does not. */
  mode: Schema.optionalKey(Schema.Literals(["checkout", "preview"])),
  lines: Schema.Array(Line),
  /** Codes the customer entered; they trigger `{ code }` rules, case-insensitively. */
  codes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Manual rules staff applied to the order; each uses its own `on`. */
  apply: Schema.optionalKey(Schema.Array(Ref)),
  /** Order discounts: document-level allowances allocated over eligible lines. */
  discounts: Schema.optionalKey(Schema.Array(Discount)),
  charges: Schema.optionalKey(Schema.Array(Charge)),
  prepaid: Schema.optionalKey(Minor),
  /** Explicit adjustment to the payable. Nonzero needs `approved: true`. */
  payableRounding: Schema.optionalKey(Schema.Struct({ amount: Minor, approved: Schema.optionalKey(Schema.Boolean) })),
  /** The payable the customer was shown. A mismatch is reported in `quote`, never fixed silently. */
  quotedPayable: Schema.optionalKey(Minor),
  cashRounding: Schema.optionalKey(Schema.Struct({
    increment: Minor,
    mode: Schema.Literals(["nearest", "up", "down"]),
    /** Payment methods it applies to; absent = all. */
    only: Schema.optionalKey(Schema.Array(Schema.String))
  })),
  tip: Schema.optionalKey(Schema.Union([
    Schema.Struct({ amount: Minor }),
    Schema.Struct({ bps: Schema.Number, of: Schema.Literals(["beforeTax", "afterTax"]) })
  ])),
  payment: Schema.optionalKey(Schema.Struct({ method: Schema.String }))
})
export type Input = typeof Input.Type

/** One levy's amount on a line or charge. */
export const LevyAmount = Schema.Struct({ id: Schema.String, bps: Schema.Int, amount: Minor })
/** A levy bucket: same `id` and `bps`. `net` is the base it was taxed on, `amount` the tax, rounded once with `rounding.tax`. */
export const LevyBucket = Schema.Struct({ id: Schema.String, name: Schema.optionalKey(Schema.String), bps: Schema.Int, net: Minor, amount: Minor })

export const PricedLine = Schema.Struct({
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  quantity: Schema.Number,
  unit: Unit,
  tax: Tax,
  /** Quantity × price, rounded once; in net terms. */
  merchandiseNet: Minor,
  itemDiscountNet: Minor,
  /** This line's share of order discounts. */
  orderDiscountNet: Minor,
  itemChargeNet: Minor,
  /** merchandise − item discounts + item charges: the line as it appears on the invoice. */
  invoiceNet: Minor,
  /** invoiceNet − orderDiscountNet. */
  effectiveNet: Minor,
  /** VAT of invoiceNet rounded on its own (XML line VAT). */
  lineVat: Minor,
  /** This line's share of the bucket VAT (largest remainder): what the customer's receipt shows. */
  attributedVat: Minor,
  attributedGross: Minor,
  /** This line's share of each levy bucket (`attributedGross` includes them). Absent when the line has no levies. */
  levies: Schema.optionalKey(Schema.Array(LevyAmount)),
  /** The line a modifier belongs to. */
  relatedTo: Schema.optionalKey(Schema.String),
  /**
   * The modifiers sold with this line, charged or free, for receipts and kitchen tickets. Quantities are
   * totals over the line's quantity: `free` was covered by `included`, `charged` is priced on `line`.
   */
  modifiers: Schema.optionalKey(Schema.Array(Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    quantity: Schema.Number,
    free: Schema.Number,
    charged: Schema.Number,
    /** The line the charged quantity became; absent when all of it was free. */
    line: Schema.optionalKey(Schema.String)
  }))),
  /** The catalog facts this line was priced from; refunds and splits reuse them, never the catalog. */
  item: Schema.optionalKey(Schema.Struct({
    id: Schema.String,
    variant: Schema.String,
    name: Schema.String,
    price: Minor,
    per: Schema.optionalKey(Schema.Struct({ quantity: Schema.Number, unit: Unit })),
    unit: Unit,
    categories: Schema.Array(Schema.String),
    tax: Schema.optionalKey(Tax),
    version: Schema.String
  })),
  /** The price this line replaced, with who changed it and why. */
  override: Schema.optionalKey(Schema.Struct({
    from: Schema.optionalKey(Minor),
    to: Minor,
    reason: Schema.optionalKey(Schema.String),
    by: Schema.optionalKey(Schema.String)
  }))
})
export type PricedLine = typeof PricedLine.Type

export const DocumentDiscount = Schema.Struct({ id: Schema.String, tax: Tax, net: Minor })
export const DocumentCharge = Schema.Struct({ id: Schema.String, tax: Tax, net: Minor, attributedVat: Minor, levies: Schema.optionalKey(Schema.Array(LevyAmount)) })
export const TaxBucket = Schema.Struct({ tax: Tax, net: Minor, vat: Minor })

const Ratio = Schema.Struct({ from: Schema.Number, to: Schema.Number })

/** A rate used to convert line prices into the order currency, and the lines that used it. */
export const FxRate = Schema.Struct({
  from: Currency,
  to: Currency,
  ratio: Ratio,
  feeBps: Schema.Number,
  source: Schema.String,
  rounding: Schema.optionalKey(RoundingMode),
  lines: Schema.Array(Schema.String)
})

/** The order's totals in a report currency: converted per VAT bucket, then summed (BT-111). */
export const FxReport = Schema.Struct({
  currency: Currency,
  ratio: Ratio,
  source: Schema.String,
  taxExclusive: Minor,
  vat: Minor,
  taxInclusive: Minor,
  taxes: Schema.Array(TaxBucket),
  /** Levies in the report currency (each bucket converted, rounded once with `rounding.tax`); inside `taxInclusive`. */
  levy: Schema.optionalKey(Minor)
})

export const Fx = Schema.Struct({ rates: Schema.Array(FxRate), reports: Schema.optionalKey(Schema.Array(FxReport)) })

export const Applied = Schema.Struct({
  scope: Schema.Literals(["line", "order"]),
  kind: Schema.Literals(["discount", "charge"]),
  id: Schema.String,
  lineId: Schema.optionalKey(Schema.String),
  /** Signed: negative for discounts. */
  amount: Minor,
  requestedNet: Schema.optionalKey(Minor),
  requestedAmount: Schema.optionalKey(Minor),
  requestedBasis: Schema.optionalKey(Schema.Literals(["exclusive", "inclusive"])),
  appliedNet: Minor,
  unappliedNet: Schema.optionalKey(Minor),
  allocations: Schema.optionalKey(Schema.Array(Schema.Struct({ lineId: Schema.String, net: Minor }))),
  grossAllocations: Schema.optionalKey(Schema.Array(Schema.Struct({ lineId: Schema.String, gross: Minor }))),
  appliedGross: Schema.optionalKey(Minor)
})
export type Applied = typeof Applied.Type

export const Totals = Schema.Struct({
  lineNetTotal: Minor,
  documentDiscountNet: Minor,
  documentChargeNet: Minor,
  taxExclusive: Minor,
  vat: Minor,
  /** Sum of all levy buckets; present only when the order has levies. `taxInclusive` includes it, `vat` never does. */
  levy: Schema.optionalKey(Minor),
  taxInclusive: Minor,
  prepaid: Minor,
  payableRounding: Minor,
  cashRounding: Minor,
  tip: Minor,
  payable: Minor
})
export type Totals = typeof Totals.Type

export const Quote = Schema.Struct({ quotedPayable: Minor, difference: Minor, canCapture: Schema.Boolean })

export const Reason = Schema.Literals([
  "notStarted", "ended", "outsideHours", "minNotMet", "groupNotMet", "channelNotMet",
  "codeNotEntered", "blocked", "manualNotApplied", "lostToCombination", "ineffective"
])
export type Reason = typeof Reason.Type

/** A rule that matched but did not (fully) apply, and why. `lines` are the lines concerned. */
export const Explained = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["discount", "charge"]),
  reason: Reason,
  lines: Schema.Array(Schema.String)
})
export type Explained = typeof Explained.Type

/** Manual rules that match a line now: an offer, not an application. */
export const Available = Schema.Struct({ lineId: Schema.String, rules: Schema.Array(Schema.String) })
export type Available = typeof Available.Type

/**
 * What `Order.check` returns: whether the order would price, the problems that stop it (the same issues
 * `InvalidInput` lists), and the rule outcome `Priced` carries. Absent rule data when `ok` is false.
 */
export const Checked = Schema.Struct({
  ok: Schema.Boolean,
  issues: Schema.Array(Issue),
  available: Schema.Array(Available),
  explain: Schema.Array(Explained)
})
export type Checked = typeof Checked.Type

export const Policy = Schema.Struct({
  options: Options,
  source: Schema.Struct({
    taxes: Schema.Literals(["provided", "none"]),
    rules: Schema.Literals(["provided", "none"]),
    /** Present when a catalog was provided: the versions of the items used. */
    catalog: Schema.optionalKey(Schema.Struct({ provided: Schema.Boolean, versions: Schema.Record(Schema.String, Schema.String) }))
  })
})

/** The priced order. `payable` and every other amount are `bigint` minor units of `currency`. */
export class Priced extends Schema.Class<Priced>("@pricing-kit/Order/Priced")({
  currency: Currency,
  merchant: Schema.optionalKey(Schema.String),
  lines: Schema.Array(PricedLine),
  documentDiscounts: Schema.Array(DocumentDiscount),
  documentCharges: Schema.Array(DocumentCharge),
  taxes: Schema.Array(TaxBucket),
  /** Non-VAT tax buckets (`Levy`), by id then rate. Absent when no line or charge has a levy. */
  levies: Schema.optionalKey(Schema.Array(LevyBucket)),
  adjustments: Schema.Array(Applied),
  totals: Totals,
  quote: Schema.optionalKey(Quote),
  /** The instant rules were checked at: `input.at`, else the Clock. Absent only when `Engine.compute` is called without one. */
  pricedAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  available: Schema.Array(Available),
  explain: Schema.Array(Explained),
  policy: Policy,
  /** Rates and report-currency totals; absent when the order never touched another currency. */
  fx: Schema.optionalKey(Fx),
  /** Content fingerprint of everything above: same input and policy, same hash. */
  hash: Schema.String
}) {
  /** The order-level discount with this id, else the sum of its line-level uses. Amounts are negative. */
  discount(ref: { readonly id: string } | string): { readonly id: string; readonly amount: bigint } {
    return this.#applied("discount", typeof ref === "string" ? ref : ref.id)
  }
  /** The charge with this id (order charges summed over tax classes, else its line-level uses). */
  charge(ref: { readonly id: string } | string): { readonly id: string; readonly amount: bigint } {
    return this.#applied("charge", typeof ref === "string" ? ref : ref.id)
  }
  line(id: string): PricedLine {
    const found = this.lines.find((l) => l.id === id)
    if (!found) throw new Error(`No line ${JSON.stringify(id)} on this order`)
    return found
  }
  #applied(kind: "discount" | "charge", id: string) {
    const mine = this.adjustments.filter((a) => a.kind === kind && a.id === id)
    const order = mine.find((a) => a.scope === "order")
    if (kind === "charge") {
      const doc = this.documentCharges.filter((c) => c.id === id)
      if (doc.length > 0) return { id, amount: doc.reduce((s, c) => s + c.net, 0n) }
    }
    if (order) return { id, amount: order.amount }
    if (mine.length === 0) throw new Error(`No ${kind} ${JSON.stringify(id)} on this order`)
    return { id, amount: mine.reduce((s, a) => s + a.amount, 0n) }
  }
}
