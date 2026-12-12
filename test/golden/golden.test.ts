import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import golden from "../fixtures/checkout-golden.json" with { type: "json" }
import { Engine } from "../../src/advanced.js"
import { Order, Pricing, Tax, Taxes } from "../../src/index.js"
import { toGolden, toInput } from "./adapter.js"

const ksaTaxes = [Tax.vat({ bps: 1500 })]
const Policy = Layer.mergeAll(Pricing.layer({}), Taxes.layer(ksaTaxes))

describe(`golden ${golden.profile}: ${golden.count} cases through Order.price`, () => {
  it("has 136 cases", () => expect(golden.cases.length).toBe(136))
  for (const c of golden.cases) {
    it.effect(`${c.id} ${c.title}`, () =>
      Effect.gen(function*() {
        const priced = yield* Order.price(toInput(c.input))
        expect(toGolden(priced)).toEqual(c.expected)
      }).pipe(Effect.provide(Policy)))
  }
})

describe("golden through the pure Engine.compute", () => {
  for (const c of golden.cases) {
    it(`${c.id}`, () => {
      const r = Engine.compute(toInput(c.input), { options: Pricing.defaults, taxes: { _tag: "provided", taxes: ksaTaxes } })
      if (r._tag !== "Success") throw r.failure
      expect(toGolden(r.success)).toEqual(c.expected)
    })
  }
})
