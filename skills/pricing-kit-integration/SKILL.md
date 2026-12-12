---
name: pricing-kit-integration
description: >-
  Wire `pricing-kit` (exact order pricing for TypeScript, Effect v4 or Promises) into a real app for
  production. Covers loading the catalog from a database (Catalog.make, Catalog.fromPromise, row to
  Catalog.Item mapping), loading discount and charge rules from a database (Rules.make, Rules.cached,
  JSON rows), per-merchant taxes (Taxes.make, Taxes.cached), multi-tenant caching and invalidation,
  FX rates from a source, choosing Effect or the Promise client (PricingClient), server-authoritative
  pricing with quotedPayable, storing the Priced result and refunds, handling CatalogUnavailable and
  other errors in an HTTP handler, and POS offline pricing with a synced menu. Use when productionizing
  pricing-kit, connecting it to Postgres, Prisma, Drizzle or an API, multi-merchant SaaS, restaurant
  POS, caching, or deciding where prices and rules come from.
---

# pricing-kit integration

Policy is a Layer (Effect) or the `layer` option of `PricingClient.make` (Promise). Defaults are for demos: **no taxes (pricing fails), no rules, no catalog, no FX**. Production wires all four from your data.

Related: `pricing-kit` (usage), `pricing-kit-troubleshooting` (errors).

## The architecture in one picture

| Concern | Lives | Source |
|---|---|---|
| Facts: ids, quantities, codes, customer groups, channel, payment method, quoted total | Request body | The client (POS, web, app) |
| Items, prices, modifiers | `Catalog` | Your tables, mapped to `Catalog.Item` |
| Discounts and fees | `Rules` | Your tables, decoded as JSON rows |
| VAT set | `Taxes` | Config or a per-merchant table |
| Exchange rates | `FxRates` | A table or API |
| Rounding, time zone, price basis | `Pricing` options | `Preset.ksa(...)` or `Pricing.layer(...)` |

The client never sends a price (catalog items are locked), a tax or a rule. The server prices from facts and keeps the result.

## 1. Pick the API

| App | Use |
|---|---|
| Effect | `Order.price(input).pipe(Effect.provide(PolicyLive))` |
| Express, Next.js, Hono, workers, React Native | `PricingClient.make({ layer: PolicyLive })` once at module scope; `await using` or `dispose()` at shutdown |
| A render with no runtime, no I/O | `Engine.compute` from `pricing-kit/advanced` (lines carry their own prices) |

## 2. Catalog from a database

Map rows to `Catalog.Item` inside the loader. Money is `bigint`, ids and names are strings. A row that does not decode fails the order with `CatalogUnavailable { reason: "invalid", id }`: it is never priced as zero.

```ts
import { Effect } from "effect"
import { Catalog, CatalogUnavailable } from "pricing-kit"

declare const db: { items(input: { merchant: string | undefined; ids: ReadonlyArray<string> }): Promise<ReadonlyArray<Row>> }
type Row = { id: string; name: string; version: number; variants: Array<{ id: string; name: string; price_minor: string }> }

const toItem = (row: Row): Catalog.Item => ({
  id: row.id, name: row.name, version: String(row.version),
  variants: row.variants.map((v) => ({ id: v.id, name: v.name, price: BigInt(v.price_minor) }))
})

export const CatalogLive = Catalog.make((query) =>
  Effect.tryPromise({
    try: async () => (await db.items({ merchant: query.merchant, ids: query.ids })).map(toItem),
    catch: (cause) => new CatalogUnavailable({ reason: "failed", cause })
  })
)
```

Rules for loaders:

- One call per order, with every distinct item id: do `WHERE id = ANY($ids)`, not a query per line. `query` also has `currency`, `channel`, `customer`, `at`.
- Store money as integer minor units (`bigint`, or `numeric` read as a string). Never a float. `BigInt(row.price)` throws on a non-integer string: that is the right failure.
- `version` is any string that changes when the item changes (an `updated_at`, a revision). It is frozen on the result.
- Return channel, currency and customer-group prices as `variant.prices`. Selection happens after the lookup, so one cached row serves every channel.
- Promise apps: `Catalog.fromPromise((query) => loadItems(query))` (a rejection becomes `failed`).

## 3. Rules from a database

Rules are JSON. Store them as rows (a JSON column is fine), decode with the schema, and serve them with a loader:

Decode a row with `Schema.toType(Schema.Union([Discount.Discount, Charge.Charge]))`. Rows need `kind: "discount" | "charge"`, `_tag: "Percent" | "Amount"`, bigint money as integer strings and ISO dates. See [references/loaders.md](references/loaders.md) for the full loader with decoding, caching and failure handling.

A loader (`Rules.make`, `Taxes.make`, `FxRates.Source.rate`) fails with `SourceUnavailable({ source })` when it cannot answer. Decide per failure: retry, serve a stale copy, or fail it (the order is not priced, never a wrong price).

## 4. Per-merchant taxes

```ts
import { Effect } from "effect"
import { Tax, Taxes } from "pricing-kit"

export const TaxesLive = Taxes.make((query) => Effect.succeed(query.merchant === "uae-branch" ? [Tax.vat({ bps: 500 })] : [Tax.vat({ bps: 1500 })]))
```

Use `Taxes.cached({ timeToLive })` on a database-backed loader; it keys on merchant, channel and customer groups.

## 5. Caching

| What | Cache | Key | Invalidate |
|---|---|---|---|
| Catalog | `Catalog.cached({ timeToLive })(CatalogLive)` | merchant + item id | `Catalog.invalidate(merchant)` after an edit |
| Rules | `Rules.cached({ timeToLive })(loader)` | merchant | TTL, or rebuild the layer |
| Taxes | `Taxes.cached({ timeToLive })(layer)` | merchant + channel + customer groups | TTL |

A cached loader must not depend on `at`, the customer id, or (for rules) channel or customer: the first caller's query is the one the loader sees. Cache the data, let the engine apply the schedule and conditions.

Build the cached layer **once** (module scope, or the app's layer), not per request: a new layer per request is an empty cache per request.

## 6. Server-authoritative pricing

```ts
import { Schema } from "effect"
import { Order } from "pricing-kit"
import type { PricingClient } from "pricing-kit/promise"

declare const pricing: PricingClient
declare const facts: Order.Input
declare const quotedPayable: bigint
declare const reply: (status: number, body: unknown) => void
declare const orders: { save(row: { id: string; priced: unknown; hash: string }): Promise<void> }

export const handler = async (id: string) => {
  const priced = await pricing.price({ ...facts, quotedPayable }) // facts from the client, policy from the server
  if (!priced.quote?.canCapture) return reply(409, { payable: priced.totals.payable.toString() }) // re-quote
  await orders.save({ id, priced: Schema.encodeSync(Order.Priced)(priced), hash: priced.hash })
}
```

- Price on the server, from facts. Compare with the total the client showed using `quotedPayable`.
- Store the **encoded `Priced`** with the order (JSON, money as strings). Refunds and splits read it: `Schema.decodeUnknownSync(Order.Priced)(stored)`.
- Store each `Refund` too, and pass them all as `previous`.
- Pin the pricing instant for a re-price: `at: DateTime.makeUnsafe(order.createdAt)`.

## 7. Errors in a handler

| Error | HTTP |
|---|---|
| `InvalidInput` | 422 with `issues` (each has a `fix`) |
| `CatalogUnavailable` (`failed`) | 503, retry |
| `CatalogUnavailable` (`invalid`) | 500, a data bug: alert on `id` |
| `RuleConflict`, `FxRateMissing`, `TaxesNotConfigured`, `UnitMismatch` | 500: a configuration bug |
| `RefundExceeded` | 409 with `available` |
| Anything else | A defect: rethrow |

Serialize money with `.toString()`: `JSON.stringify` throws on `bigint`.

## 8. POS offline

See [references/pos-offline.md](references/pos-offline.md): a synced menu file, the same policy on the device, price for the screen, confirm on the server by `quotedPayable`.

## Checklist

- [ ] Taxes configured from your data; `TaxesNotConfigured` cannot occur.
- [ ] Money columns are integer minor units; no floats in or out.
- [ ] One call per order in each loader; caches built once; invalidation after edits.
- [ ] The server prices; the client sends facts and the quoted total.
- [ ] `Priced` and every `Refund` stored with the order.
- [ ] Failure mapping above; `bigint` never reaches `JSON.stringify`.
- [ ] Tests on `PricingTest.layer` for each policy decision, with hand-worked expected values.
