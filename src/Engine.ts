/**
 * `Engine.compute(input, resolved)`: pure, synchronous pricing with no Effect
 * runtime. It validates the input (every issue at once), attaches what the
 * resolvers provided, and runs the exact arithmetic in `internal/Calc`.
 *
 * `resolved` is everything the order's facts could not say themselves: the policy
 * (`options`) and the merchant's tax set. Later rounds add catalog items and rules
 * here; they produce the same `ResolvedOrder` the arithmetic already consumes.
 */
import * as Result from "effect/Result"
import type { Charge } from "./Charge.js"
import type { Discount } from "./Discount.js"
import type { Currency } from "./Currency.js"
import { FxRateMissing, InvalidInput, issue, type Issue, type PricingError, TaxesNotConfigured, UnitMismatch, type Path } from "./Errors.js"
import { type Calculated, calculate } from "./internal/Calc.js"
import type { CatalogFacts } from "./internal/CatalogResolve.js"
import { type Application, resolveRules, type RulesContext } from "./internal/RuleResolver.js"
import * as Fx from "./internal/Fx.js"
import type { Levy } from "./Levy.js"
import * as Match from "./Match.js"
import type { ResolvedLine, ResolvedOrder } from "./internal/Resolved.js"
import { type Available, type Explained, type Input, Priced } from "./Order/Model.js"
import type { Rule } from "./RuleRef.js"
import type { Rate } from "./FxRates.js"
import type { Options } from "./Pricing.js"
import type { Tax } from "./Tax.js"
import type { State } from "./Taxes.js"
import * as Unit from "./Unit.js"

export interface Resolved {
  readonly options: Options
  readonly taxes: State
  /** Facts the catalog resolver attached to lines; frozen on the result. */
  readonly catalog?: CatalogFacts
  /** The rules in force and the instant to check them at. Absent: no rules are consulted. */
  readonly rules?: RulesContext
  /** Exchange rates the shell found (`FxRates`), for foreign prices and report currencies. */
  readonly rates?: Fx.Rates
  /** Currencies a JSON code resolves against (`Currencies`); defaults to ISO 4217. */
  readonly currencies?: ReadonlyArray<Currency>
}

const CATEGORIES = ["S", "Z", "E", "O"]
const OFS = ["afterDiscounts", "beforeDiscounts", "afterItemCharges", "afterCharges"]

const checkTax = (t: Tax, path: Path, out: Array<Issue>): void => {
  if (!CATEGORIES.includes(t.category)) {
    out.push(issue("tax.category", [...path, "category"], `Unknown tax category ${JSON.stringify(t.category)}`, "Use \"S\", \"Z\", \"E\" or \"O\""))
    return
  }
  if (!Number.isSafeInteger(t.bps)) {
    out.push(issue("count.notInteger", [...path, "bps"], `Tax rate ${t.bps} is not an integer`, "Rates are basis points: 15% → 1500"))
  } else if (t.bps < 0) {
    out.push(issue("tax.negativeRate", [...path, "bps"], `Tax rate ${t.bps} is negative`, "Use a rate of 0 or more"))
  } else if (t.category === "S" ? t.bps === 0 : t.bps !== 0) {
    out.push(issue("tax.rateMismatch", [...path, "bps"],
      t.category === "S" ? "Standard-rated (S) needs a rate above 0" : `Category ${t.category} must have rate 0`,
      t.category === "S" ? "Use Tax.zero(), Tax.exempt() or Tax.outOfScope() for 0%" : "Use Tax.vat({ bps }) for a taxable class"))
  }
}

const checkLevies = (levies: ReadonlyArray<Levy>, path: Path, out: Array<Issue>): void => {
  const seen = new Set<string>()
  levies.forEach((lv, i) => {
    const p = [...path, i]
    if (lv.basis !== "additive" && lv.basis !== "inclusive") out.push(issue("levy.basis", [...p, "basis"], `Unknown levy basis ${JSON.stringify(lv.basis)}`, "Use \"additive\" or \"inclusive\""))
    if (!Number.isSafeInteger(lv.bps)) out.push(issue("count.notInteger", [...p, "bps"], `Levy rate ${lv.bps} is not an integer`, "Rates are basis points: 5% → 500"))
    else if (lv.bps <= 0) out.push(issue("levy.rate", [...p, "bps"], `Levy rate ${lv.bps} must be above 0`, "Leave a 0% levy off"))
    const k = `${lv.id}:${lv.bps}`
    if (seen.has(k)) out.push(issue("levy.duplicate", [...p, "id"], `Levy ${JSON.stringify(lv.id)} at ${lv.bps} bps is listed twice`, "List each levy once"))
    seen.add(k)
  })
}

const checkAdjustments = (
  list: ReadonlyArray<Discount | Charge>, kind: "discount" | "charge", path: Path, order: boolean,
  lineIds: ReadonlySet<string>, out: Array<Issue>
): void => {
  const seen = new Set<string>()
  list.forEach((a, i) => {
    const p = [...path, i]
    if (seen.has(a.id)) out.push(issue("adjustment.duplicateId", [...p, "id"], `Duplicate ${kind} id ${JSON.stringify(a.id)}`, "Ids must be unique within one list"))
    seen.add(a.id)
    if (a._tag === "Percent") {
      if (!Number.isSafeInteger(a.bps)) out.push(issue("count.notInteger", [...p, "bps"], `${a.bps} is not an integer`, "Percent is basis points: 12.5% → 1250"))
      else if (a.bps < 0) out.push(issue(kind === "discount" ? "discount.percentRange" : "charge.negative", [...p, "bps"], `Percentage ${a.bps} is negative`, "Use 0 or more"))
      else if (kind === "discount" && a.bps > 10000) out.push(issue("discount.percentRange", [...p, "bps"], `Discount ${a.bps} bps is over 100%`, "Use at most 10000 bps"))
    } else {
      if (typeof a.amount !== "bigint") out.push(issue("amount.notBigint", [...p, "amount"], "Money must be a bigint of minor units", "Write 1150n, not 11.5"))
      else if (a.amount < 0n) out.push(issue(kind === "discount" ? "discount.negative" : "charge.negative", [...p, "amount"], `${kind} amount is negative`, kind === "discount" ? "A negative discount is a surcharge: use a Charge" : "A negative charge is an allowance: use a Discount"))
      if (a.basis !== "exclusive" && a.basis !== "inclusive") out.push(issue("adjustment.basisMissing", [...p, "basis"], "A fixed amount needs a basis", "Say \"exclusive\" (net of tax) or \"inclusive\" (gross)"))
      if (a.basis === "inclusive" && a.maxNet !== undefined) out.push(issue("adjustment.capNeedsNetBasis", [...p, "maxNet"], "A cap is a net amount and cannot bound a gross-basis amount", "Use basis \"exclusive\" with a cap"))
    }
    const lo = kind === "charge" ? (a as Charge).minNet : undefined
    if ((a.maxNet !== undefined && a.maxNet < 0n) || (lo !== undefined && lo < 0n) || (lo !== undefined && a.maxNet !== undefined && lo > a.maxNet)) {
      out.push(issue("adjustment.boundsInvalid", p, "Bounds must be 0 or more and min must not exceed max", "Fix minNet / maxNet"))
    }
    if (a.eligible !== undefined) {
      const dup = new Set<string>()
      for (const id of a.eligible) {
        if (!lineIds.has(id)) out.push(issue("adjustment.unknownLine", [...p, "eligible"], `Unknown line ${JSON.stringify(id)}`, "List ids of lines on this order"))
        if (dup.has(id)) out.push(issue("adjustment.duplicateLine", [...p, "eligible"], `Line ${JSON.stringify(id)} listed twice`, "List each eligible line once"))
        dup.add(id)
      }
    }
    if (kind === "charge") {
      const c = a as Charge
      if (c._tag === "Percent" && c.of !== undefined && (!OFS.includes(c.of) || (!order && c.of === "afterItemCharges"))) {
        out.push(issue("charge.baseUnknown", [...p, "of"], `${JSON.stringify(c.of)} is not a calculation base here`,
          `Use ${order ? OFS.join(", ") : "afterDiscounts, beforeDiscounts or afterCharges"}`))
      }
      if (c.levies !== undefined) {
        if (order) checkLevies(c.levies, [...p, "levies"], out)
        else out.push(issue("levy.itemCharge", [...p, "levies"], "An item charge is taxed with its line's levies", "Put the levy on the line, or move the charge to the order"))
      }
      if (order) {
        if (c.tax === undefined) out.push(issue("charge.taxMissing", [...p, "tax"], "An order charge needs a tax class", "Set tax: Tax.vat({ bps }), Tax.exempt(), ... or \"proportional\""))
        else if (c.tax !== "proportional") checkTax(c.tax, [...p, "tax"], out)
        else if (c._tag === "Amount" && c.basis === "inclusive") out.push(issue("charge.inclusiveProportional", [...p, "basis"], "A gross amount cannot be split across tax classes", "Use basis \"exclusive\" or one tax class"))
      }
    }
  })
}

/** Every rule is checked like the discount or charge it is; order-class rules like order-level ones. */
const validateRules = (rules: ReadonlyArray<Rule>, lineIds: ReadonlySet<string>): Array<Issue> => {
  const out: Array<Issue> = []
  rules.forEach((r, i) => {
    const order = r._tag === "Amount" ? r.per === "order" : r.on === undefined
    const found: Array<Issue> = []
    checkAdjustments([r], r.kind === "charge" ? "charge" : "discount", ["rules", i], order, lineIds, found)
    for (const f of found) out.push({ ...f, path: [f.path[0]!, f.path[1]!, ...f.path.slice(3)] })
  })
  return out
}

/** Rules that were applied but changed nothing: a zero discount or charge. */
const ineffective = (apps: ReadonlyArray<Application>, calc: Calculated): Array<Explained> =>
  apps.flatMap((a) => {
    const net = a.kind === "discount"
      ? calc.adjustments.filter((x) => x.kind === "discount" && x.id === a.id).reduce((s, x) => s + x.appliedNet, 0n)
      : a.cls === "line"
        ? calc.adjustments.filter((x) => x.kind === "charge" && x.id === a.id).reduce((s, x) => s + x.appliedNet, 0n)
        : calc.documentCharges.filter((x) => x.id === a.id).reduce((s, x) => s + x.net, 0n)
    return net === 0n ? [{ id: a.id, kind: a.kind, reason: "ineffective" as const, lines: a.lines }] : []
  })

const validate = (input: Input): Array<Issue> => {
  const out: Array<Issue> = []
  if (input.lines.length === 0 && input.mode !== "preview") out.push(issue("lines.empty", ["lines"], "An empty checkout cannot become an invoice", "Add a line, or use mode: \"preview\""))
  const ids = new Set<string>()
  input.lines.forEach((l, i) => {
    const p: Path = ["lines", i]
    if (ids.has(l.id)) out.push(issue("line.duplicateId", [...p, "id"], `Duplicate line id ${JSON.stringify(l.id)}`, "Give each line its own id"))
    ids.add(l.id)
    if (!Number.isSafeInteger(l.quantity)) out.push(issue("count.notInteger", [...p, "quantity"], `Quantity ${l.quantity} is not an integer`, "Quantities are unit steps: 1.25 kg → 1250 with Unit.kg"))
    else if (l.quantity <= 0) out.push(issue("count.notPositive", [...p, "quantity"], `Quantity ${l.quantity} must be above 0`, "Remove the line instead of selling zero or negative"))
    if (l.unitPrice === undefined) out.push(issue("price.required", [...p, "unitPrice"], "A line without a catalog price needs a unit price", "Set unitPrice: 2850n, or sell a catalog item"))
    else out.push(...Fx.priceIssues(l.unitPrice, [...p, "unitPrice"]))
    if (l.per !== undefined) {
      if (!Number.isSafeInteger(l.per.quantity)) out.push(issue("count.notInteger", [...p, "per", "quantity"], "Price base is not an integer", "Use whole units, e.g. 100"))
      else if (l.per.quantity <= 0) out.push(issue("per.notPositive", [...p, "per", "quantity"], "Price base must be above 0", "Use 1 or more"))
    }
    for (const [u, up] of [[l.unit, [...p, "unit"]], [l.per?.unit, [...p, "per", "unit"]]] as const) {
      if (u !== undefined && (!Number.isSafeInteger(u.factor) || u.factor <= 0 || !Number.isInteger(u.precision) || u.precision < 0 || u.precision > 9)) {
        out.push(issue("unit.invalid", up, `Unit ${u.code} needs an integer factor above 0 and a precision of 0 to 9`, "Build units with Unit.make({ code, dimension, precision, factor })"))
      }
    }
    if (l.tax !== undefined) checkTax(l.tax, [...p, "tax"], out)
    if (l.levies !== undefined) checkLevies(l.levies, [...p, "levies"], out)
    checkAdjustments(l.discounts ?? [], "discount", [...p, "discounts"], false, ids, out)
    checkAdjustments(l.charges ?? [], "charge", [...p, "charges"], false, ids, out)
  })
  const lineIds = new Set(input.lines.map((l) => l.id))
  checkAdjustments(input.discounts ?? [], "discount", ["discounts"], true, lineIds, out)
  checkAdjustments(input.charges ?? [], "charge", ["charges"], true, lineIds, out)
  if (input.prepaid !== undefined && input.prepaid < 0n) out.push(issue("prepaid.negative", ["prepaid"], "Prepaid amount is negative", "Use 0 or more"))
  const pr = input.payableRounding
  if (pr !== undefined && pr.amount !== 0n && pr.approved !== true) {
    out.push(issue("rounding.unapproved", ["payableRounding"], "A nonzero payable rounding needs explicit approval", "Set approved: true once tax and accounting approve it"))
  }
  if (input.cashRounding !== undefined && input.cashRounding.increment <= 0n) out.push(issue("rounding.increment", ["cashRounding", "increment"], "Cash rounding increment must be above 0", "Use e.g. 5n for 0.05"))
  const tip = input.tip
  if (tip !== undefined && ("amount" in tip ? tip.amount < 0n : !Number.isSafeInteger(tip.bps) || tip.bps < 0)) {
    out.push(issue("tip.invalid", ["tip"], "A tip is a bigint amount of 0 or more, or a basis-point rate of 0 or more", "Use { amount: 500n } or { bps: 1000, of: \"afterTax\" }"))
  }
  return out
}

/** The tax a line without its own `tax` gets: the standard-rated entry, else the first, else outside scope. */
const defaultTax = (state: State): Tax =>
  state._tag !== "provided" ? { category: "O", bps: 0 }
  : state.taxes.find((t) => t.category === "S") ?? state.taxes[0] ?? { category: "O", bps: 0 }

/** The `Taxes` levies whose matchers accept the line. */
const targeted = (levies: ReadonlyArray<Levy> | undefined, l: Input["lines"][number]): ReadonlyArray<Levy> =>
  (levies ?? []).filter((lv) => (lv.on === undefined || Match.test(lv.on, l)) && (lv.exclude === undefined || !Match.test(lv.exclude, l)))
    .map(({ on: _on, exclude: _exclude, ...rest }) => rest)

const resolve = (input: Input, resolved: Resolved, currency: Currency, picks: ReadonlyArray<Fx.Picked>): ResolvedOrder => {
  const fallback = defaultTax(resolved.taxes)
  const lines: Array<ResolvedLine> = input.lines.map((l, i) => {
    const unit = l.unit ?? Unit.piece
    return {
      id: l.id,
      ...(l.name === undefined ? {} : { name: l.name }),
      quantity: l.quantity, unit, unitPrice: picks[i]!.amount,
      ...(picks[i]!.rate ? { fx: { ...Fx.factor(picks[i]!.rate!), ...(picks[i]!.rate!.rounding === undefined ? {} : { rounding: picks[i]!.rate!.rounding }) } } : {}),
      per: { quantity: l.per?.quantity ?? 1, unit: l.per?.unit ?? unit },
      tax: l.tax ?? fallback,
      levies: l.levies ?? (resolved.taxes._tag === "provided" ? targeted(resolved.taxes.levies, l) : []),
      priceIncludesTax: l.priceIncludesTax ?? resolved.options.pricesIncludeTax,
      discounts: l.discounts ?? [], charges: l.charges ?? []
    }
  })
  return {
    currency,
    ...(input.merchant === undefined ? {} : { merchant: input.merchant }),
    lines, discounts: input.discounts ?? [], charges: input.charges ?? [],
    prepaid: input.prepaid ?? 0n, payableRounding: input.payableRounding?.amount ?? 0n,
    ...(input.quotedPayable === undefined ? {} : { quotedPayable: input.quotedPayable }),
    ...(input.cashRounding === undefined ? {} : { cashRounding: input.cashRounding }),
    ...(input.tip === undefined ? {} : { tip: input.tip }),
    ...(input.payment === undefined ? {} : { paymentMethod: input.payment.method }),
    options: resolved.options,
    taxSource: resolved.taxes._tag === "provided" ? "provided" : "none"
  }
}

/** FNV-1a (64-bit) over canonical JSON: a stable content fingerprint, not a security hash. */
const fingerprint = (value: unknown): string => {
  // keys sorted at every depth, so the caller's property order never changes the hash
  const text = JSON.stringify(value, (_, v) =>
    typeof v === "bigint" ? `${v}n`
      : v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v)
  let h = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) h = ((h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n) & 0xffffffffffffffffn
  return h.toString(16).padStart(16, "0")
}

export const compute = (input: Input, resolved: Resolved): Result.Result<Priced, PricingError> => {
  if (resolved.taxes._tag === "unconfigured") return Result.fail(new TaxesNotConfigured({}))
  const issues = validate(input)
  const norm = Fx.normalize(input, resolved.currencies)
  if (norm._tag === "Failure") issues.push(...norm.failure)
  if (issues.length > 0 || norm._tag === "Failure") return Result.fail(new InvalidInput({ issues }))
  const { currency, reports } = norm.success
  const rates = resolved.rates ?? new Map()
  const picks: Array<Fx.Picked> = []
  for (const [i, cands] of norm.success.candidates.entries()) {
    const p = Fx.pick(cands, currency, rates)
    if ("missing" in p) return Result.fail(new FxRateMissing({ from: p.missing.code, to: currency.code, path: ["lines", i, "unitPrice"] }))
    picks.push(p)
  }
  const reportRates: Array<Rate | undefined> = []
  for (const [i, c] of reports.entries()) {
    const rate = rates.get(Fx.pairKey(currency.code, c.code))
    if (!rate && c.code !== currency.code) return Result.fail(new FxRateMissing({ from: currency.code, to: c.code, path: ["reportCurrencies", i] }))
    reportRates.push(rate)
  }
  const rateIssues = [...picks.flatMap((p, i) => p.rate ? [Fx.rateIssue(p.rate, ["lines", i, "unitPrice"])] : []),
    ...reportRates.flatMap((r, i) => r ? [Fx.rateIssue(r, ["reportCurrencies", i])] : [])].filter((x) => x !== undefined)
  if (rateIssues.length > 0) return Result.fail(new InvalidInput({ issues: rateIssues }))
  const order = resolve(input, resolved, currency, picks)
  for (const [i, l] of order.lines.entries()) {
    if (l.per.unit.dimension !== l.unit.dimension) {
      return Result.fail(new UnitMismatch({ path: ["lines", i, "per"], quantityUnit: l.unit.code, priceUnit: l.per.unit.code }))
    }
  }
  let ruled = order
  let applications: ReadonlyArray<Application> = []
  let available: ReadonlyArray<Available> = []
  let explain: ReadonlyArray<Explained> = []
  if (resolved.rules !== undefined) {
    const ruleIssues = validateRules(resolved.rules.rules, new Set(order.lines.map((l) => l.id)))
    if (ruleIssues.length > 0) return Result.fail(new InvalidInput({ issues: ruleIssues }))
    const r = resolveRules(input, order, resolved.rules)
    if (Result.isFailure(r)) return Result.fail(r.failure)
    ruled = r.success.order
    ;({ applications, available, explain } = r.success)
  }
  const calc: Calculated = calculate(ruled)
  const late: Array<Issue> = []
  if (calc.totals.prepaid > calc.totals.taxInclusive) {
    late.push(issue("prepaid.exceedsTotal", ["prepaid"], "Prepaid amount is more than the invoice total", "Prepay at most the tax-inclusive total"))
  }
  if (calc.totals.payable < 0n) {
    late.push(issue("payable.negative", ["payableRounding"], "The payable would be below zero", "A sale cannot pay out: reduce the payable rounding (or the prepaid amount)"))
  }
  for (const id of calc.unapportioned) {
    const i = ruled.charges.findIndex((c) => c.id === id)
    late.push(issue("charge.proportionalNoBase", i < 0 ? ["charges", id] : ["charges", i],
      `Charge ${JSON.stringify(id)} is proportional to its lines' tax classes, but those lines have no value to share it by`,
      "Give the charge an explicit tax class (tax: Tax.vat({ bps: 1500 }), ...), or leave it off this order"))
  }
  if (late.length > 0) return Result.fail(new InvalidInput({ issues: late }))
  const cat = resolved.catalog
  const policy = {
    options: resolved.options,
    source: {
      taxes: order.taxSource,
      rules: resolved.rules?.source ?? "none",
      ...(cat === undefined ? {} : { catalog: { provided: cat.provided, versions: cat.versions } })
    }
  }
  const fxRates = Fx.rateRecords(currency, picks, input.lines.map((l) => l.id))
  const fxReports = reports.map((c, i) => Fx.report(c, currency, reportRates[i], calc.taxes, resolved.options.rounding, calc.levies))
  const body = {
    currency: order.currency,
    ...(order.merchant === undefined ? {} : { merchant: order.merchant }),
    lines: cat === undefined ? calc.lines : calc.lines.map((l) => ({ ...l, ...cat.lines[l.id] })),
    documentDiscounts: calc.documentDiscounts, documentCharges: calc.documentCharges,
    taxes: calc.taxes, ...(calc.levies.length === 0 ? {} : { levies: calc.levies }), adjustments: calc.adjustments, totals: calc.totals,
    ...(calc.quote === undefined ? {} : { quote: calc.quote }),
    available, explain: [...explain, ...ineffective(applications, calc)],
    policy,
    ...(fxRates.length > 0 || fxReports.length > 0 ? { fx: { rates: fxRates, ...(fxReports.length > 0 ? { reports: fxReports } : {}) } } : {})
  }
  // The instant matters to the price only when rules were consulted, so only then is it in the hash.
  const at = resolved.rules?.pricedAt
  const hashed = at !== undefined && resolved.rules?.source !== "none" ? { ...body, pricedAt: at } : body
  return Result.succeed(new Priced({ ...body, ...(at === undefined ? {} : { pricedAt: at }), hash: fingerprint(hashed) }))
}
