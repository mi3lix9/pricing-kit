# Loaders: rules, taxes and FX from your data

Every loader is a function from a query to data, wrapped in a Layer. Build each layer once.

## Rules from a table

Row shape (a JSON column): the schema of `Discount.Discount` or `Charge.Charge`, as JSON.

```json
{ "_tag": "Percent", "kind": "discount", "id": "happy", "bps": 2000,
  "on": { "_tag": "Categories", "ids": ["drinks"] },
  "hours": [{ "days": ["MO", "TU", "WE", "TH", "FR"], "from": "16:00", "until": "19:00" }] }
```

```ts
import { Effect, Layer, Schema } from "effect"
import { Charge, Discount, Rules, SourceUnavailable } from "pricing-kit"

declare const db: { activeRules(merchant: string | undefined): Promise<ReadonlyArray<{ json: unknown }>> }

// a row's JSON is a discount or a charge; its `kind` tells them apart
const decodeRule = Schema.decodeUnknownEffect(Schema.toType(Schema.Union([Discount.Discount, Charge.Charge])))

const load = (merchant: string | undefined) =>
  Effect.tryPromise(() => db.activeRules(merchant)).pipe(
    Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRule(row.json))),
    Effect.mapError((cause) => new SourceUnavailable({ source: "rules", cause })) // the order is not priced, never a wrong price
  )

export const RulesLive = Layer.unwrap(
  Rules.cached({ timeToLive: "5 minutes" })(Rules.make((query) => load(query.merchant))).pipe(Effect.map(Rules.layerLoader))
)
```

- Money fields are integer strings in JSON (`"amount": "1000"`); dates are ISO strings.
- The loader sees the first caller's query on a cache miss, so load by merchant only. `valid`, `hours` and `conditions` are applied by the engine at `priced.pricedAt`.
- To retry or serve stale data instead of failing, replace `Effect.mapError` with your policy: `Effect.retry`, `Effect.catch` returning the last good list. `Taxes.make` and `FxRates.Source.rate` fail the same `SourceUnavailable` (`source: "taxes"` / `"fx"`).

## Taxes per merchant

```ts
import { Effect } from "effect"
import { Tax, Taxes } from "pricing-kit"

declare const db: { taxesOf(merchant: string | undefined): Promise<ReadonlyArray<{ category: "S" | "Z" | "E" | "O"; bps: number; code: string | null }>> }

export const TaxesLive = Taxes.cached({ timeToLive: "10 minutes" })(
  Taxes.make((query) =>
    Effect.promise(() => db.taxesOf(query.merchant)).pipe(
      Effect.map((rows) => rows.map((r): Tax.Tax => ({ category: r.category, bps: r.bps, ...(r.code === null ? {} : { code: r.code }) })))
    )
  )
)
```

`Taxes.make` loaders run only while no fixed `Taxes` layer is provided. A `Tax` must be consistent: `S` needs a rate above 0, `Z`, `E` and `O` need 0.

## FX rates from a source

```ts
import { Effect } from "effect"
import { Fx } from "pricing-kit"

declare const ratesApi: { get(from: string, to: string): Promise<{ from: number; to: number } | undefined> }

export const FxLive = Fx.layer({
  rate: (from, to) => Effect.promise(() => ratesApi.get(from.code, to.code)).pipe(Effect.map((r) => (r ? { ...r, source: "rates-api" } : undefined)))
})
```

Rates are positive integer ratios between minor units: 100 USD cents = 375 SAR halalas is `{ from: 100, to: 375 }`. Use a large pair for precision (`{ from: 10000, to: 37512 }`). Return `undefined` when there is none: the order fails `FxRateMissing`. The result records every rate used.

## All together

```ts
import { Layer } from "effect"
import { Preset } from "pricing-kit"

declare const CatalogLive: Layer.Layer<never>
declare const RulesLive: Layer.Layer<never>
declare const TaxesLive: Layer.Layer<never>
declare const FxLive: Layer.Layer<never>

export const PolicyLive = Layer.mergeAll(Preset.ksa({ pricesIncludeTax: false }) /* options only */, CatalogLive, RulesLive, TaxesLive, FxLive)
```

`Preset.ksa(...)` provides both options **and** a fixed `Taxes` layer, which wins over `Taxes.make`. For loader-based taxes use `Pricing.layer({ timeZone, pricesIncludeTax, rounding })` for the options and `TaxesLive` for the taxes, not the preset.
