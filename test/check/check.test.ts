import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Currency, Discount, Match, Order, Rules, Tax } from "../../src/index.js"
import { PricingClient } from "../../src/promise.js"
import { PricingTest } from "../../src/testing.js"

const birthday = Discount.amount({ amount: 1500n, id: "birthday", basis: "exclusive", trigger: "manual" })
const lunch = Discount.percent({
  bps: 1250, id: "lunch", on: Match.tags(["main"]),
  hours: [{ days: ["SU", "MO", "TU", "WE", "TH"], from: "12:00", until: "15:00" }]
})
const lines: Order.Input["lines"] = [{ id: "l1", name: "Burger", quantity: 1, unitPrice: 2800n, tags: ["main"] }]

// 2027-01-03 is a Sunday; 07:00 UTC is 10:00 in Riyadh, before the lunch window.
const policy = PricingTest.layer({ now: "2027-01-03T07:00:00Z", rules: [birthday, lunch] })
const order = (extra: Partial<Order.Input> = {}): Order.Input => ({ currency: Currency.SAR, lines, ...extra })

describe("Order.check", () => {
  it.effect("reports rule rejections and available manual rules without failing", () =>
    Effect.gen(function*() {
      const checked = yield* Order.check(order())
      expect(checked.ok).toBe(true)
      expect(checked.issues).toEqual([])
      expect(checked.available).toEqual([{ lineId: "l1", rules: ["birthday"] }])
      expect(checked.explain).toContainEqual({ id: "lunch", kind: "discount", reason: "outsideHours", lines: ["l1"] })
      expect(checked.explain).toContainEqual({ id: "birthday", kind: "discount", reason: "manualNotApplied", lines: ["l1"] })
    }).pipe(Effect.provide(policy)))

  it.effect("is the same resolution as price: the same order prices with the same offers", () =>
    Effect.gen(function*() {
      const priced = yield* Order.price(order())
      const checked = yield* Order.check(order())
      expect(checked.available).toEqual(priced.available)
      expect(checked.explain).toEqual(priced.explain)
    }).pipe(Effect.provide(policy)))

  it.effect("returns input issues as data", () =>
    Effect.gen(function*() {
      const checked = yield* Order.check(order({ lines: [{ id: "l1", name: "x", quantity: 1.5, unitPrice: 1n }] }))
      expect(checked.ok).toBe(false)
      expect(checked.issues[0]?.code).toBe("count.notInteger")
      expect(checked.issues[0]?.path).toEqual(["lines", 0, "quantity"])
    }).pipe(Effect.provide(policy)))

  it.effect("returns a rule conflict as an issue", () =>
    Effect.gen(function*() {
      const a = Discount.percent({ bps: 1000, id: "a", combinesWith: [] })
      const b = Discount.percent({ bps: 500, id: "b", combinesWith: [] })
      const checked = yield* Order.check(order()).pipe(Rules.with([a, b]))
      expect(checked.ok).toBe(false)
      expect(checked.issues[0]?.code).toBe("rule.conflict")
    }).pipe(Effect.provide(PricingTest.layer())))

  it.effect("still fails when the deployment has no taxes", () =>
    Effect.gen(function*() {
      const e = yield* Order.check(order()).pipe(Effect.flip)
      expect(e._tag).toBe("TaxesNotConfigured")
    }))

  it.effect("encodes to JSON", () =>
    Effect.gen(function*() {
      const checked = yield* Order.check(order())
      expect(Schema.encodeSync(Order.Checked)(checked)).toEqual(JSON.parse(JSON.stringify(checked)))
    }).pipe(Effect.provide(PricingTest.layer({ taxes: [Tax.vat({ bps: 1500 })] }))))

  it("has a Promise twin", async () => {
    await using pricing = PricingClient.make({ layer: policy })
    expect((await pricing.check(order())).available).toEqual([{ lineId: "l1", rules: ["birthday"] }])
  })
})
