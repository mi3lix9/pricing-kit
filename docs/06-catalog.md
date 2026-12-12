# Catalog

```ts
import { Effect } from "effect"
import { Catalog, Currency, Order, Preset } from "pricing-kit"

const burger: Catalog.Item = {
  id: "burger", name: "Burger", version: "41", categories: ["mains"],
  variants: [
    { id: "single", name: "Single", price: 2200n },
    { id: "double", name: "Double", prices: [{ amount: 2800n }, { amount: 3100n, channel: "delivery" }] }
  ],
  modifierLists: [{ id: "extras", name: "Extras", included: 1, options: [{ id: "cheese", name: "Cheese", price: 200n }] }]
}

Order.price({
  currency: Currency.SAR,
  channel: "delivery",
  lines: [{ id: "l1", quantity: 2, item: { id: "burger", variant: "double" }, modifiers: [{ option: "cheese", quantity: 2 }] }]
}).pipe(Catalog.with([burger]), Effect.provide(Preset.Ksa))
```

The engine never stores or queries items. **Your app owns its tables** and writes one small layer that returns `Catalog.Item`s. Lines send item ids and quantities; price, unit, categories, tax and modifiers come from the catalog. A client cannot send a price for a catalog item.

With no catalog provided, lines carry their own `unitPrice`, `name` and `tax`, and `item` is only an identity for [rules](05-rules.md).

## 📦 `Catalog.Item`

| Field | Notes |
|---|---|
| `id`, `name` | |
| `version` | Opaque string. Frozen on the result: `priced.policy.source.catalog.versions` |
| `unit` | `Unit.piece` by default |
| `categories`, `tags` | For rule matching |
| `tax` | Absent: the `Taxes` service decides |
| `variants` | `{ id, name, price?, prices?, per? }`. A line names a variant, which is optional when the item has exactly one |
| `modifierLists` | Extras ([below](#-modifiers)) |
| `openPrice` | The line must carry its own `unitPrice` (`price.required`) |
| `available` | Default true. `false` fails `item.unavailable` |

Money is `bigint` minor units in the order currency, unless a price names a `currency`. A **menu file** decodes from JSON (money as integer strings): `Schema.decodeUnknownSync(Catalog.Menu)({ version, items })`, then `Catalog.layer(menu)`.

## 🏷️ Price selection

A variant has a generic `price` and optional `prices`. The most specific match wins, in this order: **currency, then channel, then customer group**, and the generic price is the fallback.

```ts
import type { Catalog } from "pricing-kit"
import { Currency } from "pricing-kit"

export const double: Catalog.Item["variants"][number] = {
  id: "double", name: "Double",
  prices: [
    { amount: 2800n }, // everyone
    { amount: 3100n, channel: "delivery" },
    { amount: 2700n, currency: Currency.AED },
    { amount: 2600n, customerGroup: "staff" }
  ]
}
```

| Order has | Price |
|---|---|
| nothing special | 28.00 |
| `channel: "delivery"` | 31.00 |
| `currency: AED` | 27.00 |
| `customer.groups: ["staff"]` | 26.00 |
| AED **and** delivery | 27.00 (currency beats channel) |
| delivery **and** staff | 31.00 (channel beats group) |

A variant with no matching price fails `price.missing`. `per` on a variant is a price base, as on a line.

## 🧂 Modifiers

A catalog item lists modifier lists, each with options:

| Field | Meaning |
|---|---|
| `min`, `max` | Selected quantity per parent unit, summed over the list's options. Outside it: `modifier.count` |
| `included` | Quantity per parent unit that is free, consumed in the order the line selects options |
| `options[].price`, `.tax` | Minor units; own tax class, else the parent line's |

A line selects with `{ option: "cheese", quantity: 2 }`. Quantity and `included` are per one parent unit, so 2 double burgers with `included: 1` and 2 cheeses each charge `(2 − 1) × 2 = 2` cheeses. Each charged modifier becomes its own line `<lineId>/<option>` with `relatedTo: "<lineId>"`; a modifier fully covered by `included` produces no line, but is still listed in the parent's `PricedLine.modifiers` (`{ id, name, quantity, free, charged, line? }`) so a receipt can print it. In the example above: line `l1` is 2 × 31.00, `l1/cheese` is 2 × 2.00.

## ✏️ Price overrides

A line may replace a catalog price, audited, but only on channels you allow:

```ts
import { Preset } from "pricing-kit"

export const policy = Preset.ksa({ priceOverrides: { channels: ["pos"], requireReason: true } })
```

```ts
import type { Order } from "pricing-kit"

export const line = {
  id: "l1", quantity: 1, item: { id: "burger", variant: "double" },
  priceOverride: { unitPrice: 2000n, reason: "damaged", by: "sam" }
} satisfies Order.Line
```

The result keeps `priced.line("l1").override`: `{ from: 2800n, to: 2000n, reason: "damaged", by: "sam" }`. An override on another channel, with no channel, by default (no `priceOverrides`), or without a reason when `requireReason` is on, fails `price.overrideNotAllowed`.

## 🗄️ Loaders: your database

```ts
import { Catalog, CatalogUnavailable } from "pricing-kit"
import { Effect } from "effect"

declare const db: {
  items(input: { merchant: string | undefined; ids: ReadonlyArray<string> }): Promise<ReadonlyArray<Catalog.Item>>
}

export const CatalogLive = Catalog.make((query) =>
  Effect.tryPromise({
    try: () => db.items({ merchant: query.merchant, ids: query.ids }),
    catch: (cause) => new CatalogUnavailable({ reason: "failed", cause })
  })
)
```

One call per order, with every distinct item id at once: `{ merchant, ids, currency, channel, customer, at }`. An order with no item ids does not call the source. Map your rows to `Catalog.Item` in the loader: money as `bigint`, ids and names as strings.

| Constructor | Use |
|---|---|
| `Catalog.layer(items \| menu)` | A static list: tests, small shops, a decoded menu file |
| `Catalog.make(load)` | A layer from one function returning `Effect<Item[], CatalogUnavailable>` |
| `Catalog.layerEffect(effect)` | Built from your own services |
| `Catalog.fromPromise(load)` | For apps without Effect: a rejection becomes `CatalogUnavailable { reason: "failed" }` |
| `Catalog.with(items)` / `Catalog.withItems` | One effect with a static list |
| `Catalog.cached({ timeToLive })(layer)` | Cache a source per merchant and item id |
| `Catalog.invalidate(merchant?)` | Drop a merchant's cached items after a menu edit |

### Failures are never a zero price

Rows are decoded on every lookup. A failed lookup is `CatalogUnavailable { reason: "failed" }`; a row that does not decode is `CatalogUnavailable { reason: "invalid", id }`. In both cases the order is **not priced**. An unknown id, a missing variant, an unavailable item or a locked field is an `InvalidInput` with a did-you-mean fix (`item.unknown`, `variant.unknown`, `item.unavailable`, `price.locked`, `unit.locked`, `modifier.unknown`). See [Errors](11-errors.md).

## ⚡ Cache

```ts
import { Layer } from "effect"
import { Catalog } from "pricing-kit"

declare const CatalogLive: Layer.Layer<never>

export const Cached = CatalogLive.pipe(Catalog.cached({ timeToLive: "1 minute" }))
```

`Catalog.cached` asks the source only for the ids it misses, in one call. Cached rows must not depend on channel, customer or time: **price selection happens after the lookup**, so the same rows serve every channel. Call `Catalog.invalidate(merchant)` after an edit, or let the time-to-live expire. Pass `Catalog.invalidate()` with no merchant for the single-tenant case.

Taxes and rules cache the same way (`Taxes.cached`, `Rules.cached`).

## 🧊 Facts are frozen

Each priced catalog line keeps `line.item`: `{ id, variant, name, price, per, unit, categories, tax, version }`. Refunds and splits read these, never the catalog, so a price change after the sale cannot change a refund. Store the whole `Priced` with the order.

## 📴 Offline (POS)

A POS that must price with no network needs the catalog and policy on the device:

- Ship the menu as a `Catalog.Menu` JSON file, decode it once, and use `Catalog.layer(menu)`. Refresh it when online and bump `version`.
- Load taxes and rules the same way (`Taxes.layer`, `Rules.layer`) from a synced copy.
- Price with `PricingClient` and static layers. With no Effect runtime at all, run `resolveCatalog(input, items, options)` then `Engine.compute(..., { catalog })` from [`pricing-kit/advanced`](12-advanced.md#-a-catalog-without-effect).
- Keep the `Priced` result with the sale and reconcile with the server by its `hash`.

See the `pricing-kit-integration` skill for a worked layout.

Next: [Currencies](07-currencies.md)
