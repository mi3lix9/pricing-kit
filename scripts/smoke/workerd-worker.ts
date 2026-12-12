/**
 * The Worker that `scripts/smoke-workerd.ts` runs in workerd. It imports the built `dist/` and prices one order
 * with the Effect API, the Promise client and the pure engine.
 */
import { Effect } from "effect"
import { Currency, Order, Preset, Pricing } from "../../dist/index.js"
import { Engine } from "../../dist/advanced.js"
import { PricingClient } from "../../dist/promise.js"
import { PricingTest } from "../../dist/testing.js"

const input = { currency: Currency.SAR, lines: [{ id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n }] }

export default {
  async fetch(): Promise<Response> {
    const results: Array<[string, string]> = []
    const step = async (name: string, f: () => Promise<unknown>) => {
      try {
        results.push([name, `ok ${String(await f()).slice(0, 120)}`])
      } catch (e) {
        results.push([name, `FAIL ${e instanceof Error ? e.message : String(e)}`.slice(0, 400)])
      }
    }
    await step("effect", async () => (await Effect.runPromise(Order.price(input).pipe(Effect.provide(PricingTest.layer())))).totals.payable)
    await step("promise", async () => {
      await using pricing = PricingClient.make({ layer: Preset.Ksa })
      return (await pricing.price(input)).totals.payable
    })
    await step("promise.error", async () => {
      await using pricing = PricingClient.make({ layer: Preset.Ksa })
      return (await pricing.price({ ...input, lines: [{ id: "l1", name: "x", quantity: 1.5, unitPrice: 1n }] }).catch((e) => e))._tag
    })
    await step("engine", async () => {
      const r = Engine.compute(input, { options: Pricing.defaults, taxes: { _tag: "none" } })
      return r._tag === "Success" ? r.success.totals.payable : r._tag
    })
    return Response.json(results)
  }
}
