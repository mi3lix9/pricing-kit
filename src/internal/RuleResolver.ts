/**
 * Rule resolution: runs before the arithmetic. It decides which rules apply to
 * which lines and attaches them to the `ResolvedOrder` as ordinary discounts and
 * charges, so `calculate` never knows a rule existed.
 *
 * - A rule is **line-class** when it is a fixed amount `per` line or unit, or a
 *   percentage with `on`: it becomes a line discount or charge on each line it
 *   applies to. Otherwise it is **order-class**: an order discount or charge with
 *   `eligible` set to the lines it applies to (absent when that is every line).
 * - Per line and rule: blocked > applied by staff > automatic match. Then the
 *   gates (`valid`, `hours`, `conditions`), then the trigger. Applying by staff
 *   skips the trigger, and on a line it also skips `on`.
 * - Discounts are tried by priority (high first, ties by id); see `Rule` for
 *   `combinesWith`, `stopAfter` and conflicts. Charges never combine or conflict.
 */
import { DateTime, Option } from "effect"
import * as Result from "effect/Result"
import type { Charge } from "../Charge.js"
import type { Discount } from "../Discount.js"
import { InvalidInput, issue, type Issue, RuleConflict } from "../Errors.js"
import * as Match from "../Match.js"
import type { Available, Explained, Reason } from "../Order/Model.js"
import type { Input } from "../Order/Model.js"
import { DAYS } from "../Rule.js"
import { type Ref, refId, type Rule } from "../RuleRef.js"
import { calculate } from "./Calc.js"
import type { ResolvedOrder } from "./Resolved.js"

export interface RulesContext {
  readonly rules: ReadonlyArray<Rule>
  readonly pricedAt: DateTime.Utc
  readonly source: "provided" | "none"
}

/** A rule that ended up on the order, for the `ineffective` check after the arithmetic. */
export interface Application {
  readonly id: string
  readonly kind: "discount" | "charge"
  readonly cls: "line" | "order"
  readonly lines: ReadonlyArray<string>
}

export interface Resolution {
  readonly order: ResolvedOrder
  readonly applications: ReadonlyArray<Application>
  readonly available: ReadonlyArray<Available>
  readonly explain: ReadonlyArray<Explained>
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const kindOf = (r: Rule): "discount" | "charge" => (r.kind === "charge" ? "charge" : "discount")
const classOf = (r: Rule): "line" | "order" =>
  r._tag === "Amount" ? (r.per === "order" ? "order" : "line") : r.on === undefined ? "order" : "line"

const distance = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]!
}

const didYouMean = (id: string, known: ReadonlyArray<string>): string => {
  const best = [...known].sort((a, b) => distance(id, a) - distance(id, b) || cmp(a, b))[0]
  if (best !== undefined && distance(id.toLowerCase(), best.toLowerCase()) <= Math.max(2, Math.floor(id.length / 3))) {
    return `Did you mean ${JSON.stringify(best)}?`
  }
  return known.length === 0 ? "No rules are provided: add Rules.layer([...])" : `Known rules: ${known.map((k) => JSON.stringify(k)).join(", ")}`
}

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

const compatible = (a: Rule, b: Rule): boolean =>
  (a.combinesWith === undefined || a.combinesWith.includes(classOf(b))) &&
  (b.combinesWith === undefined || b.combinesWith.includes(classOf(a)))

export const resolveRules = (
  input: Input, order: ResolvedOrder, ctx: RulesContext
): Result.Result<Resolution, InvalidInput | RuleConflict> => {
  const { rules, pricedAt } = ctx
  const issues: Array<Issue> = []
  const byId = new Map<string, Rule>()
  rules.forEach((r, i) => {
    if (r.kind === undefined) {
      issues.push(issue("rule.kindMissing", ["rules", i], `Rule ${JSON.stringify(r.id)} does not say whether it is a discount or a charge`, "Build rules with Discount.percent(...) / Charge.amount(...), which set kind"))
    }
    if (byId.has(r.id)) issues.push(issue("rule.duplicateId", ["rules", i, "id"], `Duplicate rule id ${JSON.stringify(r.id)}`, "Rule ids must be unique"))
    byId.set(r.id, r)
  })
  const known = [...byId.keys()]
  const lookup = (ref: Ref, path: ReadonlyArray<string | number>): string | undefined => {
    const id = refId(ref)
    if (byId.has(id)) return id
    issues.push(issue("ref.unknown", [...path], `No rule ${JSON.stringify(id)}`, didYouMean(id, known)))
    return undefined
  }
  const orderApply = new Set<string>()
  ;(input.apply ?? []).forEach((r, i) => { const id = lookup(r, ["apply", i]); if (id !== undefined) orderApply.add(id) })
  const lineApply = new Map<string, Set<string>>()
  const lineBlock = new Map<string, Set<string>>()
  input.lines.forEach((l, li) => {
    const a = new Set<string>()
    const b = new Set<string>()
    ;(l.apply ?? []).forEach((r, i) => { const id = lookup(r, ["lines", li, "apply", i]); if (id !== undefined) a.add(id) })
    ;(l.block ?? []).forEach((r, i) => { const id = lookup(r, ["lines", li, "block", i]); if (id !== undefined) b.add(id) })
    lineApply.set(l.id, a)
    lineBlock.set(l.id, b)
  })

  // Order-wide facts the gates read
  let local: DateTime.DateTime.PartsWithWeekday | undefined
  if (rules.some((r) => r.hours !== undefined && r.hours.length > 0)) {
    const zoned = DateTime.makeZoned(pricedAt, { timeZone: order.options.timeZone })
    if (Option.isNone(zoned)) {
      issues.push(issue("options.timeZone", ["options", "timeZone"], `Unknown time zone ${JSON.stringify(order.options.timeZone)}`, "Use an IANA zone such as \"Asia/Riyadh\""))
    } else {
      local = DateTime.toParts(zoned.value)
    }
  }
  if (issues.length > 0) return Result.fail(new InvalidInput({ issues }))

  const codes = new Set((input.codes ?? []).map((c) => c.toLowerCase()))
  let subtotal: bigint | undefined
  const subtotalNet = (): bigint =>
    subtotal ??= calculate({ ...order, discounts: [], charges: [], lines: order.lines.map((l) => ({ ...l, charges: [] })) }).totals.lineNetTotal
  const now = DateTime.toEpochMillis(pricedAt)

  const gate = (r: Rule): Reason | undefined => {
    if (r.valid?.from !== undefined && now < DateTime.toEpochMillis(r.valid.from)) return "notStarted"
    if (r.valid?.until !== undefined && now >= DateTime.toEpochMillis(r.valid.until)) return "ended"
    if (r.hours !== undefined && r.hours.length > 0 && local !== undefined) {
      const t = local.hour * 60 + local.minute
      const has = (h: { readonly days: ReadonlyArray<string> }, d: number) => h.days.includes(DAYS[d]!)
      const inside = r.hours.some((h) => {
        const from = minutes(h.from)
        const until = minutes(h.until)
        return from < until ? has(h, local!.weekDay) && t >= from && t < until
          : (has(h, local!.weekDay) && t >= from) || (has(h, (local!.weekDay + 6) % 7) && t < until)
      })
      if (!inside) return "outsideHours"
    }
    const c = r.conditions
    if (c?.minSubtotal !== undefined && subtotalNet() < c.minSubtotal) return "minNotMet"
    if (c?.customerGroups !== undefined && c.customerGroups.length > 0 && !c.customerGroups.some((g) => (input.customer?.groups ?? []).includes(g))) return "groupNotMet"
    if (c?.channels !== undefined && c.channels.length > 0 && (input.channel === undefined || !c.channels.includes(input.channel))) return "channelNotMet"
    return undefined
  }

  const lines = [...input.lines].sort((a, b) => cmp(a.id, b.id))
  const sorted = [...rules].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || cmp(a.id, b.id))
  const explain = new Map<string, { e: Omit<Explained, "lines">; lines: Set<string> }>()
  const note = (r: Rule, reason: Reason, lineId: string) => {
    const key = `${r.id}|${reason}`
    const hit = explain.get(key) ?? { e: { id: r.id, kind: kindOf(r), reason }, lines: new Set<string>() }
    hit.lines.add(lineId)
    explain.set(key, hit)
  }
  const available = new Map<string, Array<string>>()
  const accepted = new Map<string, Array<Rule>>(lines.map((l) => [l.id, []]))
  const stopped = new Set<string>()
  const appliedOn = new Map<string, Array<string>>() // rule id → line ids

  for (const r of sorted) {
    for (const l of lines) {
      const byStaff = orderApply.has(r.id) || lineApply.get(l.id)!.has(r.id)
      const facts = { item: l.item, tags: l.tags }
      const matched = (lineApply.get(l.id)!.has(r.id)) ||
        ((r.on === undefined || Match.test(r.on, facts)) && (r.exclude === undefined || !Match.test(r.exclude, facts)))
      if (!matched) continue
      if (lineBlock.get(l.id)!.has(r.id)) { note(r, "blocked", l.id); continue }
      const failed = gate(r)
      if (failed !== undefined) { note(r, failed, l.id); continue }
      if (!byStaff) {
        const t = r.trigger ?? "automatic"
        if (t === "manual") {
          note(r, "manualNotApplied", l.id)
          available.set(l.id, [...(available.get(l.id) ?? []), r.id])
          continue
        }
        if (typeof t === "object" && !codes.has(t.code.toLowerCase())) { note(r, "codeNotEntered", l.id); continue }
      }
      if (kindOf(r) === "discount") {
        if (stopped.has(l.id)) { note(r, "lostToCombination", l.id); continue }
        const clash = accepted.get(l.id)!.find((a) => !compatible(a, r))
        if (clash !== undefined) {
          if ((clash.priority ?? 0) === (r.priority ?? 0)) return Result.fail(new RuleConflict({ rules: [clash.id, r.id], lineId: l.id }))
          note(r, "lostToCombination", l.id)
          continue
        }
        accepted.get(l.id)!.push(r)
        if (r.stopAfter === true) stopped.add(l.id)
      }
      appliedOn.set(r.id, [...(appliedOn.get(r.id) ?? []), l.id])
    }
  }

  // Attach to the order, in priority order
  const addLine = new Map<string, { discounts: Array<Discount>; charges: Array<Charge> }>(order.lines.map((l) => [l.id, { discounts: [], charges: [] }]))
  const orderDiscounts: Array<Discount> = []
  const orderCharges: Array<Charge> = []
  const applications: Array<Application> = []
  for (const r of sorted) {
    const on = appliedOn.get(r.id)
    if (on === undefined) continue
    const cls = classOf(r)
    const kind = kindOf(r)
    applications.push({ id: r.id, kind, cls, lines: on })
    if (cls === "line") {
      for (const id of on) (kind === "discount" ? addLine.get(id)!.discounts : addLine.get(id)!.charges).push(r as never)
    } else {
      const copy = { ...r, ...(on.length === lines.length ? {} : { eligible: on }) }
      ;(kind === "discount" ? orderDiscounts : orderCharges).push(copy as never)
    }
  }

  const resolved: ResolvedOrder = {
    ...order,
    lines: order.lines.map((l) => {
      const add = addLine.get(l.id)!
      return add.discounts.length === 0 && add.charges.length === 0 ? l
        : { ...l, discounts: [...l.discounts, ...add.discounts], charges: [...l.charges, ...add.charges] }
    }),
    discounts: [...order.discounts, ...orderDiscounts],
    charges: [...order.charges, ...orderCharges]
  }
  return Result.succeed({
    order: resolved,
    applications,
    available: [...available.entries()].sort((a, b) => cmp(a[0], b[0])).map(([lineId, ids]) => ({ lineId, rules: ids })),
    explain: [...explain.values()].map((x) => ({ ...x.e, lines: [...x.lines].sort(cmp) }))
  })
}
