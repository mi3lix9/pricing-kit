# Advanced

```ts
import { Allocate, Engine, Rational } from "pricing-kit/advanced"
import { Currency, Pricing, Tax } from "pricing-kit"

const result = Engine.compute(
  { currency: Currency.SAR, lines: [{ id: "a", quantity: 2, unitPrice: 11500n }] },
  { options: Pricing.defaults, taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] } }
)

if (result._tag === "Success") result.success.totals.payable // 26450n
```

`pricing-kit/advanced` holds the building blocks under `Order.price`. Use them in a React Native render, a worker or a server that does not want an Effect runtime, or to build your own helpers. The high-level API calls them for you, so you rarely need them.

| Module | What |
|---|---|
| [`Engine`](#engine) | `Engine.compute`: pure, synchronous pricing |
| [`resolveCatalog`](#-a-catalog-without-effect) | The catalog step of `Order.price`, synchronous |
| [`Rational`](#rational) | Exact `bigint` rationals with named rounding |
| [`Allocate`](#allocate) | Largest-remainder allocation |

## Engine

`Engine.compute(input, resolved)` validates the input (every issue at once), attaches what the resolvers provided, and runs the exact arithmetic. It returns an `effect/Result`: `{ _tag: "Success", success: Priced }` or `{ _tag: "Failure", failure: PricingError }`. It never throws for a bad order.

`Order.price` is this function plus the shell that reads the context, loads taxes, rules and the catalog, fetches FX rates and reads the clock. The same input and the same `resolved` give a byte-identical `Priced`.

| `resolved` field | |
|---|---|
| `options` | `Pricing.Options`: `Pricing.defaults`, or `Pricing.merge(Pricing.defaults, patch)` |
| `taxes` | `{ _tag: "provided", taxes }`, `{ _tag: "none" }` or `{ _tag: "unconfigured" }` (fails `TaxesNotConfigured`) |
| `rules` | `{ rules, pricedAt, source }`: the rules in force and the instant to check them at. `pricedAt` is a `DateTime.Utc`. Absent: no rules are consulted |
| `rates` | A `ReadonlyMap` of FX rates keyed `"from>to"`: `new Map([["USD>SAR", { from: 100, to: 375 }]])` |
| `currencies` | Currencies a JSON code resolves against. Default: ISO 4217 |
| `catalog` | `CatalogFacts`: what the catalog resolver attached to lines. Produced by `resolveCatalog` (below), or by `Order.price` |

```ts
import { DateTime } from "effect"
import { Currency, Discount, Match, Money, Pricing, Tax } from "pricing-kit"
import { Engine } from "pricing-kit/advanced"

export const result = Engine.compute(
  {
    currency: Currency.SAR,
    lines: [
      { id: "a", quantity: 1, unitPrice: 10000n, item: { id: "latte", categories: ["drinks"] } },
      { id: "b", quantity: 1, unitPrice: Money.make(1000n, Currency.USD) }
    ]
  },
  {
    options: Pricing.defaults,
    taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] },
    rules: {
      rules: [Discount.percent({ id: "drinks10", bps: 1000, on: Match.categories(["drinks"]) })],
      pricedAt: DateTime.toUtc(DateTime.makeUnsafe("2027-03-01T13:00:00Z")),
      source: "provided"
    },
    rates: new Map([["USD>SAR", { from: 100, to: 375 }]])
  }
)
```

Line `a` gets 10.00 off, and line `b` is 10.00 USD converted to 37.50 SAR.

Without `rules`, `priced.pricedAt` is absent and the clock never matters. Pass `pricedAt` to consult rules.

## 🍔 A catalog without Effect

`resolveCatalog(input, items, options)` is the catalog step `Order.price` runs before the engine. It turns lines that name a catalog item (and their modifiers) into plain priced lines, and returns `CatalogFacts` to freeze on the result. Then `Engine.compute(..., { catalog })`:

```ts
import { Result } from "effect"
import { Catalog, Currency, Pricing, Tax } from "pricing-kit"
import { Engine, resolveCatalog } from "pricing-kit/advanced"

const menu: ReadonlyArray<Catalog.Item> = [
  { id: "latte", name: "Latte", version: "7", categories: ["drinks"], variants: [{ id: "regular", name: "Regular", price: 1400n }] }
]

export const price = () => {
  const resolved = resolveCatalog(
    { currency: Currency.SAR, lines: [{ id: "l1", quantity: 2, item: { id: "latte" } }] },
    menu,
    Pricing.defaults
  )
  if (Result.isFailure(resolved)) throw resolved.failure // InvalidInput: item.unknown, variant.unknown, ...
  return Engine.compute(resolved.success.input, {
    options: Pricing.defaults,
    taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] },
    catalog: resolved.success.catalog
  })
}
```

`items` is a `ReadonlyArray<Catalog.Item>` (`undefined` means no catalog). Pass `catalog` to `compute` so the result freezes the item facts and versions, as `Order.price` does: refunds and splits then reuse them, never the catalog.

## Rational

Exact rationals over `bigint`: the engine's only arithmetic. No JS `number` ever touches money.

| Function | |
|---|---|
| `Rational.make(n, d = 1n)` | `n / d`, reduced, `d > 0`. Throws `RangeError` on a zero denominator |
| `Rational.int(n)` | `n / 1` |
| `Rational.zero`, `Rational.one` | |
| `add`, `sub`, `mul`, `div` | Exact |
| `cmp`, `min`, `max`, `isZero`, `sum` | |
| `floor`, `frac` | |
| `round(r, mode)` | The one place a fraction becomes an integer, with a named `RoundingMode` |
| `fromCount(n)` | A safe-integer `number` to a rational. Throws on a non-integer |
| `pow10(e)` | `10n ** BigInt(e)` |

```ts
import { Rational } from "pricing-kit/advanced"

Rational.round(Rational.make(5n, 2n), "half-even") // 2n
Rational.round(Rational.make(5n, 2n), "half-from-zero") // 3n
Rational.round(Rational.make(-5n, 2n), "half-from-zero") // -3n
```

`RoundingMode` is `"ceil" | "floor" | "to-zero" | "from-zero" | "half-ceil" | "half-floor" | "half-to-zero" | "half-from-zero" | "half-even" | "half-odd"`.

## Allocate

`Allocate.allocate(total, shares)` splits the integer `total` over `shares` (`{ id, weight: Rational }`) in proportion to their weights, by **largest remainder**. It returns `[id, amount]` sorted by id. Ties go to the lowest stable id (plain code-unit order), never to array position, so reordering lines cannot move a halala. A zero-weight share always gets zero.

```ts
import { Allocate, Rational } from "pricing-kit/advanced"

const share = (id: string) => ({ id, weight: Rational.int(1n) })

Allocate.allocate(100n, [share("a"), share("b"), share("c")]) // [["a", 34n], ["b", 33n], ["c", 33n]]
```

`Allocate.byId` is the id comparison it uses.

Next: [Accuracy](13-accuracy.md)
