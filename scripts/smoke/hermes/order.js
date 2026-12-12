// The checkout on React Native: price an order with Effect, the Promise client and the pure engine.
import { Effect } from "effect"
import { Currency, Order, Preset, Pricing } from "pricing-kit"
import { Engine } from "pricing-kit/advanced"
import { PricingClient } from "pricing-kit/promise"

const input = { currency: Currency.SAR, lines: [{ id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n }] }
const out = []
const pricing = PricingClient.make({ layer: Preset.Ksa })
Effect.runPromise(Order.price(input).pipe(Effect.provide(Preset.Ksa)))
  .then((priced) => out.push(`effect ${priced.totals.payable}`))
  .then(() => pricing.price(input))
  .then((priced) => out.push(`promise ${priced.totals.payable}`))
  .then(() => {
    const r = Engine.compute(input, { options: Pricing.defaults, taxes: { _tag: "none" } })
    out.push(`engine ${r._tag === "Success" ? r.success.totals.payable : r._tag}`)
  })
  .then(() => pricing.dispose())
  .then(() => print(`OK\n${out.join("\n")}`), (e) => print(`FAIL ${(e && e.stack) || e}`))
