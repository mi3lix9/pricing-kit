/**
 * `Order.refund(priced, request)`: refunds from the frozen result only. The frozen
 * allocations (each line's net, VAT, discount and charge shares, each fee's share),
 * the frozen rounding policy and the frozen FX are all it reads, never the current
 * context, taxes or catalog.
 *
 * Refunds are cumulative. Each refund records the pieces it reversed; pass the earlier
 * ones as `previous` and every balance (net, VAT, discounts, fees, gross) is tracked
 * against the original. A line's cumulative share is rounded once from the original,
 * and each refund takes the difference, so the last refund of a line takes the last
 * halala and a full reversal exhausts every balance exactly.
 *
 * Not refunded: tips, prepaid, payable rounding and cash rounding (not part of the invoice).
 */
import { Effect, Schema } from "effect"
import * as Result from "effect/Result"
import { Currency } from "../Currency.js"
import { InvalidInput, issue, type Issue, type PricingError, RefundExceeded } from "../Errors.js"
import { allocate } from "../internal/Allocate.js"
import { taxKey } from "../internal/Calc.js"
import { key as levyKey } from "../Levy.js"
import * as R from "../internal/Rational.js"
import type { RoundingMode } from "../Pricing.js"
import { Tax } from "../Tax.js"
import { LevyAmount, type Priced } from "./Model.js"

const Minor = Schema.BigIntFromString
const Ratio = Schema.Struct({ from: Schema.Number, to: Schema.Number })

const Amounts = Schema.Struct({ net: Minor, vat: Minor, discounts: Minor, fees: Minor, gross: Minor })
const LevyAmounts = Schema.Array(LevyAmount)

export class Refund extends Schema.Class<Refund>("@pricing-kit/Order/Refund")({
  currency: Currency,
  /** The `hash` of the priced order this refund reverses. */
  original: Schema.String,
  /** What this refund took from each line; a flat amount lists the lines it reached with `quantity: 0`. */
  lines: Schema.Array(Schema.Struct({
    id: Schema.String, quantity: Schema.Number,
    net: Minor, discount: Minor, charge: Minor, vat: Minor, gross: Minor,
    /** Its share of each levy bucket (in `gross`); absent without levies. */
    levies: Schema.optionalKey(LevyAmounts)
  })),
  /** What it took from each document charge (fee), by its position in `priced.documentCharges`. */
  fees: Schema.Array(Schema.Struct({ index: Schema.Number, id: Schema.String, tax: Tax, net: Minor, vat: Minor, levies: Schema.optionalKey(LevyAmounts) })),
  /** This refund's amount in each levy bucket; absent without levies. */
  levies: Schema.optionalKey(LevyAmounts),
  /** Money going back to the customer, VAT included. */
  returnAmounts: Schema.Struct({ goods: Minor, fees: Minor, total: Minor }),
  /** The ledger side: taxable net reversed (fees included), its VAT, the discount shares unwound, the fee net. */
  netAmounts: Schema.Struct({ net: Minor, vat: Minor, discounts: Minor, fees: Minor, levy: Schema.optionalKey(Minor) }),
  /** The VAT an independent credit note for just this refund's net would carry (rounded once per category and rate). */
  standaloneVat: Minor,
  /** Everything refunded so far, this refund included. `overReversal` is how far separate credit notes would pass the original VAT. */
  cumulative: Schema.Struct({
    net: Minor, vat: Minor, discounts: Minor, fees: Minor, gross: Minor, standaloneVat: Minor, overReversal: Minor,
    levy: Schema.optionalKey(Minor)
  }),
  /** What is left to refund of the original (fees count as left until refunded). */
  remaining: Amounts,
  /** This refund in each of the order's report currencies, at the frozen rate. */
  fx: Schema.optionalKey(Schema.Struct({
    reports: Schema.Array(Schema.Struct({ currency: Currency, ratio: Ratio, net: Minor, vat: Minor, gross: Minor, levy: Schema.optionalKey(Minor) }))
  }))
}) {}

export type RefundRequest =
  & (
    | { readonly lines: ReadonlyArray<{ readonly id: string; readonly quantity: number }> }
    | { readonly amount: bigint }
  )
  & {
    /** Earlier refunds of the same order, in any order. */
    readonly previous?: ReadonlyArray<Refund>
    /** Whether document charges are refunded too. Default `"retain"`: goods only. */
    readonly fees?: "refund" | "retain"
  }

/** Balances of one refundable piece: a line, or a fee. */
interface Z {
  readonly net: bigint
  readonly vat: bigint
  readonly disc: bigint
  readonly chg: bigint
  /** Levy amounts, one per bucket of `priced.levies` in its order. */
  readonly lev: ReadonlyArray<bigint>
}
const plus = (a: Z, b: Z): Z => ({ net: a.net + b.net, vat: a.vat + b.vat, disc: a.disc + b.disc, chg: a.chg + b.chg, lev: a.lev.map((x, i) => x + b.lev[i]!) })
const sum = (xs: Iterable<bigint>): bigint => {
  let s = 0n
  for (const x of xs) s += x
  return s
}
const scale = (x: bigint, num: bigint, den: bigint, mode: RoundingMode): bigint => R.round(R.make(x * num, den), mode)
const bound = (v: bigint, hi: bigint): bigint => (v < 0n ? 0n : v > hi ? (hi < 0n ? 0n : hi) : v)

const gross = (z: Z): bigint => z.net + z.vat + sum(z.lev)

const compute = (p: Priced, req: RefundRequest): Result.Result<Refund, PricingError> => {
  const buckets0 = p.levies ?? []
  const keys = buckets0.map(levyKey)
  const zero: Z = { net: 0n, vat: 0n, disc: 0n, chg: 0n, lev: keys.map(() => 0n) }
  const vec = (shares: ReadonlyArray<{ readonly id: string; readonly bps: number; readonly amount: bigint }> | undefined): ReadonlyArray<bigint> =>
    keys.map((k) => shares?.find((x) => levyKey(x) === k)?.amount ?? 0n)
  const shares = (lev: ReadonlyArray<bigint>) =>
    keys.flatMap((_, i) => (lev[i] === 0n ? [] : [{ id: buckets0[i]!.id, bps: buckets0[i]!.bps, amount: lev[i]! }]))
  const withLevies = (lev: ReadonlyArray<bigint>) => {
    const x = shares(lev)
    return x.length === 0 ? {} : { levies: x }
  }
  const previous = req.previous ?? []
  const withFees = req.fees === "refund"
  const rp = p.policy.options.rounding.price
  const rt = p.policy.options.rounding.tax
  const issues: Array<Issue> = []
  previous.forEach((r, i) => {
    if (r.original !== p.hash) issues.push(issue("refund.foreign", ["previous", i], "This refund belongs to another order", "Pass only refunds made from this same priced order"))
  })
  if ("lines" in req) {
    const seen = new Set<string>()
    if (req.lines.length === 0) issues.push(issue("refund.empty", ["lines"], "Nothing to refund", "List at least one line, or refund an amount"))
    req.lines.forEach((l, i) => {
      if (!p.lines.some((x) => x.id === l.id)) issues.push(issue("refund.unknownLine", ["lines", i, "id"], `No line ${JSON.stringify(l.id)} on this order`, "Use a line id from priced.lines"))
      if (seen.has(l.id)) issues.push(issue("refund.duplicateLine", ["lines", i, "id"], `Line ${JSON.stringify(l.id)} listed twice`, "List each line once, with its total quantity"))
      seen.add(l.id)
      if (!Number.isSafeInteger(l.quantity)) issues.push(issue("count.notInteger", ["lines", i, "quantity"], `Quantity ${l.quantity} is not an integer`, "Quantities are the line's unit steps"))
      else if (l.quantity <= 0) issues.push(issue("count.notPositive", ["lines", i, "quantity"], `Quantity ${l.quantity} must be above 0`, "Leave the line out instead"))
    })
  } else if (typeof req.amount !== "bigint" || req.amount <= 0n) {
    issues.push(issue("refund.amountInvalid", ["amount"], "A refund amount is a bigint of minor units above 0", "Write 2000n for 20.00"))
  }
  if (issues.length > 0) return Result.fail(new InvalidInput({ issues }))

  // what earlier refunds took, per line and per fee
  const priorLine = new Map<string, Z>()
  const priorQty = new Map<string, number>()
  const priorFee = new Map<number, Z>()
  for (const r of previous) {
    for (const l of r.lines) {
      priorLine.set(l.id, plus(priorLine.get(l.id) ?? zero, { net: l.net, vat: l.vat, disc: l.discount, chg: l.charge, lev: vec(l.levies) }))
      priorQty.set(l.id, (priorQty.get(l.id) ?? 0) + l.quantity)
    }
    for (const f of r.fees) priorFee.set(f.index, plus(priorFee.get(f.index) ?? zero, { net: f.net, vat: f.vat, disc: 0n, chg: 0n, lev: vec(f.levies) }))
  }

  const lineO = (id: string): Z => {
    const l = p.lines.find((x) => x.id === id)!
    return { net: l.effectiveNet, vat: l.attributedVat, disc: l.itemDiscountNet + l.orderDiscountNet, chg: l.itemChargeNet, lev: vec(l.levies) }
  }
  const feeO = (i: number): Z => ({ net: p.documentCharges[i]!.net, vat: p.documentCharges[i]!.attributedVat, disc: 0n, chg: 0n, lev: vec(p.documentCharges[i]!.levies) })
  const priorOf = <K>(m: ReadonlyMap<K, Z>, k: K): Z => m.get(k) ?? zero

  // cumulative share `num/den` of the original, less what earlier refunds took, kept inside what is left
  const take = (o: Z, pr: Z, num: bigint, den: bigint): Z => ({
    net: bound(scale(o.net, num, den, rp) - pr.net, o.net - pr.net),
    vat: bound(scale(o.vat, num, den, rt) - pr.vat, o.vat - pr.vat),
    disc: bound(scale(o.disc, num, den, rp) - pr.disc, o.disc - pr.disc),
    chg: bound(scale(o.chg, num, den, rp) - pr.chg, o.chg - pr.chg),
    lev: o.lev.map((x, i) => bound(scale(x, num, den, rt) - pr.lev[i]!, x - pr.lev[i]!))
  })

  const lines: Array<{ id: string; quantity: number; z: Z }> = []
  const fees: Array<{ index: number; z: Z }> = []

  if ("lines" in req) {
    for (const [i, l] of req.lines.entries()) {
      const have = p.lines.find((x) => x.id === l.id)!
      const left = have.quantity - (priorQty.get(l.id) ?? 0)
      if (l.quantity > left) return Result.fail(new RefundExceeded({ what: "quantity", path: ["lines", i, "quantity"], requested: BigInt(l.quantity), available: BigInt(Math.max(left, 0)) }))
      lines.push({ id: l.id, quantity: l.quantity, z: take(lineO(l.id), priorOf(priorLine, l.id), BigInt((priorQty.get(l.id) ?? 0) + l.quantity), BigInt(have.quantity)) })
    }
    if (withFees && p.documentCharges.length > 0) {
      // fees follow the goods: the share of the goods' net refunded so far, rounded once per fee
      const cum = (id: string) => priorOf(priorLine, id).net + (lines.find((x) => x.id === id)?.z.net ?? 0n)
      const goods = sum(p.lines.map((l) => l.effectiveNet))
      const allBack = p.lines.every((l) => (priorQty.get(l.id) ?? 0) + (req.lines.find((x) => x.id === l.id)?.quantity ?? 0) === l.quantity)
      const [num, den] = goods > 0n ? [sum(p.lines.map((l) => cum(l.id))), goods] : [allBack ? 1n : 0n, 1n]
      p.documentCharges.forEach((_, index) => {
        const z = take(feeO(index), priorOf(priorFee, index), num, den)
        if (z.net !== 0n || z.vat !== 0n || z.lev.some((x) => x !== 0n)) fees.push({ index, z })
      })
    }
  } else {
    // a flat amount: split by what is left of each frozen piece (largest remainder, ties to the lowest id), then net/VAT within each
    const key = (k: string, z: Z) => ({ k, left: z })
    const pieces = [
      ...p.lines.map((l) => ({ ...key(`0:${l.id}`, minus(lineO(l.id), priorOf(priorLine, l.id))), line: l.id, fee: -1 })),
      ...(withFees ? p.documentCharges.map((_, i) => ({ ...key(`1:${String(i).padStart(8, "0")}`, minus(feeO(i), priorOf(priorFee, i))), line: "", fee: i })) : [])
    ]
    const room = (x: { left: Z }) => gross(x.left)
    const available = sum(pieces.map(room))
    if (req.amount > available) return Result.fail(new RefundExceeded({ what: "amount", path: ["amount"], requested: req.amount, available }))
    const share = new Map(allocate(req.amount, pieces.map((x) => ({ id: x.k, weight: R.int(room(x)) }))))
    for (const x of pieces) {
      const g = share.get(x.k)!
      if (g === 0n) continue
      const r = room(x)
      const vat = bound(scale(x.left.vat, g, r, rt), x.left.vat)
      const lev = x.left.lev.map((v) => bound(scale(v, g, r, rt), v))
      const z: Z = { net: g - vat - sum(lev), vat, lev, disc: bound(scale(x.left.disc, g, r, rp), x.left.disc), chg: bound(scale(x.left.chg, g, r, rp), x.left.chg) }
      if (x.fee < 0) lines.push({ id: x.line, quantity: 0, z })
      else fees.push({ index: x.fee, z })
    }
  }

  const feeNet = sum(fees.map((f) => f.z.net))
  const net = sum(lines.map((l) => l.z.net)) + feeNet
  const vat = sum(lines.map((l) => l.z.vat)) + sum(fees.map((f) => f.z.vat))
  const discounts = sum(lines.map((l) => l.z.disc))
  const levy = sum([...lines.map((l) => sum(l.z.lev)), ...fees.map((f) => sum(f.z.lev))])
  const goods = sum(lines.map((l) => gross(l.z)))
  const feeGross = sum(fees.map((f) => gross(f.z)))
  // like any invoice, a credit note rounds VAT once per (category, rate) bucket, never per line
  const buckets = new Map<string, { net: bigint; bps: number }>()
  const add = (tax: Tax, n: bigint) => {
    const k = taxKey(tax)
    buckets.set(k, { net: (buckets.get(k)?.net ?? 0n) + n, bps: tax.bps })
  }
  for (const l of lines) add(p.lines.find((x) => x.id === l.id)!.tax, l.z.net)
  for (const f of fees) add(p.documentCharges[f.index]!.tax, f.z.net)
  const standaloneVat = sum([...buckets.values()].map((b) => scale(b.net, BigInt(b.bps), 10000n, rt)))

  const before = {
    net: sum(previous.map((r) => r.netAmounts.net)), vat: sum(previous.map((r) => r.netAmounts.vat)),
    discounts: sum(previous.map((r) => r.netAmounts.discounts)), fees: sum(previous.map((r) => r.netAmounts.fees)),
    levy: sum(previous.map((r) => r.netAmounts.levy ?? 0n)),
    gross: sum(previous.map((r) => r.returnAmounts.total)), standaloneVat: sum(previous.map((r) => r.standaloneVat))
  }
  const cumulative = {
    net: before.net + net, vat: before.vat + vat, discounts: before.discounts + discounts, fees: before.fees + feeNet,
    gross: before.gross + goods + feeGross, standaloneVat: before.standaloneVat + standaloneVat,
    ...(keys.length === 0 ? {} : { levy: before.levy + levy }),
    overReversal: before.standaloneVat + standaloneVat > p.totals.vat ? before.standaloneVat + standaloneVat - p.totals.vat : 0n
  }
  const remaining = {
    net: p.totals.taxExclusive - cumulative.net, vat: p.totals.vat - cumulative.vat,
    discounts: sum(p.lines.map((l) => l.itemDiscountNet + l.orderDiscountNet)) - cumulative.discounts,
    fees: p.totals.documentChargeNet - cumulative.fees, gross: p.totals.taxInclusive - cumulative.gross
  }

  // report currencies: convert the running totals at the frozen rate, so the pieces add up to the original report
  const reports = (p.fx?.reports ?? []).map((rep) => {
    const upTo = (cum: bigint, orig: bigint, origReport: bigint, mode: RoundingMode): bigint => {
      if (cum === orig) return origReport
      const v = R.round(R.make(cum * BigInt(rep.ratio.to), BigInt(rep.ratio.from)), mode)
      return v > origReport ? origReport : v
    }
    const piece = (now: bigint, was: bigint, orig: bigint, origReport: bigint, mode: RoundingMode): bigint =>
      bound(upTo(now, orig, origReport, mode) - upTo(was, orig, origReport, mode), origReport)
    const net = piece(cumulative.net, before.net, p.totals.taxExclusive, rep.taxExclusive, rp)
    const vat = piece(cumulative.vat, before.vat, p.totals.vat, rep.vat, rt)
    const lv = keys.length === 0 ? 0n : piece(before.levy + levy, before.levy, p.totals.levy ?? 0n, rep.levy ?? 0n, rt)
    return { currency: rep.currency, ratio: rep.ratio, net, vat, gross: net + vat + lv, ...(keys.length === 0 ? {} : { levy: lv }) }
  })

  return Result.succeed(new Refund({
    currency: p.currency,
    original: p.hash,
    lines: lines.map((l) => ({ id: l.id, quantity: l.quantity, net: l.z.net, discount: l.z.disc, charge: l.z.chg, vat: l.z.vat, gross: gross(l.z), ...withLevies(l.z.lev) })),
    fees: fees.map((f) => ({ index: f.index, id: p.documentCharges[f.index]!.id, tax: p.documentCharges[f.index]!.tax, net: f.z.net, vat: f.z.vat, ...withLevies(f.z.lev) })),
    ...withLevies(keys.map((_, i) => sum([...lines.map((l) => l.z.lev[i]!), ...fees.map((f) => f.z.lev[i]!)]))),
    returnAmounts: { goods, fees: feeGross, total: goods + feeGross },
    netAmounts: { net, vat, discounts, fees: feeNet, ...(keys.length === 0 ? {} : { levy }) },
    standaloneVat, cumulative, remaining,
    ...(reports.length > 0 ? { fx: { reports } } : {})
  }))
}

const minus = (a: Z, b: Z): Z => ({ net: a.net - b.net, vat: a.vat - b.vat, disc: a.disc - b.disc, chg: a.chg - b.chg, lev: a.lev.map((x, i) => x - b.lev[i]!) })

/** Refund lines (by quantity) or a flat amount from a priced order; see the module notes for the cumulative rules. */
export const refund = Effect.fn("Order.refund")((priced: Priced, request: RefundRequest) => Effect.fromResult(compute(priced, request)))
