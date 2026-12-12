/**
 * Rules: matching, schedules, codes, manual apply and block, conditions,
 * combining, explain, loaders and JSON. Lines carry no tax (`Taxes.none`), so a
 * line's net is its price and every expected value is plain integer arithmetic
 * written out in the comments.
 */
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Charge, Currency, Discount, Match, Order, Pricing, Rules, Tax, Taxes } from "../../src/index.js"
import { Rule } from "../../src/RuleRef.js"

type Rules = ReadonlyArray<Rule>
const base = Layer.mergeAll(Pricing.layer({}), Taxes.none)
const SAR = Currency.SAR
const at = (iso: string) => DateTime.makeUnsafe(iso)

const line = (id: string, unitPrice: bigint, over: Partial<Order.Line> = {}): Order.Line => ({ id, quantity: 1, unitPrice, ...over })
const order = (lines: ReadonlyArray<Order.Line>, over: Partial<Order.Input> = {}): Order.Input => ({ currency: SAR, lines, ...over })

const price = (input: Order.Input, rules: Rules = [], timeZone?: string) =>
  Order.price(input).pipe(
    Rules.with(rules),
    timeZone === undefined ? (e) => e : Pricing.withOptions({ timeZone }),
    Effect.provide(base)
  )
const fail = (input: Order.Input, rules: Rules = []) => Effect.flip(price(input, rules))
const applied = (p: Order.Priced, id: string) => p.adjustments.some((a) => a.id === id && a.appliedNet !== 0n)
const reasons = (p: Order.Priced) => p.explain.map((e) => [e.id, e.reason])

describe("Match", () => {
  const burger = { item: { id: "burger", variant: "double", categories: ["mains", "beef"] }, tags: ["grill"] }
  const water = { item: { id: "water", categories: ["drinks"] } }

  it("tests items, variants, categories and tags", () => {
    expect(Match.test(Match.all, {})).toBe(true)
    expect(Match.test(Match.items(["burger"]), burger)).toBe(true)
    expect(Match.test(Match.items(["burger"]), water)).toBe(false)
    expect(Match.test(Match.variants(["burger:double"]), burger)).toBe(true)
    expect(Match.test(Match.variants(["burger:single"]), burger)).toBe(false)
    expect(Match.test(Match.variants(["water:"]), water)).toBe(false)
    expect(Match.test(Match.categories(["beef", "x"]), burger)).toBe(true)
    expect(Match.test(Match.categories(["mains"]), water)).toBe(false)
    expect(Match.test(Match.tags(["grill"]), burger)).toBe(true)
    expect(Match.test(Match.tags(["grill"]), water)).toBe(false)
    expect(Match.test(Match.items(["burger"]), {})).toBe(false)
  })

  it("composes with any, every and not", () => {
    const m = Match.every([Match.categories(["mains"]), Match.not(Match.tags(["spicy"]))])
    expect(Match.test(m, burger)).toBe(true)
    expect(Match.test(m, { ...burger, tags: ["spicy"] })).toBe(false)
    expect(Match.test(Match.any([Match.items(["water"]), Match.tags(["grill"])]), burger)).toBe(true)
    expect(Match.test(Match.any([]), burger)).toBe(false)
    expect(Match.test(Match.every([]), burger)).toBe(true)
  })

  it("round-trips through JSON", () => {
    const m = Match.every([Match.any([Match.items(["a"]), Match.variants(["a:b"])]), Match.not(Match.categories(["c"])), Match.tags(["t"]), Match.all])
    const back = Schema.decodeUnknownSync(Match.Match)(JSON.parse(JSON.stringify(Schema.encodeSync(Match.Match)(m))))
    expect(back).toEqual(m)
  })
})

describe("rule values", () => {
  it("round-trip through JSON, dates and bigints included, and keep discounts and charges apart", () => {
    const d = Discount.percent({
      id: "happy", bps: 2000, on: Match.categories(["drinks"]), exclude: Match.items(["water"]), trigger: { code: "HH" },
      valid: { from: at("2027-03-01T00:00:00Z"), until: at("2027-04-01T00:00:00Z") },
      hours: [{ days: ["SU", "MO"], from: "16:00", until: "19:00" }],
      conditions: { minSubtotal: 5000n, customerGroups: ["staff"], channels: ["pos"] },
      priority: 3, combinesWith: ["order"], stopAfter: true, stack: "additive"
    })
    const c = Charge.percent({ id: "svc", bps: 1000, tax: "proportional", trigger: "manual" })
    const back = (r: Rule) => Schema.decodeUnknownSync(Rule)(JSON.parse(JSON.stringify(Schema.encodeSync(Rule)(r))))
    expect(back(d)).toEqual(d)
    expect(back(c)).toEqual(c)
    expect(back(c).kind).toBe("charge")
    expect(JSON.stringify(Schema.encodeSync(Rule)(d))).toContain("2027-03-01T00:00:00.000Z")
  })
})

describe("schedules", () => {
  const weekdays = ["MO", "TU", "WE", "TH", "FR"] as const
  const happy = Discount.percent({ id: "hh", bps: 2000, hours: [{ days: weekdays, from: "16:00", until: "19:00" }] })
  const sale = (iso: string, tz: string, rule: Rule = happy) => price(order([line("a", 1000n)], { at: at(iso) }), [rule], tz)

  it.effect("hours are local to Options.timeZone and half-open: Riyadh is UTC+3, so 16:00 is 13:00Z (2027-03-01 is a Monday)", () =>
    Effect.gen(function*() {
      const hit = (iso: string) => sale(iso, "Asia/Riyadh").pipe(Effect.map((p) => applied(p, "hh")))
      expect(yield* hit("2027-03-01T12:59:00Z")).toBe(false) // 15:59
      expect(yield* hit("2027-03-01T13:00:00Z")).toBe(true) // 16:00
      expect(yield* hit("2027-03-01T15:59:00Z")).toBe(true) // 18:59
      expect(yield* hit("2027-03-01T16:00:00Z")).toBe(false) // 19:00
      expect(yield* hit("2027-03-06T13:00:00Z")).toBe(false) // Saturday
      expect(yield* hit("2027-03-07T13:00:00Z")).toBe(false) // Sunday
      const p = yield* sale("2027-03-01T13:00:00Z", "Asia/Riyadh")
      expect(p.totals.payable).toBe(800n) // 1000 − 20%
    }))

  it.effect("the same instant is another day in another zone: Monday 22:00Z is Tuesday 01:00 in Riyadh", () =>
    Effect.gen(function*() {
      const tue = Discount.percent({ id: "tue", bps: 1000, hours: [{ days: ["TU"], from: "00:00", until: "02:00" }] })
      const when = "2027-03-01T22:00:00Z"
      expect(applied(yield* sale(when, "Asia/Riyadh", tue), "tue")).toBe(true)
      expect(applied(yield* sale(when, "UTC", tue), "tue")).toBe(false)
    }))

  it.effect("a window that passes midnight belongs to the day it starts", () =>
    Effect.gen(function*() {
      const late = Discount.percent({ id: "late", bps: 1000, hours: [{ days: ["MO"], from: "22:00", until: "02:00" }] })
      const hit = (iso: string) => sale(iso, "UTC", late).pipe(Effect.map((p) => applied(p, "late")))
      expect(yield* hit("2027-03-01T21:59:00Z")).toBe(false) // Mon 21:59
      expect(yield* hit("2027-03-01T23:00:00Z")).toBe(true) // Mon 23:00
      expect(yield* hit("2027-03-02T01:59:00Z")).toBe(true) // Tue 01:59, the Monday window
      expect(yield* hit("2027-03-02T02:00:00Z")).toBe(false) // Tue 02:00
      expect(yield* hit("2027-03-02T23:00:00Z")).toBe(false) // Tue 23:00: Tuesday is not listed
    }))

  it.effect("DST is Effect's: New York springs forward on Sunday 2027-03-14 at 02:00, so 08:00 EDT is 12:00Z, not 13:00Z", () =>
    Effect.gen(function*() {
      const morning = Discount.percent({ id: "am", bps: 1000, hours: [{ days: ["SA", "SU"], from: "08:00", until: "09:00" }] })
      const hit = (iso: string) => sale(iso, "America/New_York", morning).pipe(Effect.map((p) => applied(p, "am")))
      expect(yield* hit("2027-03-13T12:30:00Z")).toBe(false) // Sat 07:30 EST
      expect(yield* hit("2027-03-13T13:30:00Z")).toBe(true) // Sat 08:30 EST
      expect(yield* hit("2027-03-14T11:59:00Z")).toBe(false) // Sun 07:59 EDT
      expect(yield* hit("2027-03-14T12:00:00Z")).toBe(true) // Sun 08:00 EDT
      expect(yield* hit("2027-03-14T13:30:00Z")).toBe(false) // Sun 09:30 EDT
    }))

  it.effect("no hours, or an empty list, means always", () =>
    Effect.gen(function*() {
      expect(applied(yield* sale("2027-03-06T03:00:00Z", "UTC", Discount.percent({ id: "x", bps: 100, hours: [] })), "x")).toBe(true)
    }))

  it.effect("an unknown time zone is an InvalidInput, not a crash", () =>
    Effect.gen(function*() {
      const e = yield* Effect.flip(price(order([line("a", 100n)], { at: at("2027-03-01T13:00:00Z") }), [happy], "Mars/Base"))
      expect(e).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "options.timeZone" }] })
    }))

  it.effect("valid is half-open: [from, until)", () =>
    Effect.gen(function*() {
      const spring = Discount.percent({ id: "spring", bps: 1000, valid: { from: at("2027-03-01T00:00:00Z"), until: at("2027-04-01T00:00:00Z") } })
      const run = (iso: string) => price(order([line("a", 1000n)], { at: at(iso) }), [spring])
      expect(reasons(yield* run("2027-02-28T23:59:59.999Z"))).toEqual([["spring", "notStarted"]])
      expect(applied(yield* run("2027-03-01T00:00:00Z"), "spring")).toBe(true)
      expect(applied(yield* run("2027-03-31T23:59:59.999Z"), "spring")).toBe(true)
      expect(reasons(yield* run("2027-04-01T00:00:00Z"))).toEqual([["spring", "ended"]])
    }))

  it.effect("open-ended valid: only from, only until", () =>
    Effect.gen(function*() {
      const from = Discount.percent({ id: "f", bps: 1000, valid: { from: at("2027-03-01T00:00:00Z") } })
      const until = Discount.percent({ id: "u", bps: 1000, valid: { until: at("2027-03-01T00:00:00Z") } })
      const p = yield* price(order([line("a", 1000n)], { at: at("2027-03-01T00:00:00Z") }), [from, until])
      expect(applied(p, "f")).toBe(true)
      expect(reasons(p)).toEqual([["u", "ended"]])
    }))
})

describe("pricedAt", () => {
  const rule = Discount.percent({ id: "r", bps: 1000, valid: { from: at("2027-03-01T00:00:00Z") } })

  it.effect("is input.at when given", () =>
    Effect.gen(function*() {
      const p = yield* price(order([line("a", 100n)], { at: at("2027-05-05T05:05:05Z") }))
      expect(DateTime.formatIso(p.pricedAt!)).toBe("2027-05-05T05:05:05.000Z")
    }))

  it.effect("else the Clock, so TestClock moves the schedule", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(Date.parse("2027-02-01T00:00:00Z"))
      const before = yield* price(order([line("a", 1000n)]), [rule])
      expect(reasons(before)).toEqual([["r", "notStarted"]])
      yield* TestClock.setTime(Date.parse("2027-03-01T00:00:00Z"))
      const after = yield* price(order([line("a", 1000n)]), [rule])
      expect(applied(after, "r")).toBe(true)
      expect(DateTime.formatIso(after.pricedAt!)).toBe("2027-03-01T00:00:00.000Z")
    }))

  it.effect("is in the hash when rules were consulted; without rules the clock does not change the hash", () =>
    Effect.gen(function*() {
      const o = order([line("a", 1000n)])
      yield* TestClock.setTime(Date.parse("2027-03-01T00:00:00Z"))
      const r1 = yield* price(o, [rule])
      yield* TestClock.setTime(Date.parse("2027-03-02T00:00:00Z"))
      const r2 = yield* price(o, [rule])
      expect(r1.totals).toEqual(r2.totals)
      expect(r1.hash).not.toBe(r2.hash)
      const bare = Order.price(o).pipe(Effect.provide(base)) // no Rules service at all
      const n1 = yield* bare
      yield* TestClock.setTime(Date.parse("2027-03-09T00:00:00Z"))
      const n2 = yield* bare
      expect(n1.hash).toBe(n2.hash)
      expect(n1.policy.source.rules).toBe("none")
      expect(r1.policy.source.rules).toBe("provided")
    }))
})

describe("triggers", () => {
  const ramadan = Discount.percent({ id: "ramadan", bps: 1000, trigger: { code: "RAMADAN10" } })

  it.effect("a code rule applies when the code is entered, in any case", () =>
    Effect.gen(function*() {
      for (const code of ["RAMADAN10", "ramadan10", "Ramadan10"]) {
        const p = yield* price(order([line("a", 1000n)], { codes: ["other", code] }), [ramadan])
        expect(p.totals.payable).toBe(900n)
      }
    }))

  it.effect("without the code it is explained, not applied", () =>
    Effect.gen(function*() {
      const none = yield* price(order([line("a", 1000n)]), [ramadan])
      const wrong = yield* price(order([line("a", 1000n)], { codes: ["NOPE"] }), [ramadan])
      for (const p of [none, wrong]) {
        expect(p.totals.payable).toBe(1000n)
        expect(p.explain).toEqual([{ id: "ramadan", kind: "discount", reason: "codeNotEntered", lines: ["a"] }])
        expect(p.available).toEqual([])
      }
    }))

  it.effect("a code does not skip the other checks", () =>
    Effect.gen(function*() {
      const late = Discount.percent({ id: "late", bps: 1000, trigger: { code: "X" }, valid: { until: at("2027-01-01T00:00:00Z") } })
      const p = yield* price(order([line("a", 1000n)], { codes: ["x"], at: at("2027-02-01T00:00:00Z") }), [late])
      expect(reasons(p)).toEqual([["late", "ended"]])
    }))

  it.effect("manual rules never auto-apply; they are offered per line in available", () =>
    Effect.gen(function*() {
      const birthday = Discount.amount({ id: "birthday", amount: 300n, basis: "exclusive", trigger: "manual", on: Match.categories(["mains"]) })
      const p = yield* price(order([
        line("a", 1000n, { item: { id: "burger", categories: ["mains"] } }),
        line("b", 500n, { item: { id: "water", categories: ["drinks"] } }),
        line("c", 700n, { item: { id: "steak", categories: ["mains"] } })
      ]), [birthday])
      expect(p.totals.payable).toBe(2200n)
      expect(p.available).toEqual([{ lineId: "a", rules: ["birthday"] }, { lineId: "c", rules: ["birthday"] }])
      expect(p.explain).toEqual([{ id: "birthday", kind: "discount", reason: "manualNotApplied", lines: ["a", "c"] }])
    }))

  it.effect("a manual rule is not offered while its schedule says no", () =>
    Effect.gen(function*() {
      const m = Discount.percent({ id: "m", bps: 1000, trigger: "manual", valid: { from: at("2028-01-01T00:00:00Z") } })
      const p = yield* price(order([line("a", 1000n)], { at: at("2027-01-01T00:00:00Z") }), [m])
      expect(p.available).toEqual([])
      expect(reasons(p)).toEqual([["m", "notStarted"]])
    }))
})

describe("apply and block", () => {
  const staff = Discount.percent({ id: "staff", bps: 5000, trigger: "manual" })
  const birthday = Discount.amount({ id: "birthday", amount: 300n, basis: "exclusive", trigger: "manual" })
  const service = Charge.percent({ id: "service", bps: 1000, tax: Tax.outOfScope() })
  const lunch = Discount.percent({ id: "lunch", bps: 1000, on: Match.categories(["mains"]) })
  const two = [line("a", 1000n, { item: { id: "burger", categories: ["mains"] } }), line("b", 2000n, { item: { id: "steak", categories: ["mains"] } })]

  it.effect("an order-level apply uses the rule's own on: every matching line", () =>
    Effect.gen(function*() {
      const p = yield* price(order(two, { apply: [staff] }), [staff])
      expect(p.totals.payable).toBe(1500n) // 3000 − 50%
      expect(p.available).toEqual([])
      expect(p.discount("staff").amount).toBe(-1500n)
    }))

  it.effect("a line-level apply restricts the rule to that line, and may be written as an id (the JSON form)", () =>
    Effect.gen(function*() {
      const p = yield* price(order([{ ...two[0]!, apply: ["birthday"] }, two[1]!]), [birthday])
      expect(p.line("a").itemDiscountNet).toBe(300n)
      expect(p.line("b").itemDiscountNet).toBe(0n)
      expect(p.available).toEqual([{ lineId: "b", rules: ["birthday"] }]) // still on offer for the other line
    }))

  it.effect("block wins over an automatic match, per line", () =>
    Effect.gen(function*() {
      const p = yield* price(order([two[0]!, { ...two[1]!, block: [lunch] }]), [lunch])
      expect(p.line("a").itemDiscountNet).toBe(100n)
      expect(p.line("b").itemDiscountNet).toBe(0n)
      expect(p.explain).toEqual([{ id: "lunch", kind: "discount", reason: "blocked", lines: ["b"] }])
    }))

  it.effect("block wins over apply, at the order and on the line", () =>
    Effect.gen(function*() {
      const p = yield* price(order([{ ...two[0]!, block: [staff] }, { ...two[1]!, apply: [staff], block: ["staff"] }], { apply: [staff] }), [staff])
      expect(p.totals.payable).toBe(3000n)
      expect(p.explain).toEqual([{ id: "staff", kind: "discount", reason: "blocked", lines: ["a", "b"] }])
    }))

  it.effect("block works on charges too", () =>
    Effect.gen(function*() {
      const p = yield* price(order([line("a", 1000n), line("b", 2000n, { block: [service] })]), [service])
      expect(p.charge("service").amount).toBe(100n) // 10% of line a only
      expect(p.totals.payable).toBe(3100n)
    }))

  it.effect("apply still honours valid, hours and conditions: a failed check is an explanation, not an error", () =>
    Effect.gen(function*() {
      const vip = Discount.percent({ id: "vip", bps: 1000, trigger: "manual", conditions: { customerGroups: ["vip"] } })
      const p = yield* price(order([line("a", 1000n)], { apply: [vip], customer: { groups: ["regular"] } }), [vip])
      expect(p.totals.payable).toBe(1000n)
      expect(reasons(p)).toEqual([["vip", "groupNotMet"]])
      const ok = yield* price(order([line("a", 1000n)], { apply: [vip], customer: { groups: ["vip"] } }), [vip])
      expect(ok.totals.payable).toBe(900n)
    }))

  it.effect("apply skips the trigger: a code rule can be applied by staff without the code", () =>
    Effect.gen(function*() {
      const coded = Discount.percent({ id: "coded", bps: 1000, trigger: { code: "X" } })
      const p = yield* price(order([line("a", 1000n)], { apply: ["coded"] }), [coded])
      expect(p.totals.payable).toBe(900n)
    }))

  it.effect("an unknown id is ref.unknown with a did-you-mean fix, at the right path", () =>
    Effect.gen(function*() {
      const e = yield* fail(order([line("a", 100n), line("b", 100n, { block: ["luch"] })], { apply: ["birthdy"] }), [lunch, birthday])
      expect(e._tag).toBe("InvalidInput")
      if (e._tag !== "InvalidInput") return
      expect(e.issues.map((i) => [i.code, i.path, i.fix])).toEqual([
        ["ref.unknown", ["apply", 0], "Did you mean \"birthday\"?"],
        ["ref.unknown", ["lines", 1, "block", 0], "Did you mean \"lunch\"?"]
      ])
    }))

  it.effect("a rule value that is not in Rules is unknown too; with no rules at all the fix says so", () =>
    Effect.gen(function*() {
      const e = yield* fail(order([line("a", 100n)], { apply: [staff] }))
      expect(e).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "ref.unknown", fix: "No rules are provided: add Rules.layer([...])" }] })
    }))
})

describe("conditions", () => {
  const coupon = Discount.percent({ id: "c", bps: 1000, conditions: { minSubtotal: 10000n } })
  const total = (units: bigint, over: Partial<Order.Line> = {}, rules: Rules = [coupon]) => price(order([line("a", units, over)]), rules)

  it.effect("IT-23 threshold boundaries: 99.99 no, 100.00 yes, 100.01 yes", () =>
    Effect.gen(function*() {
      const below = yield* total(9999n)
      expect(below.totals.payable).toBe(9999n)
      expect(below.explain).toEqual([{ id: "c", kind: "discount", reason: "minNotMet", lines: ["a"] }])
      expect((yield* total(10000n)).totals.payable).toBe(9000n) // 10000 − 1000
      expect((yield* total(10001n)).totals.payable).toBe(9001n) // 10001 − round(1000.1) = 10001 − 1000
    }))

  it.effect("the subtotal is net of item discounts, before order discounts, and ignores charges", () =>
    Effect.gen(function*() {
      // 10500 − 600 item discount = 9900: below the threshold
      const disc = yield* total(10500n, { discounts: [Discount.amount({ id: "d", amount: 600n, basis: "exclusive" })] })
      expect(reasons(disc)).toEqual([["c", "minNotMet"]])
      // 9000 + a 1500 line charge: charges do not count
      const chg = yield* total(9000n, { charges: [Charge.amount({ id: "ch", amount: 1500n, basis: "exclusive" })] })
      expect(reasons(chg)).toEqual([["c", "minNotMet"]])
      // an order discount does not lower it: 10000 with a 2000 coupon still meets 10000
      const p = yield* price(order([line("a", 10000n)], { discounts: [Discount.amount({ id: "o", amount: 2000n, basis: "exclusive", per: "order" })] }), [coupon])
      expect(applied(p, "c")).toBe(true)
    }))

  it.effect("the subtotal adds up every line", () =>
    Effect.gen(function*() {
      const p = yield* price(order([line("a", 6000n), line("b", 4000n)]), [coupon])
      expect(p.totals.payable).toBe(9000n)
    }))

  it.effect("customerGroups needs one matching group; channels needs the order's channel", () =>
    Effect.gen(function*() {
      const staff = Discount.percent({ id: "staff", bps: 2500, conditions: { customerGroups: ["staff", "vip"], channels: ["pos"] } })
      const o = (over: Partial<Order.Input>) => price(order([line("a", 1000n)], over), [staff])
      expect((yield* o({ customer: { groups: ["vip"] }, channel: "pos" })).totals.payable).toBe(750n)
      expect(reasons(yield* o({ channel: "pos" }))).toEqual([["staff", "groupNotMet"]])
      expect(reasons(yield* o({ customer: { groups: ["regular"] }, channel: "pos" }))).toEqual([["staff", "groupNotMet"]])
      expect(reasons(yield* o({ customer: { groups: ["staff"] }, channel: "online" }))).toEqual([["staff", "channelNotMet"]])
      expect(reasons(yield* o({ customer: { groups: ["staff"] } }))).toEqual([["staff", "channelNotMet"]])
    }))
})

describe("which lines, and as what", () => {
  const lines = [
    line("a", 10000n, { item: { id: "burger", categories: ["mains"] } }),
    line("b", 5000n, { item: { id: "water", categories: ["drinks"] }, tags: ["cold"] })
  ]

  it.effect("a percentage without on is an order discount over every line, allocated by largest remainder", () =>
    Effect.gen(function*() {
      const p = yield* price(order(lines), [Discount.percent({ id: "o10", bps: 1000 })])
      expect(p.adjustments.filter((a) => a.id === "o10").map((a) => [a.scope, a.amount, a.allocations])).toEqual([
        ["order", -1500n, [{ lineId: "a", net: 1000n }, { lineId: "b", net: 500n }]]
      ])
      expect(p.totals.payable).toBe(13500n)
    }))

  it.effect("a percentage with on is a discount on each matching line", () =>
    Effect.gen(function*() {
      const p = yield* price(order(lines), [Discount.percent({ id: "m", bps: 1000, on: Match.categories(["mains"]) })])
      expect(p.adjustments.filter((a) => a.id === "m").map((a) => [a.scope, a.lineId, a.amount])).toEqual([["line", "a", -1000n]])
    }))

  it.effect("exclude removes lines from on", () =>
    Effect.gen(function*() {
      const p = yield* price(order(lines), [Discount.percent({ id: "e", bps: 1000, on: Match.all, exclude: Match.tags(["cold"]) })])
      expect(p.line("a").itemDiscountNet).toBe(1000n)
      expect(p.line("b").itemDiscountNet).toBe(0n)
    }))

  it.effect("a fixed per-order amount with on is an order discount with the matching lines as eligible", () =>
    Effect.gen(function*() {
      const p = yield* price(order(lines), [Discount.amount({ id: "fix", amount: 300n, basis: "exclusive", per: "order", on: Match.tags(["cold"]) })])
      expect(p.adjustments.find((a) => a.id === "fix")).toMatchObject({ scope: "order", amount: -300n, allocations: [{ lineId: "b", net: 300n }] })
      expect(p.line("a").orderDiscountNet).toBe(0n)
    }))

  it.effect("a rule that matches no line leaves no trace", () =>
    Effect.gen(function*() {
      const p = yield* price(order(lines), [Discount.percent({ id: "none", bps: 1000, on: Match.items(["pizza"]) })])
      expect(p.adjustments).toEqual([])
      expect(p.explain).toEqual([])
    }))

  it.effect("charge rules: an order service charge, and a per-unit fee on tagged lines", () =>
    Effect.gen(function*() {
      const p = yield* price(order([line("a", 10000n), line("b", 500n, { quantity: 3, tags: ["bag"] })]), [
        Charge.percent({ id: "svc", bps: 1000, tax: Tax.outOfScope() }),
        Charge.perUnit({ id: "bag", amount: 25n, basis: "exclusive", on: Match.tags(["bag"]) })
      ])
      // bag: 3 × 25 = 75 on line b. service: 10% of the 11500 after discounts = 1150
      expect(p.charge("bag").amount).toBe(75n)
      expect(p.charge("svc").amount).toBe(1150n)
      expect(p.totals.payable).toBe(10000n + 1500n + 75n + 1150n)
    }))

  it.effect("a manual charge is offered, and applies when staff apply it", () =>
    Effect.gen(function*() {
      const delivery = Charge.amount({ id: "delivery", amount: 900n, basis: "exclusive", per: "order", tax: Tax.outOfScope(), trigger: "manual" })
      const offered = yield* price(order([line("a", 1000n)]), [delivery])
      expect(offered.available).toEqual([{ lineId: "a", rules: ["delivery"] }])
      expect(offered.totals.payable).toBe(1000n)
      const taken = yield* price(order([line("a", 1000n)], { apply: [delivery] }), [delivery])
      expect(taken.totals.payable).toBe(1900n)
    }))
})

describe("priority, combining and conflicts", () => {
  const ten = (id: string, extra: Partial<Parameters<typeof Discount.percent>[0]> = {}) => Discount.percent({ id, bps: 1000, ...extra })
  const five = (id: string, extra: Partial<Parameters<typeof Discount.amount>[0]> = {}) => Discount.amount({ id, amount: 500n, basis: "exclusive", ...extra })
  const one = [line("a", 10000n)]

  const lineTen = (id: string, extra: Partial<Parameters<typeof Discount.percent>[0]> = {}) => ten(id, { on: Match.all, ...extra })

  it.effect("by default rules stack sequentially, higher priority first", () =>
    Effect.gen(function*() {
      // amount first: (10000 − 500) × 10% = 950 → 8550
      const amountFirst = yield* price(order(one), [lineTen("pct", { priority: 1 }), five("amt", { priority: 2 })])
      expect(amountFirst.totals.payable).toBe(8550n)
      // percent first: 1000, then 500 → 8500
      const pctFirst = yield* price(order(one), [five("amt", { priority: 1 }), lineTen("pct", { priority: 2 })])
      expect(pctFirst.totals.payable).toBe(8500n)
    }))

  it.effect("equal priority orders by id", () =>
    Effect.gen(function*() {
      const p = yield* price(order(one), [lineTen("b"), five("a")])
      expect(p.totals.payable).toBe(8550n) // a (500) then b (10% of 9500)
    }))

  it.effect("priority orders within a phase: line discounts always come before order discounts", () =>
    Effect.gen(function*() {
      const p = yield* price(order(one), [ten("order", { priority: 9 }), five("line", { priority: 1 })])
      expect(p.totals.payable).toBe(8550n) // 500 on the line, then 10% of 9500 across the order
    }))

  it.effect("additive percentages share the base: 10% + 10% of 10000 is 2000, sequential is 1900", () =>
    Effect.gen(function*() {
      const add = yield* price(order(one), [ten("p1", { stack: "additive" }), ten("p2", { stack: "additive" })])
      expect(add.totals.payable).toBe(8000n)
      const seq = yield* price(order(one), [ten("p1"), ten("p2")])
      expect(seq.totals.payable).toBe(8100n)
    }))

  it.effect("a rule that combines with nothing beats the lower priority; the loser is explained", () =>
    Effect.gen(function*() {
      const p = yield* price(order(one), [ten("big", { priority: 5, combinesWith: [], bps: 2000 }), ten("small", { priority: 1 })])
      expect(p.totals.payable).toBe(8000n)
      expect(p.explain).toEqual([{ id: "small", kind: "discount", reason: "lostToCombination", lines: ["a"] }])
    }))

  it.effect("combinesWith is by class: a line-class discount and an order-class discount may combine, two line-class may not", () =>
    Effect.gen(function*() {
      const lineOnly = ten("line", { on: Match.all, priority: 2, combinesWith: ["order"] })
      const order10 = ten("ord", { priority: 1 })
      const p = yield* price(order(one), [lineOnly, order10])
      expect(applied(p, "line") && applied(p, "ord")).toBe(true)
      const q = yield* price(order(one), [lineOnly, ten("line2", { on: Match.all, priority: 1 })])
      expect(reasons(q)).toEqual([["line2", "lostToCombination"]])
    }))

  it.effect("both sides must agree: the lower rule can refuse too", () =>
    Effect.gen(function*() {
      const p = yield* price(order(one), [ten("a", { priority: 2 }), ten("b", { priority: 1, combinesWith: [] })])
      expect(reasons(p)).toEqual([["b", "lostToCombination"]])
    }))

  it.effect("equal priority and no combining is a RuleConflict naming both rules and the line", () =>
    Effect.gen(function*() {
      const e = yield* fail(order(one), [ten("x", { combinesWith: [] }), ten("y")])
      expect(e).toMatchObject({ _tag: "RuleConflict", rules: ["x", "y"], lineId: "a" })
      expect(e.message).toContain("same priority")
    }))

  it.effect("rules that do not meet on any line never conflict", () =>
    Effect.gen(function*() {
      const p = yield* price(order([line("a", 100n, { tags: ["x"] }), line("b", 100n, { tags: ["y"] })]), [
        ten("x", { on: Match.tags(["x"]), combinesWith: [] }), ten("y", { on: Match.tags(["y"]), combinesWith: [] })
      ])
      expect(p.totals.payable).toBe(180n)
    }))

  it.effect("stopAfter ends the line for lower-priority discounts, not for charges", () =>
    Effect.gen(function*() {
      const svc = Charge.percent({ id: "svc", bps: 1000, tax: Tax.outOfScope(), priority: 0 })
      const p = yield* price(order(one), [ten("first", { priority: 9, stopAfter: true }), five("later", { priority: 1 }), svc])
      expect(p.totals.payable).toBe(9000n + 900n) // 10% off, then 10% service on 9000
      expect(reasons(p)).toEqual([["later", "lostToCombination"]])
    }))

  it.effect("ineffective: applied, but it changed nothing", () =>
    Effect.gen(function*() {
      const p = yield* price(order([line("free", 0n)]), [five("amt")])
      expect(p.explain).toEqual([{ id: "amt", kind: "discount", reason: "ineffective", lines: ["free"] }])
      const q = yield* price(order([line("free", 0n)]), [Charge.percent({ id: "svc", bps: 1000, tax: Tax.outOfScope() })])
      expect(q.explain).toEqual([{ id: "svc", kind: "charge", reason: "ineffective", lines: ["free"] }])
    }))
})

describe("explain covers every reason", () => {
  it.effect("each matched-but-not-applied rule says why, once", () =>
    Effect.gen(function*() {
      const rules: Rules = [
        Discount.percent({ id: "r-notStarted", bps: 100, valid: { from: at("2028-01-01T00:00:00Z") } }),
        Discount.percent({ id: "r-ended", bps: 100, valid: { until: at("2026-01-01T00:00:00Z") } }),
        Discount.percent({ id: "r-outsideHours", bps: 100, hours: [{ days: ["MO"], from: "01:00", until: "02:00" }] }),
        Discount.percent({ id: "r-minNotMet", bps: 100, conditions: { minSubtotal: 99999n } }),
        Discount.percent({ id: "r-groupNotMet", bps: 100, conditions: { customerGroups: ["vip"] } }),
        Discount.percent({ id: "r-channelNotMet", bps: 100, conditions: { channels: ["online"] } }),
        Discount.percent({ id: "r-codeNotEntered", bps: 100, trigger: { code: "Z" } }),
        Discount.percent({ id: "r-blocked", bps: 100 }),
        Discount.percent({ id: "r-manualNotApplied", bps: 100, trigger: "manual" }),
        Discount.percent({ id: "r-lostToCombination", bps: 100, priority: -1 }),
      ]
      const p = yield* price(
        order([line("a", 1000n, { block: ["r-blocked"] })], { at: at("2027-03-02T12:00:00Z"), channel: "pos" }),
        [...rules, Discount.percent({ id: "winner", bps: 100, priority: 5, combinesWith: [] })]
      )
      expect(new Set(p.explain.map((e) => e.reason))).toEqual(new Set([
        "notStarted", "ended", "outsideHours", "minNotMet", "groupNotMet", "channelNotMet",
        "codeNotEntered", "blocked", "manualNotApplied", "lostToCombination"
      ]))
      expect(p.explain.every((e) => e.lines.length === 1 && e.lines[0] === "a")).toBe(true)
      expect(p.explain.length).toBe(10)
    }))
})

describe("loaders", () => {
  const lunch = Discount.percent({ id: "lunch", bps: 1000 })

  it.effect("Rules.make is asked per order with merchant, channel, customer and the instant", () =>
    Effect.gen(function*() {
      const seen: Array<Rules.Query> = []
      const loader = Rules.make((q) => Effect.sync(() => { seen.push(q); return q.merchant === "m1" ? [lunch] : [] }))
      const run = (merchant: string) =>
        Order.price(order([line("a", 1000n)], { merchant, channel: "pos", customer: { id: "c1", groups: ["g"] }, at: at("2027-03-01T10:00:00Z") })).pipe(
          Effect.provideService(Rules.Service, loader), Effect.provide(base)
        )
      expect((yield* run("m1")).totals.payable).toBe(900n)
      expect((yield* run("m2")).totals.payable).toBe(1000n)
      expect(seen.map((q) => [q.merchant, q.channel, q.customer?.id, DateTime.formatIso(q.at)])).toEqual([
        ["m1", "pos", "c1", "2027-03-01T10:00:00.000Z"], ["m2", "pos", "c1", "2027-03-01T10:00:00.000Z"]
      ])
    }))

  it.effect("Rules.cached loads once per merchant until the time to live passes", () =>
    Effect.gen(function*() {
      let loads = 0
      const loader = yield* Rules.cached({ timeToLive: "5 minutes" })(Rules.make(() => Effect.sync(() => { loads++; return [lunch] })))
      const run = (merchant: string) =>
        Order.price(order([line("a", 1000n)], { merchant })).pipe(Effect.provideService(Rules.Service, loader), Effect.provide(base))
      yield* run("m1"); yield* run("m1"); yield* run("m2"); yield* run("m1")
      expect(loads).toBe(2)
      yield* TestClock.adjust("6 minutes")
      yield* run("m1")
      expect(loads).toBe(3)
    }))

  it.effect("Rules.layer, Rules.layerEffect and Rules.layerLoader provide the service; Rules.with overrides it for one call", () =>
    Effect.gen(function*() {
      const o = order([line("a", 1000n)])
      const via = (layer: Layer.Layer<never>) => Order.price(o).pipe(Effect.provide(Layer.provideMerge(layer, base)))
      expect((yield* via(Rules.layer([lunch]))).totals.payable).toBe(900n)
      expect((yield* via(Rules.layerEffect(Effect.succeed([lunch])))).totals.payable).toBe(900n)
      expect((yield* via(Rules.layerLoader(Rules.make(() => Effect.succeed([lunch]))))).totals.payable).toBe(900n)
      expect((yield* via(Rules.none)).totals.payable).toBe(1000n)
      const overridden = yield* Order.price(o).pipe(Rules.with([Discount.percent({ id: "half", bps: 5000 })]), Effect.provide(Layer.provideMerge(Rules.layer([lunch]), base)))
      expect(overridden.totals.payable).toBe(500n)
    }))

  it.effect("a rule without kind, a duplicate id and an order rule without tax are reported against rules[i]", () =>
    Effect.gen(function*() {
      const noKind = { _tag: "Percent", id: "k", bps: 100 } as unknown as Rule
      const e1 = yield* fail(order([line("a", 100n)]), [noKind, lunch, lunch])
      expect(e1).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "rule.kindMissing", path: ["rules", 0] }, { code: "rule.duplicateId", path: ["rules", 2, "id"] }] })
      const e2 = yield* fail(order([line("a", 100n)]), [Charge.percent({ id: "svc", bps: 1000 })])
      expect(e2).toMatchObject({ _tag: "InvalidInput", issues: [{ code: "charge.taxMissing", path: ["rules", 0, "tax"] }] })
    }))
})

describe("Priced", () => {
  it.effect("round-trips through JSON with available, explain, pricedAt and the policy source", () =>
    Effect.gen(function*() {
      const rules: Rules = [
        Discount.percent({ id: "lunch", bps: 1000 }),
        Discount.amount({ id: "birthday", amount: 300n, basis: "exclusive", trigger: "manual" }),
        Discount.percent({ id: "code", bps: 500, trigger: { code: "X" } })
      ]
      const p = yield* price(order([line("a", 1000n)], { at: at("2027-03-01T10:00:00Z") }), rules)
      const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Order.Priced)(p)))
      expect(wire.pricedAt).toBe("2027-03-01T10:00:00.000Z")
      expect(wire.policy.source.rules).toBe("provided")
      expect(wire.explain.map((e: { reason: string }) => e.reason)).toEqual(["manualNotApplied", "codeNotEntered"])
      const back = Schema.decodeUnknownSync(Order.Priced)(wire)
      expect(back).toEqual(p)
      expect(back.hash).toBe(p.hash)
      expect(back.available).toEqual([{ lineId: "a", rules: ["birthday"] }])
    }))

  it.effect("the hash covers the rules: another rule set, another hash", () =>
    Effect.gen(function*() {
      const o = order([line("a", 1000n)], { at: at("2027-03-01T10:00:00Z") })
      const a = yield* price(o, [Discount.percent({ id: "x", bps: 1000 })])
      const b = yield* price(o, [Discount.percent({ id: "x", bps: 1000 }), Discount.percent({ id: "y", bps: 1000, trigger: "manual" })])
      const c = yield* price(o, [Discount.percent({ id: "x", bps: 1000 })])
      expect(a.hash).toBe(c.hash)
      expect(a.hash).not.toBe(b.hash)
    }))
})
