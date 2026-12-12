/**
 * Converts the fixtures' decimal-string world to pricing-kit's integer API and
 * back: money to bigint minor units, percents to basis points, quantities to unit
 * steps, prices finer than a halala to a `per` base quantity. `toGolden` renders a
 * `Priced` into the fixture's decimal strings so every field compares exactly.
 */
import { Effect } from "effect"
import { Charge, Currency, Discount, Money, Tax, Unit } from "../../src/index.js"
import type { Order } from "../../src/index.js"

type Dec = { readonly digits: bigint; readonly scale: number }

export const dec = (text: string): Dec => {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!m) throw new Error(`not a plain decimal: ${text}`)
  const frac = m[3] ?? ""
  const d = BigInt(m[2]! + frac)
  return { digits: m[1] === "-" ? -d : d, scale: frac.length }
}

const SAR = Currency.SAR
const minor = (text: string): bigint => Effect.runSync(Money.parse(text, SAR))
const d2 = (x: bigint): string => Money.toDecimal(x, SAR)

/** Percent text → basis points: "12.5" → 1250, "99.99" → 9999. */
const bps = (text: string): number => {
  const { digits, scale } = dec(text)
  if (scale > 2) throw new Error(`percent finer than a basis point: ${text}`)
  return Number(digits * 10n ** BigInt(2 - scale))
}

const tax = (t: { category: string; rate: string }): Tax.Tax => ({ category: t.category as Tax.Category, bps: bps(t.rate) })

type RawAdj = Record<string, any>

const discount = (a: RawAdj, order: boolean): Discount.Discount => {
  const common = {
    id: a.id,
    ...(a.maximumNetAmount === undefined ? {} : { maxNet: minor(a.maximumNetAmount) }),
    ...(a.eligibleLineIds === undefined ? {} : { eligible: a.eligibleLineIds as ReadonlyArray<string> })
  }
  return a.kind === "percentage"
    ? Discount.percent({ ...common, bps: bps(a.value) })
    : Discount.amount({ ...common, amount: minor(a.value), basis: a.amountBasis, per: order ? "order" : a.per })
}

const OF: Record<string, Charge.Of> = {
  originalMerchandise: "beforeDiscounts",
  afterAllDiscountsAndPriorLineCharges: "afterCharges",
  afterAllDiscountsAndAllPriorCharges: "afterCharges",
  afterAllDiscountsAndItemCharges: "afterItemCharges"
}

const charge = (a: RawAdj, order: boolean): Charge.Charge => {
  const common = {
    id: a.id,
    ...(a.minimumNetAmount === undefined ? {} : { minNet: minor(a.minimumNetAmount) }),
    ...(a.maximumNetAmount === undefined ? {} : { maxNet: minor(a.maximumNetAmount) }),
    ...(a.eligibleLineIds === undefined ? {} : { eligible: a.eligibleLineIds as ReadonlyArray<string> }),
    ...(a.taxTreatment === "proportionalToItems" ? { tax: "proportional" as const } : a.tax ? { tax: tax(a.tax) } : {})
  }
  return a.kind === "percentage"
    ? Charge.percent({ ...common, bps: bps(a.value), ...(a.calculationBasis ? { of: OF[a.calculationBasis]! } : {}) })
    : Charge.amount({ ...common, amount: minor(a.value), basis: a.amountBasis, per: order ? "order" : a.per })
}

const line = (l: RawAdj): Order.Line => {
  const q = dec(l.quantity)
  const p = dec(l.unitPrice)
  // Price in minor units of SAR (2 decimals); finer prices keep every digit and divide through `per`.
  const fine = Math.max(0, p.scale - 2)
  const unitPrice = p.digits * 10n ** BigInt(Math.max(0, 2 - p.scale))
  const perQty = (l.priceBaseQuantity === undefined ? 1 : Number(dec(l.priceBaseQuantity).digits)) * 10 ** fine
  return {
    id: l.id,
    quantity: Number(q.digits),
    unit: Unit.withPrecision(Unit.piece, q.scale),
    unitPrice,
    ...(perQty === 1 ? {} : { per: { quantity: perQty } }),
    tax: tax(l.tax),
    priceIncludesTax: l.priceIncludesVat,
    ...(l.relatedLineId === undefined ? {} : { relatedTo: l.relatedLineId }),
    ...(l.discounts === undefined ? {} : { discounts: l.discounts.map((a: RawAdj) => discount(a, false)) }),
    ...(l.charges === undefined ? {} : { charges: l.charges.map((a: RawAdj) => charge(a, false)) })
  }
}

export const toInput = (raw: RawAdj): Order.Input => ({
  currency: SAR,
  mode: raw.mode,
  lines: raw.lines.map(line),
  ...(raw.discounts === undefined ? {} : { discounts: raw.discounts.map((a: RawAdj) => discount(a, true)) }),
  ...(raw.charges === undefined ? {} : { charges: raw.charges.map((a: RawAdj) => charge(a, true)) }),
  ...(raw.prepaidAmount === undefined ? {} : { prepaid: minor(raw.prepaidAmount) }),
  ...(raw.payableRoundingAmount === undefined
    ? {}
    : { payableRounding: { amount: minor(raw.payableRoundingAmount), approved: raw.roundingApproved === true } }),
  ...(raw.quotedPayable === undefined ? {} : { quotedPayable: minor(raw.quotedPayable) })
})

const t = (x: Tax.Tax) => ({ category: x.category, rate: String(x.bps / 100) })

/** Render a `Priced` in the fixtures' vocabulary and decimal strings. */
export const toGolden = (p: Order.Priced) => ({
  lines: p.lines.map((l) => ({
    id: l.id, tax: t(l.tax),
    merchandiseNet: d2(l.merchandiseNet), itemDiscountNet: d2(l.itemDiscountNet),
    orderDiscountNetAllocated: d2(l.orderDiscountNet), itemChargeNet: d2(l.itemChargeNet),
    invoiceLineNet: d2(l.invoiceNet), effectiveNet: d2(l.effectiveNet),
    independentlyRoundedLineVat: d2(l.lineVat), attributedInvoiceVat: d2(l.attributedVat), attributedGross: d2(l.attributedGross)
  })),
  documentDiscounts: p.documentDiscounts.map((x) => ({ id: x.id, tax: t(x.tax), netAmount: d2(x.net) })),
  documentCharges: p.documentCharges.map((x) => ({ id: x.id, tax: t(x.tax), netAmount: d2(x.net), attributedInvoiceVat: d2(x.attributedVat) })),
  vatBreakdown: p.taxes.map((b) => ({ tax: t(b.tax), netAmount: d2(b.net), vatAmount: d2(b.vat) })),
  adjustments: p.adjustments.map((a) => {
    if (a.scope === "line" && a.kind === "discount") {
      return { scope: "line", lineId: a.lineId, id: a.id, kind: "discount", requestedNet: d2(a.requestedNet!), appliedNet: d2(a.appliedNet), unappliedNet: d2(a.unappliedNet!) }
    }
    if (a.scope === "line") return { scope: "line", lineId: a.lineId, id: a.id, kind: "charge", appliedNet: d2(a.appliedNet) }
    return {
      scope: "order", id: a.id, kind: a.kind, requestedAmount: d2(a.requestedAmount!), requestedBasis: a.requestedBasis,
      appliedNet: d2(a.appliedNet), allocations: a.allocations!.map((x) => ({ lineId: x.lineId, netAmount: d2(x.net) })),
      ...(a.grossAllocations === undefined ? {} : {
        grossAllocations: a.grossAllocations.map((x) => ({ lineId: x.lineId, grossAmount: d2(x.gross) })),
        appliedGrossAllocationTotal: d2(a.appliedGross!)
      })
    }
  }),
  totals: {
    lineNetTotal: d2(p.totals.lineNetTotal), documentDiscountNet: d2(p.totals.documentDiscountNet),
    documentChargeNet: d2(p.totals.documentChargeNet), taxExclusive: d2(p.totals.taxExclusive), vat: d2(p.totals.vat),
    taxInclusive: d2(p.totals.taxInclusive), prepaid: d2(p.totals.prepaid), payableRounding: d2(p.totals.payableRounding),
    payable: d2(p.totals.payable)
  },
  ...(p.quote === undefined ? {} : {
    quoteCheck: { quotedPayable: d2(p.quote.quotedPayable), difference: d2(p.quote.difference), canCapture: p.quote.canCapture }
  })
})
