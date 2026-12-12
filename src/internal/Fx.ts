/**
 * The pure half of multi-currency: which currency each price is in, which rates an
 * order needs, which price wins, and the report-currency totals. The shell asks
 * `FxRates` for `pairs(...)`; the engine feeds the answers back as a `Rates` map.
 */
import * as Result from "effect/Result"
import type { Currency } from "../Currency.js"
import { type Issue, issue, type Path } from "../Errors.js"
import type { FxRate, FxReport } from "../Order/Model.js"
import type { Rate } from "../FxRates.js"
import type { RoundingMode } from "../Pricing.js"
import type { Tax } from "../Tax.js"
import * as R from "./Rational.js"
import { ISO } from "./iso4217.js"

/** Rates the shell found, by `pairKey(from, to)`. */
export type Rates = ReadonlyMap<string, Rate>

export const pairKey = (from: string, to: string): string => `${from}>${to}`

type PriceSpec = bigint | { readonly amount: bigint; readonly currency: Currency } | Readonly<Record<string, bigint>>
type CurrencyRef = Currency | string

const isMoney = (p: object): p is { amount: bigint; currency: Currency } => "currency" in p

/** Shape and sign problems of a line `unitPrice` (any of its three forms). */
export const priceIssues = (price: unknown, path: Path): Array<Issue> => {
  const bad = (p: Path, amount: unknown): Array<Issue> =>
    typeof amount !== "bigint"
      ? [issue("amount.notBigint", p, "Money must be a bigint of minor units", "Write 2850n for 28.50 SAR")]
      : amount < 0n ? [issue("price.negative", p, "Unit price is negative", "Use a Discount for money off")] : []
  if (typeof price !== "object" || price === null) return bad(path, price)
  if (isMoney(price)) return bad([...path, "amount"], price.amount)
  if (Object.keys(price).length === 0) return [issue("price.empty", path, "A per-currency price lists no currency", "Write { SAR: 2800n } or a plain bigint")]
  return Object.entries(price).flatMap(([code, amount]) => bad([...path, code], amount))
}

export interface Candidate {
  readonly amount: bigint
  readonly currency: Currency
}

export interface Normalized {
  readonly currency: Currency
  readonly reports: ReadonlyArray<Currency>
  /** Per line, the prices it was given, in the order written. */
  readonly candidates: ReadonlyArray<ReadonlyArray<Candidate>>
}

const unknownCurrency = (code: string, path: Path): Issue =>
  issue("currency.unknown", path, `Unknown currency code ${JSON.stringify(code)}`,
    "Use an ISO 4217 code such as \"SAR\", or register a custom one with Currency.make and Currencies.layer")

/** Resolve every currency in the order (codes through `list`); all unknown codes are reported at once. */
export const normalize = (
  input: { readonly currency: CurrencyRef; readonly reportCurrencies?: ReadonlyArray<CurrencyRef>; readonly lines: ReadonlyArray<{ readonly unitPrice?: PriceSpec }> },
  list: ReadonlyArray<Currency> = ISO
): Result.Result<Normalized, Array<Issue>> => {
  const issues: Array<Issue> = []
  const find = (c: CurrencyRef, path: Path): Currency => {
    if (typeof c !== "string") return c
    const found = list.find((x) => x.code === c)
    if (found) return found
    issues.push(unknownCurrency(c, path))
    return { code: c, exponent: 0, numeric: "000" }
  }
  const currency = find(input.currency, ["currency"])
  const reports = (input.reportCurrencies ?? []).map((c, i) => find(c, ["reportCurrencies", i]))
  const candidates = input.lines.map((l, i): Array<Candidate> => {
    const p = l.unitPrice
    const path: Path = ["lines", i, "unitPrice"]
    if (typeof p === "bigint") return [{ amount: p, currency }]
    if (typeof p !== "object" || p === null) return []
    if (isMoney(p)) return [{ amount: p.amount, currency: p.currency }]
    return Object.entries(p as Readonly<Record<string, bigint>>).map(([code, amount]) => ({ amount, currency: find(code, [...path, code]) }))
  })
  return issues.length > 0 ? Result.fail(issues) : Result.succeed({ currency, reports, candidates })
}

/** Every pair the order needs a rate for, once each: foreign prices into the order currency, the order currency into each report currency. */
export const pairs = (n: Normalized): ReadonlyArray<{ readonly from: Currency; readonly to: Currency }> => {
  const out = new Map<string, { from: Currency; to: Currency }>()
  const add = (from: Currency, to: Currency) => {
    if (from.code !== to.code) out.set(pairKey(from.code, to.code), { from, to })
  }
  for (const cands of n.candidates) {
    if (!cands.some((c) => c.currency.code === n.currency.code)) for (const c of cands) add(c.currency, n.currency)
  }
  for (const r of n.reports) add(n.currency, r)
  return [...out.values()]
}

export interface Picked {
  readonly amount: bigint
  /** Set when `amount` is in another currency and must be converted. */
  readonly from?: Currency
  readonly rate?: Rate
}

/** A fixed price in the order currency wins; else the first price whose pair has a rate; else the first price is the missing one. */
export const pick = (cands: ReadonlyArray<Candidate>, order: Currency, rates: Rates): Picked | { readonly missing: Currency } => {
  const own = cands.find((c) => c.currency.code === order.code)
  if (own) return { amount: own.amount }
  for (const c of cands) {
    const rate = rates.get(pairKey(c.currency.code, order.code))
    if (rate) return { amount: c.amount, from: c.currency, rate }
  }
  return { missing: cands[0]!.currency }
}

/** Why a rate cannot be used: ratio terms and the fee must be sane integers. */
export const rateIssue = (r: Rate, path: Path): Issue | undefined =>
  Number.isSafeInteger(r.from) && r.from > 0 && Number.isSafeInteger(r.to) && r.to > 0 && Number.isSafeInteger(r.feeBps ?? 0) && (r.feeBps ?? 0) >= 0
    ? undefined
    : issue("fx.rateInvalid", path, `Rate ${r.from}:${r.to} (fee ${r.feeBps ?? 0} bps) is not a positive integer ratio`,
      "Rates are integer minor-to-minor ratios, e.g. { from: 100, to: 375 }; the fee is basis points of 0 or more")

/** `rate × (1 + fee)` as an exact ratio: price(from) × num / den = price(to). */
export const factor = (r: Rate): { num: bigint; den: bigint } =>
  ({ num: BigInt(r.to) * (10000n + BigInt(r.feeBps ?? 0)), den: BigInt(r.from) * 10000n })

const convert = (x: bigint, r: Rate, mode: RoundingMode): bigint => R.round(R.mul(R.int(x), R.make(BigInt(r.to), BigInt(r.from))), mode)

type Bucket = { readonly tax: Tax; readonly net: bigint; readonly vat: bigint }

/**
 * Totals in a report currency: each VAT bucket's net (`rounding.price`) and VAT (`rounding.tax`)
 * is converted at the exact rate and rounded once; the totals are the sums. The fee is not
 * applied: this is a statement of the same amounts, not a price conversion.
 */
export const report = (
  currency: Currency, order: Currency, rate: Rate | undefined, taxes: ReadonlyArray<Bucket>, modes: { readonly price: RoundingMode; readonly tax: RoundingMode },
  levies: ReadonlyArray<{ readonly amount: bigint }> = []
): typeof FxReport.Type => {
  const same = currency.code === order.code
  const r: Rate = same || !rate ? { from: 1, to: 1 } : rate
  const buckets = taxes.map((b) => ({ tax: b.tax, net: convert(b.net, r, modes.price), vat: convert(b.vat, r, modes.tax) }))
  const net = buckets.reduce((s, b) => s + b.net, 0n)
  const vat = buckets.reduce((s, b) => s + b.vat, 0n)
  const levy = levies.reduce((s, b) => s + convert(b.amount, r, modes.tax), 0n)
  return {
    currency, ratio: { from: r.from, to: r.to }, source: same ? "order" : rate?.source ?? "custom",
    taxExclusive: net, vat, taxInclusive: net + vat + levy, taxes: buckets, ...(levies.length === 0 ? {} : { levy })
  }
}

/** The rates the lines actually used, one record per pair, with the line ids that used it. */
export const rateRecords = (order: Currency, picks: ReadonlyArray<Picked>, ids: ReadonlyArray<string>): Array<typeof FxRate.Type> => {
  const out = new Map<string, typeof FxRate.Type>()
  picks.forEach((p, i) => {
    if (!p.from || !p.rate) return
    const k = pairKey(p.from.code, order.code)
    const prev = out.get(k)
    out.set(k, prev ? { ...prev, lines: [...prev.lines, ids[i]!] } : {
      from: p.from, to: order, ratio: { from: p.rate.from, to: p.rate.to }, feeBps: p.rate.feeBps ?? 0, source: p.rate.source ?? "custom",
      ...(p.rate.rounding === undefined ? {} : { rounding: p.rate.rounding }), lines: [ids[i]!]
    })
  })
  return [...out.values()]
}
