/**
 * The arithmetic of an order, pure and exact. Every intermediate is a `Rational`;
 * a fraction becomes an integer only at the named rounding points below:
 *
 *  - line amount (quantity × price), item and order charge amounts: `rounding.price`
 *  - percentage and gross-basis discount amounts: `rounding.discount`
 *  - VAT per (category, rate) bucket and per line: `rounding.tax`
 *  - cash rounding and tip: `rounding.price`
 *
 * Pipeline: merchandise → item discounts → order discounts (allocated by largest
 * remainder) → item charges → order charges → VAT per bucket → attribution.
 * With `inclusiveBackOut: "bucket"`, the first three stages run on the gross of VAT-inclusive
 * lines and one back-out per (category, rate, inclusive levies) bucket turns it into net
 * before order charges; see `backOut`.
 * Order discounts are document-level allowances: a line's `invoiceNet` excludes
 * them, its `effectiveNet` includes them.
 */
import { key as levyKey, type Levy } from "../Levy.js"
import type { Applied, PricedLine } from "../Order/Model.js"
import type { Tax } from "../Tax.js"
import { allocate, byId } from "./Allocate.js"
import * as R from "./Rational.js"
import type { ResolvedLine, ResolvedOrder } from "./Resolved.js"

export interface Calculated {
  readonly lines: ReadonlyArray<PricedLine>
  readonly documentDiscounts: ReadonlyArray<{ id: string; tax: Tax; net: bigint }>
  readonly documentCharges: ReadonlyArray<{ id: string; tax: Tax; net: bigint; attributedVat: bigint }>
  readonly taxes: ReadonlyArray<{ tax: Tax; net: bigint; vat: bigint }>
  /** Non-VAT buckets by id then rate; empty when no line or charge has a levy. */
  readonly levies: ReadonlyArray<{ id: string; name?: string; bps: number; net: bigint; amount: bigint }>
  readonly adjustments: ReadonlyArray<Applied>
  readonly totals: {
    lineNetTotal: bigint; documentDiscountNet: bigint; documentChargeNet: bigint; taxExclusive: bigint; vat: bigint; levy?: bigint
    taxInclusive: bigint; prepaid: bigint; payableRounding: bigint; cashRounding: bigint; tip: bigint; payable: bigint
  }
  readonly quote?: { quotedPayable: bigint; difference: bigint; canCapture: boolean }
  /** Proportional order charges with a nonzero net but no eligible line value to take their tax classes from. */
  readonly unapportioned: ReadonlyArray<string>
}

const bps = (n: number): R.Rational => R.make(BigInt(n), 10000n)
/** A VAT bucket: category and rate, plus the exemption code, so Z/E/O lines with different reasons never merge. */
export const taxKey = (t: Tax): string => `${t.category}:${t.bps}:${t.code ?? ""}`
/** 1 + rate: dividing a gross amount by it gives the net. */
const grossFactor = (n: number): R.Rational => R.make(10000n + BigInt(n), 10000n)
const minB = (a: bigint, b: bigint): bigint => (a < b ? a : b)
const maxB = (a: bigint, b: bigint): bigint => (a > b ? a : b)
const inclusiveLevies = (l: { readonly levies: ReadonlyArray<Levy> }): ReadonlyArray<Levy> => l.levies.filter((x) => x.basis === "inclusive")
const levyBps = (ls: ReadonlyArray<Levy>, basis?: Levy["basis"]): number =>
  ls.reduce((s, x) => (basis === undefined || x.basis === basis ? s + x.bps : s), 0)
/** The line's whole tax rate in bps: what a gross-basis amount contains. */
const rateOf = (l: { readonly tax: Tax; readonly levies: ReadonlyArray<Levy> }): number => l.tax.bps + levyBps(l.levies)
const sumB = (xs: Iterable<bigint>): bigint => {
  let s = 0n
  for (const x of xs) s += x
  return s
}

const unitsOf = (l: ResolvedLine): R.Rational => R.make(BigInt(l.quantity), R.pow10(l.unit.precision))

const merchandise = (l: ResolvedLine, mode: R.RoundingMode, gross: boolean): bigint => {
  const qtyBase = R.mul(unitsOf(l), R.int(BigInt(l.unit.factor)))
  const perBase = R.int(BigInt(l.per.quantity) * BigInt(l.per.unit.factor))
  const local = R.mul(R.int(l.unitPrice), R.div(qtyBase, perBase))
  const raw = l.fx ? R.mul(local, R.make(l.fx.num, l.fx.den)) : local
  // the price holds its inclusive taxes: VAT when prices include it, plus every inclusive levy, backed out together
  return R.round(gross ? raw : R.div(raw, grossFactor((l.priceIncludesTax ? l.tax.bps : 0) + levyBps(l.levies, "inclusive"))), l.fx?.rounding ?? mode)
}

/**
 * Net of a fixed amount: multiplied by the units first, converted from gross second, rounded once.
 * `up` is the rate to gross an exclusive amount up by, for a line whose running amounts are gross.
 */
const fixedNet = (
  amount: bigint, basis: "exclusive" | "inclusive", perUnit: boolean, units: R.Rational, rate: number, mode: R.RoundingMode, up = 0
): bigint => {
  const raw = R.mul(R.int(amount), perUnit ? units : R.one)
  return R.round(basis === "inclusive" ? R.div(raw, grossFactor(rate)) : R.mul(raw, grossFactor(up)), mode)
}

/**
 * The net of a bucket's gross: the integer net whose net + VAT (+ each inclusive levy, rounded on its own) is closest
 * to the gross, the lower total on a tie. The seed is the exact quotient rounded half-up; a window around it holds the
 * answer (one step each side, one more per levy).
 */
const backOut = (gross: bigint, vatBps: number, levies: ReadonlyArray<number>, mode: R.RoundingMode): bigint => {
  const rate = vatBps + levies.reduce((a, b) => a + b, 0)
  if (rate === 0 || gross <= 0n) return gross
  const total = (n: bigint): bigint => [vatBps, ...levies].reduce((t, b) => t + R.round(R.mul(R.int(n), bps(b)), mode), n)
  const seed = R.round(R.div(R.int(gross), grossFactor(rate)), "half-from-zero")
  const reach = BigInt(1 + levies.length)
  let best = -1n
  let bestTotal = 0n
  for (let n = seed - reach; n <= seed + reach; n++) {
    if (n < 0n) continue
    const t = total(n)
    const gap = t > gross ? t - gross : gross - t
    const bestGap = bestTotal > gross ? bestTotal - gross : gross - bestTotal
    if (best < 0n || gap < bestGap || (gap === bestGap && t < bestTotal)) {
      best = n
      bestTotal = t
    }
  }
  return best
}

const clamp = (v: bigint, c: { readonly minNet?: bigint; readonly maxNet?: bigint }): bigint => {
  const hi = c.maxNet === undefined ? v : minB(v, c.maxNet)
  return c.minNet === undefined ? hi : maxB(hi, c.minNet)
}

/** Distribute `total` over items: floor each exact share, hand the leftover units to the largest fractions, ties to the lowest id. */
const distribute = (total: bigint, items: ReadonlyArray<{ id: string; exact: R.Rational }>): Map<string, bigint> => {
  const out = new Map(items.map((i) => [i.id, R.floor(i.exact)] as const))
  let left = total - sumB(out.values())
  const order = items
    .map((i) => ({ id: i.id, frac: R.frac(i.exact) }))
    .filter((i) => !R.isZero(i.frac))
    .sort((a, b) => R.cmp(b.frac, a.frac) || byId(a.id, b.id))
  for (const o of order) {
    if (left <= 0n) break
    out.set(o.id, out.get(o.id)! + 1n)
    left -= 1n
  }
  return out
}

interface State {
  readonly l: ResolvedLine
  merch: bigint
  itemDisc: bigint
  orderDisc: bigint
  itemCharge: bigint
}

export const calculate = (o: ResolvedOrder): Calculated => {
  const { options } = o
  const rp = options.rounding.price
  const rd = options.rounding.discount
  const rt = options.rounding.tax
  const bucket = options.inclusiveBackOut === "bucket"
  // a gross-running line keeps VAT-inclusive amounts until the bucket back-out; every other line runs on net
  const onGross = (l: ResolvedLine): boolean => bucket && l.priceIncludesTax
  const convRate = (l: ResolvedLine): number => (onGross(l) ? 0 : rateOf(l))
  const upRate = (l: ResolvedLine): number => (onGross(l) ? rateOf(l) : 0)
  const grossUp = (l: ResolvedLine, n: bigint, mode: R.RoundingMode): bigint => (onGross(l) ? R.round(R.mul(R.int(n), grossFactor(rateOf(l))), mode) : n)
  const caps = (s: { readonly l: ResolvedLine }, c: { readonly minNet?: bigint; readonly maxNet?: bigint }, mode: R.RoundingMode) => ({
    ...(c.minNet === undefined ? {} : { minNet: grossUp(s.l, c.minNet, mode) }),
    ...(c.maxNet === undefined ? {} : { maxNet: grossUp(s.l, c.maxNet, mode) })
  })
  const st: Array<State> = [...o.lines]
    .sort((a, b) => byId(a.id, b.id))
    .map((l) => ({ l, merch: merchandise(l, rp, onGross(l)), itemDisc: 0n, orderDisc: 0n, itemCharge: 0n }))
  const byLine = new Map(st.map((s) => [s.l.id, s] as const))

  // 1. item discounts, in order, each on the running net
  const rawLineDiscounts: Array<{ id: string; lineId: string; requested: bigint; applied: bigint }> = []
  const rem = new Map<string, bigint>() // net left to discount or charge against, per line
  for (const s of st) {
    let cur = s.merch
    const u = unitsOf(s.l)
    let runBase: bigint | undefined // additive percentages all take their share of this
    for (const d of s.l.discounts) {
      if (d.stack !== "additive") runBase = undefined
      else runBase ??= cur
      const raw = d._tag === "Percent"
        ? R.round(R.mul(R.int(runBase ?? cur), bps(d.bps)), rd)
        : fixedNet(d.amount, d.basis, d.per === "unit", u, convRate(s.l), rd, upRate(s.l))
      const requested = d.maxNet === undefined ? raw : minB(raw, grossUp(s.l, d.maxNet, rd))
      const applied = minB(requested, cur)
      cur -= applied
      s.itemDisc += applied
      rawLineDiscounts.push({ id: d.id, lineId: s.l.id, requested, applied })
    }
    rem.set(s.l.id, cur)
  }

  // 2. order discounts, in order, allocated over eligible lines by largest remainder
  const rawOrderDiscounts: Array<{
    id: string; requestedAmount: bigint; requestedBasis: "exclusive" | "inclusive"
    shares: ReadonlyArray<readonly [string, bigint]>; grossShares?: ReadonlyArray<readonly [string, bigint]>
  }> = []
  // an exclusive order amount or cap, in the running unit of the lines it reaches (gross for gross-running lines)
  const upBy = (elig: ReadonlyArray<State>, n: bigint): bigint => {
    const w = sumB(elig.map((s) => rem.get(s.l.id)!))
    if (w === 0n || !elig.some((s) => onGross(s.l))) return n
    const f = R.div(R.sum(elig.map((s) => R.mul(R.int(rem.get(s.l.id)!), onGross(s.l) ? grossFactor(rateOf(s.l)) : R.one))), R.int(w))
    return R.round(R.mul(R.int(n), f), rd)
  }
  let addSnap: Map<string, bigint> | undefined // remaining nets when a run of additive discounts began
  for (const d of o.discounts) {
    if (d.stack !== "additive") addSnap = undefined
    else addSnap ??= new Map(rem)
    const elig = st.filter((s) => d.eligible === undefined || d.eligible.includes(s.l.id))
    const base = new Map(elig.map((s) => [s.l.id, rem.get(s.l.id)!] as const))
    const W = sumB(base.values())
    const shares: Array<readonly [string, bigint]> = []
    let requestedAmount: bigint
    let requestedBasis: "exclusive" | "inclusive" = "exclusive"
    let grossShares: ReadonlyArray<readonly [string, bigint]> | undefined
    if (d._tag === "Amount" && d.basis === "inclusive") {
      requestedBasis = "inclusive"
      requestedAmount = d.amount
      const g = elig.map((s) => ({ id: s.l.id, weight: R.mul(R.int(base.get(s.l.id)!), grossFactor(convRate(s.l))) }))
      const Wg = R.floor(R.sum(g.map((x) => x.weight)))
      grossShares = allocate(minB(d.amount, Wg), g)
      for (const [id, grossShare] of grossShares) {
        const s = byLine.get(id)!
        shares.push([id, minB(base.get(id)!, R.round(R.div(R.int(grossShare), grossFactor(convRate(s.l))), rd))])
      }
    } else {
      const raw = d._tag === "Percent" ? R.round(R.mul(R.int(addSnap === undefined ? W : sumB(elig.map((s) => addSnap!.get(s.l.id)!))), bps(d.bps)), rd) : upBy(elig, d.amount)
      requestedAmount = d.maxNet === undefined ? raw : minB(raw, upBy(elig, d.maxNet))
      shares.push(...allocate(minB(requestedAmount, W), elig.map((s) => ({ id: s.l.id, weight: R.int(base.get(s.l.id)!) }))))
    }
    for (const [id, net] of shares) {
      const s = byLine.get(id)!
      s.orderDisc += net
      rem.set(id, rem.get(id)! - net)
    }
    rawOrderDiscounts.push({ id: d.id, requestedAmount, requestedBasis, shares, ...(grossShares ? { grossShares } : {}) })
  }

  // 3. item charges, after discounts so percentage charges see the allocated order discounts
  const rawLineCharges: Array<{ id: string; lineId: string; amt: bigint }> = []
  for (const s of st) {
    const u = unitsOf(s.l)
    let prior = 0n
    for (const c of s.l.charges) {
      const after = rem.get(s.l.id)!
      const raw = c._tag === "Percent"
        ? R.round(R.mul(R.int(c.of === "beforeDiscounts" ? s.merch : c.of === "afterCharges" ? after + prior : after), bps(c.bps)), rp)
        : fixedNet(c.amount, c.basis, c.per === "unit", u, convRate(s.l), rp, upRate(s.l))
      const amt = clamp(raw, caps(s, c, rp))
      prior += amt
      s.itemCharge += amt
      rawLineCharges.push({ id: c.id, lineId: s.l.id, amt })
    }
  }

  // 3b. back out: each (category, rate, inclusive levies) bucket of gross-running lines becomes net once, spread by
  // largest remainder. Every record below is then converted line by line at net / gross; a line's parts are rounded
  // with their own mode and merchandise takes the remainder, so the parts always add up to the line's net.
  const netOf = new Map<string, bigint>()
  const ratio = new Map<string, R.Rational>()
  const groups = new Map<string, Array<State>>()
  for (const s of st) {
    if (!onGross(s.l)) continue
    const k = [taxKey(s.l.tax), ...inclusiveLevies(s.l).map(levyKey).sort()].join("|")
    groups.set(k, [...(groups.get(k) ?? []), s])
  }
  const running = (s: State): bigint => s.merch - s.itemDisc - s.orderDisc + s.itemCharge
  for (const g of groups.values()) {
    const first = g[0]!.l
    const net = backOut(sumB(g.map(running)), first.tax.bps, inclusiveLevies(first).map((x) => x.bps), rt)
    for (const [id, n] of allocate(net, g.map((s) => ({ id: s.l.id, weight: R.int(running(s)) })))) {
      const s = byLine.get(id)!
      netOf.set(id, n)
      ratio.set(id, running(s) === 0n ? R.div(R.one, grossFactor(rateOf(s.l))) : R.make(n, running(s)))
    }
  }
  const conv = (id: string, v: bigint, mode: R.RoundingMode): bigint => {
    const r = ratio.get(id)
    return r === undefined ? v : R.round(R.mul(R.int(v), r), mode)
  }
  for (const s of st) {
    s.itemDisc = 0n
    s.orderDisc = 0n
    s.itemCharge = 0n
  }
  const lineDiscounts: Array<Applied> = rawLineDiscounts.map((r) => {
    const requested = conv(r.lineId, r.requested, rd)
    const applied = conv(r.lineId, r.applied, rd)
    byLine.get(r.lineId)!.itemDisc += applied
    return { scope: "line", kind: "discount", id: r.id, lineId: r.lineId, amount: -applied, requestedNet: requested, appliedNet: applied, unappliedNet: requested - applied }
  })
  const lineCharges: Array<Applied> = rawLineCharges.map((r) => {
    const amt = conv(r.lineId, r.amt, rp)
    byLine.get(r.lineId)!.itemCharge += amt
    return { scope: "line", kind: "charge", id: r.id, lineId: r.lineId, amount: amt, appliedNet: amt }
  })
  const orderDiscounts: Array<Applied> = []
  const docDiscounts: Array<{ id: string; tax: Tax; net: bigint }> = []
  for (const r of rawOrderDiscounts) {
    const shares = r.shares.map(([id, v]) => [id, conv(id, v, rd)] as const)
    for (const [id, net] of shares) byLine.get(id)!.orderDisc += net
    const appliedNet = sumB(shares.map(([, n]) => n))
    const appliedRun = sumB(r.shares.map(([, n]) => n))
    const requestedAmount = r.requestedBasis === "inclusive" || appliedRun === 0n ? r.requestedAmount : R.round(R.make(r.requestedAmount * appliedNet, appliedRun), rd)
    const perBucket = new Map<string, { tax: Tax; net: bigint }>()
    for (const [id, net] of shares) {
      const t = byLine.get(id)!.l.tax
      const k = taxKey(t)
      perBucket.set(k, { tax: t, net: (perBucket.get(k)?.net ?? 0n) + net })
    }
    for (const b of [...perBucket.values()].sort((a, c) => taxOrder(a.tax, c.tax))) docDiscounts.push({ id: r.id, ...b })
    orderDiscounts.push({
      scope: "order", kind: "discount", id: r.id, amount: -appliedNet,
      requestedAmount, requestedBasis: r.requestedBasis, appliedNet,
      allocations: shares.map(([lineId, net]) => ({ lineId, net })),
      ...(r.grossShares ? {
        grossAllocations: r.grossShares.map(([lineId, g]) => ({ lineId, gross: g })),
        appliedGross: sumB(r.grossShares.map(([, g]) => g))
      } : {})
    })
  }
  for (const [id, n] of netOf) {
    const s = byLine.get(id)!
    s.merch = n + s.itemDisc + s.orderDisc - s.itemCharge
    rem.set(id, n - s.itemCharge)
  }

  const inv = (s: State): bigint => s.merch - s.itemDisc + s.itemCharge
  const eff = (s: State): bigint => inv(s) - s.orderDisc

  // 4. order charges, in order; percentage bases per `of`, never including themselves
  const docCharges: Array<{ id: string; tax: Tax; net: bigint }> = []
  const docLevies: Array<ReadonlyArray<Levy>> = [] // by index of docCharges
  const unapportioned: Array<string> = []
  let priorOrder = 0n
  for (const c of o.charges) {
    const elig = st.filter((s) => c.eligible === undefined || c.eligible.includes(s.l.id))
    const discounted = sumB(elig.map((s) => rem.get(s.l.id)!))
    let net: bigint
    if (c._tag === "Percent") {
      const base = c.of === "beforeDiscounts" ? sumB(elig.map((s) => s.merch))
        : c.of === "afterItemCharges" ? discounted + sumB(elig.map((s) => s.itemCharge))
        : c.of === "afterCharges" ? discounted + sumB(elig.map((s) => s.itemCharge)) + priorOrder
        : discounted
      net = R.round(R.mul(R.int(base), bps(c.bps)), rp)
    } else {
      const rate = (c.tax === undefined || c.tax === "proportional" ? 0 : c.tax.bps) + levyBps(c.levies ?? [])
      net = fixedNet(c.amount, c.basis, false, R.one, rate, rp)
    }
    net = clamp(net, c)
    priorOrder += net
    if (c.tax === "proportional" || c.tax === undefined) {
      // the charge follows the tax classes of the lines it is for (its eligible lines), weighted by their value
      const weights = new Map<string, { tax: Tax; w: bigint }>()
      for (const s of elig) {
        const k = taxKey(s.l.tax)
        weights.set(k, { tax: s.l.tax, w: (weights.get(k)?.w ?? 0n) + eff(s) })
      }
      const buckets = [...weights.entries()].filter(([, v]) => v.w > 0n).sort((a, b) => taxOrder(a[1].tax, b[1].tax))
      if (buckets.length === 0) {
        if (net !== 0n) unapportioned.push(c.id) // never drop a fee silently
        continue
      }
      const split = allocate(net, buckets.map(([k, v]) => ({ id: k, weight: R.int(v.w) })))
      for (const [k, v] of buckets) {
        docCharges.push({ id: c.id, tax: v.tax, net: split.find(([id]) => id === k)![1] })
        docLevies.push(c.levies ?? [])
      }
    } else {
      docCharges.push({ id: c.id, tax: c.tax, net })
      docLevies.push(c.levies ?? [])
    }
  }

  // 5. VAT per (category, rate) bucket, rounded once; lines and charges get their attributed share
  const buckets = new Map<string, { tax: Tax; net: bigint }>()
  const add = (t: Tax, n: bigint) => {
    const k = taxKey(t)
    buckets.set(k, { tax: t, net: (buckets.get(k)?.net ?? 0n) + n })
  }
  for (const s of st) add(s.l.tax, eff(s))
  for (const c of docCharges) add(c.tax, c.net)
  const taxes = [...buckets.values()].sort((a, b) => taxOrder(a.tax, b.tax)).map((b) => ({
    tax: b.tax, net: b.net, vat: R.round(R.mul(R.int(b.net), bps(b.tax.bps)), rt)
  }))
  const lineAttr = new Map<string, bigint>()
  const chargeAttr = new Map<number, bigint>()
  for (const b of taxes) {
    const items = [
      ...st.filter((s) => sameTax(s.l.tax, b.tax)).map((s) => ({ id: `0:${s.l.id}`, exact: R.mul(R.int(eff(s)), bps(b.tax.bps)) })),
      ...docCharges.flatMap((c, i) => sameTax(c.tax, b.tax) ? [{ id: `1:${String(i).padStart(8, "0")}`, exact: R.mul(R.int(c.net), bps(b.tax.bps)) }] : [])
    ]
    for (const [id, v] of distribute(b.vat, items)) {
      if (id.startsWith("0:")) lineAttr.set(id.slice(2), v)
      else chargeAttr.set(Number(id.slice(2)), v)
    }
  }

  // 5b. levies: each on its own base (the line's effective net, the charge's net), never on VAT or another levy
  const levyBase = new Map<string, { levy: Levy; net: bigint }>()
  const carriers: Array<{ ref: string; net: bigint; levies: ReadonlyArray<Levy> }> = [
    ...st.map((s) => ({ ref: `0:${s.l.id}`, net: eff(s), levies: s.l.levies })),
    ...docCharges.map((c, i) => ({ ref: `1:${String(i).padStart(8, "0")}`, net: c.net, levies: docLevies[i]! }))
  ]
  for (const c of carriers) {
    for (const lv of c.levies) {
      const k = levyKey(lv)
      levyBase.set(k, { levy: lv, net: (levyBase.get(k)?.net ?? 0n) + c.net })
    }
  }
  const levies = [...levyBase.entries()]
    .sort(([, a], [, b]) => byId(a.levy.id, b.levy.id) || a.levy.bps - b.levy.bps)
    .map(([k, b]) => ({
      k, id: b.levy.id, ...(b.levy.name === undefined ? {} : { name: b.levy.name }), bps: b.levy.bps,
      net: b.net, amount: R.round(R.mul(R.int(b.net), bps(b.levy.bps)), rt)
    }))
  const levyShare = new Map<string, Array<{ id: string; bps: number; amount: bigint }>>() // carrier ref → its shares
  for (const b of levies) {
    const items = carriers.filter((c) => c.levies.some((lv) => levyKey(lv) === b.k)).map((c) => ({ id: c.ref, exact: R.mul(R.int(c.net), bps(b.bps)) }))
    for (const [ref, amount] of distribute(b.amount, items)) levyShare.set(ref, [...(levyShare.get(ref) ?? []), { id: b.id, bps: b.bps, amount }])
  }
  const levyOf = (ref: string) => {
    const shares = levyShare.get(ref)
    return shares === undefined ? {} : { levies: shares }
  }
  const sumShares = (ref: string): bigint => sumB((levyShare.get(ref) ?? []).map((x) => x.amount))

  const lines: Array<PricedLine> = st.map((s) => {
    const attributedVat = lineAttr.get(s.l.id) ?? 0n
    return {
      id: s.l.id,
      ...(s.l.name === undefined ? {} : { name: s.l.name }),
      quantity: s.l.quantity, unit: s.l.unit, tax: s.l.tax,
      merchandiseNet: s.merch, itemDiscountNet: s.itemDisc, orderDiscountNet: s.orderDisc, itemChargeNet: s.itemCharge,
      invoiceNet: inv(s), effectiveNet: eff(s),
      lineVat: R.round(R.mul(R.int(inv(s)), bps(s.l.tax.bps)), rt),
      attributedVat, attributedGross: eff(s) + attributedVat + sumShares(`0:${s.l.id}`), ...levyOf(`0:${s.l.id}`)
    }
  })

  // 6. totals, settlement, quote
  const lineNetTotal = sumB(st.map(inv))
  const documentDiscountNet = sumB(st.map((s) => s.orderDisc))
  const documentChargeNet = sumB(docCharges.map((c) => c.net))
  const taxExclusive = lineNetTotal - documentDiscountNet + documentChargeNet
  const vat = sumB(taxes.map((t) => t.vat))
  const levy = sumB(levies.map((b) => b.amount))
  const taxInclusive = taxExclusive + vat + levy
  const before = taxInclusive - o.prepaid + o.payableRounding
  let cashRounding = 0n
  const cr = o.cashRounding
  if (cr && (cr.only === undefined || (o.paymentMethod !== undefined && cr.only.includes(o.paymentMethod)))) {
    const q = R.make(before, cr.increment)
    cashRounding = (cr.mode === "up" ? R.round(q, "ceil") : cr.mode === "down" ? R.round(q, "floor") : R.round(q, rp)) * cr.increment - before
  }
  const tip = o.tip === undefined ? 0n
    : "amount" in o.tip ? o.tip.amount
    : R.round(R.mul(R.int(o.tip.of === "afterTax" ? taxInclusive : taxExclusive), bps(o.tip.bps)), rp)
  const payable = before + cashRounding + tip

  return {
    unapportioned,
    lines,
    documentDiscounts: docDiscounts,
    documentCharges: docCharges.map((c, i) => ({ ...c, attributedVat: chargeAttr.get(i) ?? 0n, ...levyOf(`1:${String(i).padStart(8, "0")}`) })),
    taxes,
    levies: levies.map(({ k: _k, ...b }) => b),
    adjustments: [...lineDiscounts, ...orderDiscounts, ...lineCharges],
    totals: {
      lineNetTotal, documentDiscountNet, documentChargeNet, taxExclusive, vat, ...(levies.length === 0 ? {} : { levy }), taxInclusive,
      prepaid: o.prepaid, payableRounding: o.payableRounding, cashRounding, tip, payable
    },
    ...(o.quotedPayable === undefined ? {} : {
      quote: { quotedPayable: o.quotedPayable, difference: payable - o.quotedPayable, canCapture: payable === o.quotedPayable }
    })
  }
}

const sameTax = (a: Tax, b: Tax): boolean => a.category === b.category && a.bps === b.bps
const taxOrder = (a: Tax, b: Tax): number => (a.category < b.category ? -1 : a.category > b.category ? 1 : a.bps - b.bps)
