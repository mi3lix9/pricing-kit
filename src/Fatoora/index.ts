/**
 * `pricing-kit/fatoora`: a priced order (or a refund of one) as the input of fatoora-kit, ZATCA's
 * e-invoicing library. No dependency on it: the result is a plain object with decimal strings that its
 * `Invoice.simplified(...)` / `Invoice.standard(...)` take as is.
 *
 * ```ts
 * const input = yield* Fatoora.simplified(priced, { number: "INV-1001", payment: { means: "card" } })
 * const info = yield* Invoice.simplified(input)                    // fatoora-kit
 * const note = yield* Fatoora.creditNote(refund, { priced, original: info, number: "CN-1", reason: "Returned" })
 * ```
 *
 * What maps to what:
 * - a line → a line: `merchandiseNet` is quantity × price, item discounts and item charges are the line's
 *   allowance and charge, the tax class is the line's VAT category (rate, VATEX code and reason);
 * - order discounts → document allowances and order charges → document charges, each with its tax class;
 * - `prepaid` → `paid` (BT-113), `payableRounding` → `rounding` (BT-114);
 * - not on the invoice: the tip and cash rounding, which are payment, not supply.
 *
 * fatoora-kit recomputes every total from this input. The adapter recomputes them the same way (§9, §10:
 * half-up, VAT once per category and rate) and fails `TotalsMismatch` instead of returning an invoice whose
 * totals differ from the order's, to the halala. A credit note carries the VAT of an independent credit
 * note for its net (`refund.standaloneVat`), as fatoora-kit computes it.
 */
import { Effect } from "effect"
import * as Result from "effect/Result"
import type { Currency } from "../Currency.js"
import type { Path } from "../Errors.js"
import * as Money from "../Money.js"
import type { Priced, PricedLine } from "../Order/Model.js"
import type { Refund } from "../Order/Refund.js"
import * as Quantity from "../Quantity.js"
import type { Tax } from "../Tax.js"
import {
  type Adjustment, type Buyer, type ExemptionCode, ExemptionCodeInvalid, type FatooraError, type Input, type InvoiceRef,
  type Line, NotExpressible, type Totals, TotalsMismatch, type Vat
} from "./Model.js"
import { VATEX } from "./Vatex.js"

export * from "./Model.js"

/** Fields of the invoice that do not come from the order. */
export interface Options {
  /** Your invoice number. */
  readonly number: string
  readonly uuid?: string
  readonly issueDate?: string
  readonly issueTime?: string
  readonly flags?: Input["flags"]
  readonly buyer?: Buyer
  readonly supplyDate?: string
  readonly supplyPeriod?: Input["supplyPeriod"]
  readonly payment?: Input["payment"]
  readonly notes?: ReadonlyArray<string>
  readonly orderReference?: string
  readonly contractReference?: string
  /** SAR per 1 unit of the order's currency. Required when it is not SAR. */
  readonly rate?: string
  /** UNCL reason codes. Defaults: allowance "95" (discount), charge "ZZZ" (mutually defined); `byId` sets one per rule id. */
  readonly reasonCodes?: { readonly allowance?: string; readonly charge?: string; readonly byId?: Readonly<Record<string, string>> }
}

export interface StandardOptions extends Options {
  readonly buyer: Buyer
}

export interface CreditNoteOptions extends Options {
  /** The order the refund is from: it carries the tax classes, names and units the refund does not. */
  readonly priced: Priced
  /** The invoice being credited: its `number` (and uuid and date when it has them). */
  readonly original: InvoiceRef
  /** Why (BR-KSA-17). */
  readonly reason: string
}

const STANDARD: Vat = { category: "S", rate: "15" }

// ─── exact decimals ──────────────────────────────────────────────────────────────────────────────

const pow10 = (n: number): bigint => 10n ** BigInt(n)

/** Integer division rounded half away from zero. */
const roundDiv = (n: bigint, d: bigint): bigint => {
  const negative = (n < 0n) !== (d < 0n)
  const a = n < 0n ? -n : n
  const b = d < 0n ? -d : d
  const q = a / b
  const x = (a % b) * 2n >= b ? q + 1n : q
  return negative ? -x : x
}

const parse = (text: string): { readonly n: bigint; readonly s: number } => {
  const [whole = "0", fraction = ""] = text.split(".")
  return { n: BigInt(whole + fraction), s: fraction.length }
}

/** `text` at 2 decimals, half away from zero. */
const cents = (text: string): bigint => {
  const { n, s } = parse(text)
  return s <= 2 ? n * pow10(2 - s) : roundDiv(n, pow10(s - 2))
}

const dec2 = (n: bigint): string => Money.toDecimal(n, { exponent: 2 })

/** `U / 10^6` with trailing zeros trimmed down to 2 decimals. */
const price6 = (u: bigint): string => {
  let s = 6
  while (s > 2 && u % 10n === 0n) {
    u /= 10n
    s -= 1
  }
  return Money.toDecimal(u, { exponent: s })
}

/** 1500 → "15", 1250 → "12.5". */
const percent = (bps: number): string => {
  const whole = Math.trunc(bps / 100)
  const rest = bps % 100
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}`
}

// ─── mapping ─────────────────────────────────────────────────────────────────────────────────────

const vatOf = (tax: Tax, path: Path): Result.Result<Vat, ExemptionCodeInvalid> => {
  const rate = percent(tax.bps)
  if (tax.category === "S") return Result.succeed({ category: "S", rate })
  const code = tax.code ?? (tax.category === "O" ? "VATEX-SA-OOS" : undefined)
  const entry = code !== undefined && Object.hasOwn(VATEX, code) ? VATEX[code as ExemptionCode] : undefined
  if (code === undefined || entry === undefined || entry.category !== tax.category) {
    return Result.fail(new ExemptionCodeInvalid({ path, category: tax.category, ...(tax.code === undefined ? {} : { code: tax.code }) }))
  }
  return Result.succeed({ category: tax.category, rate, exemptionCode: code as ExemptionCode, exemptionReason: entry.reason })
}

/**
 * A quantity and unit price whose product, rounded to 2 decimals, is exactly `m` (minor units). The price is
 * `m / quantity` to 6 decimals when that reproduces `m`; otherwise one unit at the whole amount.
 */
const priced = (m: bigint, steps: number, precision: number): { readonly quantity: string; readonly unitPrice: string } => {
  const q = BigInt(steps)
  if (q > 0n) {
    // (m / 100) / (q / 10^precision), at 6 decimals
    const u = roundDiv(m * pow10(precision + 4), q)
    if (roundDiv(q * u, pow10(precision + 4)) === m) return { quantity: Quantity.toDecimal(steps, { precision }), unitPrice: price6(u) }
  }
  return { quantity: "1", unitPrice: dec2(m) }
}

const document = (o: Options) => {
  // `priced` (credit notes) is ours, not part of the invoice input
  const { rate: _rate, reasonCodes: _codes, priced: _priced, ...rest } = o as Options & { readonly priced?: unknown }
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Omit<Input, "lines">
}

const currencyOf = (c: Currency, rate: string | undefined): Result.Result<Pick<Input, "currency">, NotExpressible> => {
  if (c.exponent !== 2) return Result.fail(new NotExpressible({ reason: `ZATCA amounts have 2 decimals; ${c.code} has ${c.exponent}` }))
  if (c.code === "SAR") return Result.succeed({})
  if (rate === undefined) return Result.fail(new NotExpressible({ reason: `An invoice in ${c.code} needs the SAR rate: pass rate: "3.75" (SAR per 1 ${c.code})` }))
  return Result.succeed({ currency: { code: c.code, rate } })
}

const codeOf = (o: Options, kind: "allowance" | "charge", id: string): string =>
  o.reasonCodes?.byId?.[id] ?? (kind === "allowance" ? o.reasonCodes?.allowance ?? "95" : o.reasonCodes?.charge ?? "ZZZ")

const idsOf = (p: Priced, lineId: string, kind: "discount" | "charge"): string | undefined => {
  const ids = [...new Set(p.adjustments.filter((a) => a.scope === "line" && a.kind === kind && a.lineId === lineId).map((a) => a.id))]
  return ids.length === 0 ? undefined : ids.join(", ")
}

const adjustments = (
  o: Options, kind: "allowance" | "charge", list: ReadonlyArray<{ readonly id: string; readonly tax: Tax; readonly net: bigint }>, path: string
): Result.Result<Array<Adjustment>, ExemptionCodeInvalid> => {
  const out: Array<Adjustment> = []
  for (const [i, a] of list.entries()) {
    if (a.net <= 0n) continue
    const vat = vatOf(a.tax, [path, i, "tax"])
    if (Result.isFailure(vat)) return Result.fail(vat.failure)
    out.push({ amount: dec2(a.net), reason: a.id, reasonCode: codeOf(o, kind, a.id), vat: vat.success })
  }
  return Result.succeed(out)
}

const lineOf = (o: Options, p: Priced, l: PricedLine, i: number): Result.Result<Line, ExemptionCodeInvalid> => {
  const vat = vatOf(l.tax, ["lines", i, "tax"])
  if (Result.isFailure(vat)) return Result.fail(vat.failure)
  const { quantity, unitPrice } = priced(l.merchandiseNet, l.quantity, l.unit.precision)
  const discount = idsOf(p, l.id, "discount")
  const charge = idsOf(p, l.id, "charge")
  return Result.succeed({
    id: l.id, name: l.name ?? l.id, quantity, unitPrice, unitCode: l.unit.code, vat: vat.success,
    ...(l.itemDiscountNet > 0n ? { discount: { amount: dec2(l.itemDiscountNet), reason: discount ?? "Discount", reasonCode: codeOf(o, "allowance", discount ?? "") } } : {}),
    ...(l.itemChargeNet > 0n ? { charge: { amount: dec2(l.itemChargeNet), reason: charge ?? "Charge", reasonCode: codeOf(o, "charge", charge ?? "") } } : {})
  })
}

// ─── the totals fatoora-kit computes ─────────────────────────────────────────────────────────────

/**
 * The totals fatoora-kit computes from `input` (XML standard §9, §10): the line is quantity × price rounded
 * to 2 decimals, minus its allowance, plus its charge; VAT is rounded once per category and rate over lines,
 * charges and allowances; category O carries none.
 */
export const totals = (input: Input): Totals => {
  const buckets = new Map<string, { readonly vat: Vat; net: bigint }>()
  const add = (vat: Vat, n: bigint): void => {
    const key = `${vat.category}|${vat.rate}`
    const hit = buckets.get(key)
    if (hit === undefined) buckets.set(key, { vat, net: n })
    else hit.net += n
  }
  let lineExtension = 0n
  for (const l of input.lines) {
    const q = parse(l.quantity)
    const u = parse(l.unitPrice)
    const scale = q.s + u.s
    const gross = scale <= 2 ? q.n * u.n * pow10(2 - scale) : roundDiv(q.n * u.n, pow10(scale - 2))
    const net = gross - (l.discount === undefined ? 0n : cents(l.discount.amount)) + (l.charge === undefined ? 0n : cents(l.charge.amount))
    lineExtension += net
    add(l.vat, net)
  }
  let allowances = 0n
  for (const a of input.allowances ?? []) {
    allowances += cents(a.amount)
    add(a.vat ?? STANDARD, -cents(a.amount))
  }
  let charges = 0n
  for (const c of input.charges ?? []) {
    charges += cents(c.amount)
    add(c.vat ?? STANDARD, cents(c.amount))
  }
  let vat = 0n
  for (const b of buckets.values()) if (b.vat.category !== "O") vat += roundDiv(b.net * cents(b.vat.rate), 10000n)
  const taxExclusive = lineExtension - allowances + charges
  const taxInclusive = taxExclusive + vat
  const prepaid = input.paid === undefined ? 0n : cents(input.paid)
  const rounding = input.rounding === undefined ? 0n : cents(input.rounding)
  return {
    lineExtension: dec2(lineExtension), allowances: dec2(allowances), charges: dec2(charges), taxExclusive: dec2(taxExclusive),
    vat: dec2(vat), taxInclusive: dec2(taxInclusive), prepaid: dec2(prepaid), rounding: dec2(rounding), payable: dec2(taxInclusive - prepaid + rounding)
  }
}

/** The order's amounts, named as fatoora-kit's totals. The tip and cash rounding are not on the invoice. */
const expectedOf = (p: Priced): Totals => ({
  lineExtension: dec2(p.totals.lineNetTotal), allowances: dec2(p.totals.documentDiscountNet), charges: dec2(p.totals.documentChargeNet),
  taxExclusive: dec2(p.totals.taxExclusive), vat: dec2(p.totals.vat), taxInclusive: dec2(p.totals.taxInclusive),
  prepaid: dec2(p.totals.prepaid), rounding: dec2(p.totals.payableRounding), payable: dec2(p.totals.payable - p.totals.cashRounding - p.totals.tip)
})

const reconcile = (input: Input, expected: Totals): Result.Result<Input, TotalsMismatch> => {
  const computed = totals(input)
  const mismatches = (Object.keys(expected) as Array<keyof Totals>)
    .filter((k) => computed[k] !== expected[k])
    .map((k) => ({ field: k, expected: expected[k], computed: computed[k] }))
  return mismatches.length === 0 ? Result.succeed(input) : Result.fail(new TotalsMismatch({ mismatches }))
}

// ─── invoices ────────────────────────────────────────────────────────────────────────────────────

/** A levy is a non-VAT tax: ZATCA invoice totals have no place for it, and folding it into VAT would misstate both. */
const noLevies = (p: Priced): NotExpressible | undefined =>
  p.levies === undefined ? undefined
    : new NotExpressible({ reason: `The order carries non-VAT levies (${p.levies.map((b) => b.id).join(", ")}): fatoora-kit invoices carry VAT only. Price the fee as an order charge with its own VAT class, or invoice outside ZATCA` })

const invoice = (p: Priced, o: Options): Result.Result<Input, FatooraError> => {
  const levied = noLevies(p)
  if (levied !== undefined) return Result.fail(levied)
  const currency = currencyOf(p.currency, o.rate)
  if (Result.isFailure(currency)) return Result.fail(currency.failure)
  const lines: Array<Line> = []
  for (const [i, l] of p.lines.entries()) {
    const line = lineOf(o, p, l, i)
    if (Result.isFailure(line)) return Result.fail(line.failure)
    lines.push(line.success)
  }
  if (lines.length === 0) return Result.fail(new NotExpressible({ reason: "An invoice needs at least one line" }))
  const allowances = adjustments(o, "allowance", p.documentDiscounts, "documentDiscounts")
  if (Result.isFailure(allowances)) return Result.fail(allowances.failure)
  const charges = adjustments(o, "charge", p.documentCharges, "documentCharges")
  if (Result.isFailure(charges)) return Result.fail(charges.failure)
  return reconcile({
    ...document(o), ...currency.success,
    lines: lines as unknown as Input["lines"],
    ...(allowances.success.length === 0 ? {} : { allowances: allowances.success }),
    ...(charges.success.length === 0 ? {} : { charges: charges.success }),
    ...(p.totals.prepaid === 0n ? {} : { paid: dec2(p.totals.prepaid) }),
    ...(p.totals.payableRounding === 0n ? {} : { rounding: dec2(p.totals.payableRounding) })
  }, expectedOf(p))
}

/** A simplified (B2C) invoice input for a priced order. */
export const simplified = (p: Priced, options: Options): Effect.Effect<Input, FatooraError> => Effect.fromResult(invoice(p, options))

/** A standard (B2B) invoice input: the same, with the buyer. */
export const standard = (p: Priced, options: StandardOptions): Effect.Effect<Input, FatooraError> => Effect.fromResult(invoice(p, options))

// ─── credit notes ────────────────────────────────────────────────────────────────────────────────

const note = (r: Refund, o: CreditNoteOptions): Result.Result<Input, FatooraError> => {
  const p = o.priced
  const levied = noLevies(p)
  if (levied !== undefined) return Result.fail(levied)
  if (r.original !== p.hash) return Result.fail(new NotExpressible({ reason: "This refund is from another order: pass the priced order it was made from" }))
  const currency = currencyOf(p.currency, o.rate)
  if (Result.isFailure(currency)) return Result.fail(currency.failure)
  const lines: Array<Line> = []
  for (const [i, x] of r.lines.entries()) {
    const l = p.lines.find((y) => y.id === x.id)
    if (l === undefined) return Result.fail(new NotExpressible({ reason: `The order has no line ${JSON.stringify(x.id)}` }))
    const vat = vatOf(l.tax, ["lines", i, "tax"])
    if (Result.isFailure(vat)) return Result.fail(vat.failure)
    // merchandise = net + discounts - charges, so that gross - allowance + charge is exactly the refunded net
    const gross = x.net + x.discount - x.charge
    if (gross < 0n) return Result.fail(new NotExpressible({ reason: `Line ${JSON.stringify(x.id)} refunds more charge than goods` }))
    const { quantity, unitPrice } = x.quantity > 0 ? priced(gross, x.quantity, l.unit.precision) : { quantity: "1", unitPrice: dec2(gross) }
    lines.push({
      id: x.id, name: l.name ?? l.id, quantity, unitPrice, unitCode: l.unit.code, vat: vat.success,
      ...(x.discount > 0n ? { discount: { amount: dec2(x.discount), reason: idsOf(p, x.id, "discount") ?? "Discount", reasonCode: codeOf(o, "allowance", "") } } : {}),
      ...(x.charge > 0n ? { charge: { amount: dec2(x.charge), reason: idsOf(p, x.id, "charge") ?? "Charge", reasonCode: codeOf(o, "charge", "") } } : {})
    })
  }
  if (lines.length === 0) return Result.fail(new NotExpressible({ reason: "A credit note needs at least one goods line: this refund is fees only" }))
  const fees = adjustments(o, "charge", r.fees, "fees")
  if (Result.isFailure(fees)) return Result.fail(fees.failure)
  const input: Input = {
    ...document(o), ...currency.success, type: "credit-note", original: o.original, reason: o.reason,
    lines: lines as unknown as Input["lines"],
    ...(fees.success.length === 0 ? {} : { charges: fees.success })
  }
  const net = r.netAmounts.net
  return reconcile(input, {
    lineExtension: dec2(net - r.netAmounts.fees), allowances: dec2(0n), charges: dec2(r.netAmounts.fees), taxExclusive: dec2(net),
    vat: dec2(r.standaloneVat), taxInclusive: dec2(net + r.standaloneVat), prepaid: dec2(0n), rounding: dec2(0n), payable: dec2(net + r.standaloneVat)
  })
}

/**
 * A credit note input for a refund. Lines are the refunded quantities with their net; fees refunded become
 * charges. Its VAT is `refund.standaloneVat`, what an independent credit note for that net carries.
 */
export const creditNote = (refund: Refund, options: CreditNoteOptions): Effect.Effect<Input, FatooraError> =>
  Effect.fromResult(note(refund, options))
