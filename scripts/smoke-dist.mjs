// ESM smoke check of the built package: every public entry point, imported by
// package name through `exports`, then one order priced with Effect and with Promises.
// Run after `bun run build`: node scripts/smoke-dist.mjs
import { Effect } from "effect"
import { Currency, Order, Preset, InvalidInput, TaxesNotConfigured } from "pricing-kit"
import { Engine, Allocate, Rational } from "pricing-kit/advanced"
import { Fatoora } from "pricing-kit/fatoora"
import { PricingClient } from "pricing-kit/promise"
import { PricingTest } from "pricing-kit/testing"

for (const [name, value] of Object.entries({ Currency, Order, Preset, InvalidInput, TaxesNotConfigured, Engine, Allocate, Rational, PricingClient, PricingTest, Fatoora })) {
  if (value === undefined) throw new Error(`missing export ${name}`)
}

const input = { currency: Currency.SAR, lines: [{ id: "l1", name: "Latte", quantity: 2, unitPrice: 1400n }] }

const priced = await Effect.runPromise(Order.price(input).pipe(Effect.provide(PricingTest.layer())))
if (priced.totals.payable !== 2800n) throw new Error(`unexpected ${priced.totals.payable}`)
console.log("effect api ok", priced.totals.payable)

await using pricing = PricingClient.make({ layer: Preset.Ksa })
const viaPromise = await pricing.price(input)
if (viaPromise.totals.payable !== 2800n) throw new Error(`unexpected ${viaPromise.totals.payable}`)
console.log("promise api ok", viaPromise.totals.payable)

const invoice = await Effect.runPromise(Fatoora.simplified(priced, { number: "INV-1" }))
if (Fatoora.totals(invoice).payable !== "28.00" || invoice.lines[0]?.quantity !== "2") throw new Error("unexpected fatoora input")
console.log("fatoora ok", invoice.lines.length)

const failure = await PricingClient.make({ layer: PricingTest.layer() }).price({ ...input, lines: [{ id: "l1", name: "x", quantity: 1.5, unitPrice: 1n }] }).catch((e) => e)
if (!(failure instanceof InvalidInput) || failure._tag !== "InvalidInput") throw new Error("expected InvalidInput")
console.log("dist smoke ok")
