import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import * as Result from "effect/Result"
import { Engine, resolveCatalog } from "../../src/advanced.js"
import { Catalog, Currency, Order, Pricing, Tax } from "../../src/index.js"
import { PricingTest } from "../../src/testing.js"

const burger: Catalog.Item = {
  id: "burger", name: "Burger", version: "41", categories: ["mains"],
  variants: [{ id: "double", name: "Double", price: 2800n }],
  modifierLists: [{ id: "extras", name: "Extras", included: 1, options: [{ id: "cheese", name: "Cheese", price: 200n }] }]
}
const input: Order.Input = {
  currency: Currency.SAR,
  lines: [{ id: "l1", item: { id: "burger", variant: "double" }, quantity: 2, modifiers: [{ option: "cheese", quantity: 3 }] }]
}

describe("resolveCatalog from pricing-kit/advanced", () => {
  it.effect("resolve then Engine.compute prices exactly like Order.price", () =>
    Effect.gen(function*() {
      const viaEffect = yield* Order.price(input).pipe(Effect.provide(PricingTest.layer({ catalog: [burger] })))
      const options = Pricing.merge(Pricing.defaults, { timeZone: "Asia/Riyadh", pricesIncludeTax: true })
      const resolved = resolveCatalog({ ...input, currency: Currency.SAR }, [burger], options)
      if (Result.isFailure(resolved)) throw resolved.failure
      const sync = Engine.compute(resolved.success.input, {
        options, taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] }, catalog: resolved.success.catalog
      })
      if (Result.isFailure(sync)) throw sync.failure
      expect(sync.success.lines).toEqual(viaEffect.lines)
      expect(sync.success.totals).toEqual(viaEffect.totals)
      expect(sync.success.policy.source.catalog).toEqual({ provided: true, versions: { burger: "41" } })
      expect(sync.success.line("l1/cheese").quantity).toBe(4)
    }))

  it("fails with the same issues for an unknown item", () => {
    const r = resolveCatalog({ ...input, currency: Currency.SAR, lines: [{ id: "l1", item: { id: "burgr" }, quantity: 1 }] }, [burger], Pricing.defaults)
    expect(Result.isFailure(r) && r.failure.issues[0]?.code).toBe("item.unknown")
  })
})
