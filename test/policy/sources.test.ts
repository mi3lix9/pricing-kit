import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Currency, FxRates, Order, Preset, Rules, SourceUnavailable, Taxes, Tax, isPricingError } from "../../src/index.js"
import { PricingClient } from "../../src/promise.js"

const input = { currency: Currency.SAR, lines: [{ id: "l1", name: "Tea", quantity: 1, unitPrice: 500n }] } satisfies Order.Input
const down = (source: SourceUnavailable["source"]) => new SourceUnavailable({ source, cause: new Error("db down") })

describe("typed loader failures", () => {
  it.effect("Rules.make fails SourceUnavailable { source: rules }", () =>
    Effect.gen(function*() {
      const e = yield* Order.price(input).pipe(Effect.flip)
      expect(e).toBeInstanceOf(SourceUnavailable)
      expect(e).toMatchObject({ _tag: "SourceUnavailable", source: "rules" })
      expect(e.message).toContain("rules")
      expect(e.fix.length).toBeGreaterThan(0)
    }).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, Rules.layerLoader(Rules.make(() => Effect.fail(down("rules"))))))))

  it.effect("Taxes.make fails SourceUnavailable { source: taxes }", () =>
    Effect.gen(function*() {
      const e = yield* Order.price(input).pipe(Effect.flip)
      expect(e).toMatchObject({ _tag: "SourceUnavailable", source: "taxes" })
    }).pipe(Effect.provide(Taxes.make(() => Effect.fail(down("taxes"))))))

  it.effect("Taxes.make still prices when the loader answers", () =>
    Effect.gen(function*() {
      const priced = yield* Order.price(input)
      expect(priced.totals.vat).toBe(65n) // 5.00 incl. 15% → 0.65
    }).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, Taxes.make(() => Effect.succeed([Tax.vat({ bps: 1500 })]))))))

  it.effect("FxRates fails SourceUnavailable { source: fx }", () =>
    Effect.gen(function*() {
      const e = yield* Order.price({ ...input, lines: [{ id: "l1", name: "x", quantity: 1, unitPrice: { amount: 100n, currency: Currency.USD } }] }).pipe(Effect.flip)
      expect(e).toMatchObject({ _tag: "SourceUnavailable", source: "fx" })
    }).pipe(Effect.provide(Layer.mergeAll(Preset.Ksa, Layer.succeed(FxRates.Service, { rate: () => Effect.fail(down("fx")) })))))

  it("is a pricing error and the Promise client rejects with it", async () => {
    expect(isPricingError(down("rules"))).toBe(true)
    await using pricing = PricingClient.make({ layer: Taxes.make(() => Effect.fail(down("taxes"))) })
    const e = await pricing.price(input).catch((x) => x)
    expect(e).toBeInstanceOf(SourceUnavailable)
    expect(e.source).toBe("taxes")
  })
})
