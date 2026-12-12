# Testing

```ts
import { it, expect } from "@effect/vitest"
import { Effect } from "effect"
import { Currency, Order } from "pricing-kit"
import { PricingTest } from "pricing-kit/testing"

it.effect("prices a burger", () =>
  Effect.gen(function* () {
    const priced = yield* Order.price({
      currency: Currency.SAR,
      lines: [{ id: "l1", name: "Burger", quantity: 1, unitPrice: 11500n }]
    })
    expect(priced.totals.vat).toBe(1500n)
    expect(priced.totals.payable).toBe(11500n)
  }).pipe(Effect.provide(PricingTest.layer())))
```

`pricing-kit/testing` is everything an app needs to price orders in a test. It needs nothing else: no database, no network, no clock setup.

## 🧪 `PricingTest.layer(options?)`

A complete test policy: `Preset.Ksa`, so prices include 15% VAT, half-up rounding, `Asia/Riyadh` hours.

| Option | |
|---|---|
| `taxes` | Replace the VAT set: `PricingTest.layer({ taxes: [Tax.vat({ bps: 500 })] })` |
| `options` | A deep patch over the KSA options, as in `Preset.ksa(options)`: `{ pricesIncludeTax: false }` |
| `now` | Freeze the `Clock` at this instant (ISO string, epoch millis or `Date`) |

| `rules` | The merchant's rules, as `Rules.layer`. Default: none |
| `catalog` | A static menu (`Catalog.Item[]` or `Catalog.Menu`), as `Catalog.layer`. Default: no catalog |
| `fx` | Fixed rates, as `Fx.fixed`. Default: none (converting fails `FxRateMissing`) |

One layer prices a whole order. To bring your own loaders instead, compose the real layers next to it:

```ts
import { Effect, Layer } from "effect"
import { Catalog, Currency, Fx, Order, Rules } from "pricing-kit"
import { PricingTest } from "pricing-kit/testing"

declare const menu: ReadonlyArray<Catalog.Item>

export const layer = Layer.mergeAll(
  PricingTest.layer({ now: "2027-03-01T13:00:00Z" }),
  Catalog.layer(menu),
  Rules.layer([]),
  Fx.fixed({ base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } })
)

export const run = (input: Order.Input) => Effect.runPromise(Order.price(input).pipe(Effect.provide(layer)))
```

### Time

`now` freezes the `Clock`: plain `Effect.runPromise` and the Promise client read that instant, and it stands still. Without `now` the ambient clock is untouched, so inside `@effect/vitest`'s `it.effect` the `TestClock` stays in charge. Move it with `TestClock.setTime(...)` or `TestClock.adjust(...)`.

```ts
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { Order } from "pricing-kit"
import { PricingTest } from "pricing-kit/testing"

declare const input: Order.Input

it.effect("the happy hour starts at 16:00 in Riyadh", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2027-03-01T13:00:00Z")) // Monday 16:00 in Riyadh
    return yield* Order.price(input)
  }).pipe(Effect.provide(PricingTest.layer())))
```

A simpler way to pin the time is `at` in the input: `Order.price({ ...input, at: DateTime.makeUnsafe("2027-03-01T13:00:00Z") })`.

## ⏳ With the Promise client

```ts
import { PricingClient } from "pricing-kit/promise"
import { PricingTest } from "pricing-kit/testing"

await using pricing = PricingClient.make({ layer: PricingTest.layer({ now: "2026-12-09T09:00:00Z" }) })
```

## ✅ Your own golden tests

Pricing is deterministic, so the best test of your policy is a table of inputs and expected payables, worked by hand:

```ts
import { expect, it } from "vitest"
import { Effect } from "effect"
import { Currency, Order } from "pricing-kit"
import { PricingTest } from "pricing-kit/testing"

const cases = [
  { name: "one burger", lines: [{ id: "a", quantity: 1, unitPrice: 11500n }], payable: 11500n, vat: 1500n },
  { name: "two lattes", lines: [{ id: "a", quantity: 2, unitPrice: 2800n }], payable: 5601n, vat: 731n } // see Taxes: inclusive back-out
]

for (const c of cases) {
  it(c.name, async () => {
    const priced = await Effect.runPromise(Order.price({ currency: Currency.SAR, lines: c.lines }).pipe(Effect.provide(PricingTest.layer())))
    expect([priced.totals.payable, priced.totals.vat]).toEqual([c.payable, c.vat])
  })
}
```

Tips:

- Write expected values by hand, in minor units, with the arithmetic in a comment. Do not copy them from the engine.
- Assert `priced.totals` and the lines you care about. Assert `priced.hash` only to check that two inputs are the same order.
- Test the failures: `Effect.flip(Order.price(bad))` gives the error. Assert `_tag` and the issue `code`.
- For the cases that matter to a tax authority, keep golden fixtures like the ones in this repo's `test/fixtures/checkout-golden.json` ([Accuracy](13-accuracy.md)).

Next: [Errors](11-errors.md)
