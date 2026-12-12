/**
 * Injected menu data. The engine never stores or queries items: the app owns its
 * tables and writes one small layer that returns `Catalog.Item`s. Lines send item
 * ids and quantities; price, unit, categories, tax and modifiers come from here.
 *
 * Source rows are decoded on every lookup: a row that does not decode, or a failed
 * lookup, fails `CatalogUnavailable`. It is never a zero price.
 */
import { Cache, Context, type DateTime, type Duration, Effect, Layer, Option, Schema } from "effect"
import { CatalogUnavailable } from "./Errors.js"
import { Currency } from "./Currency.js"
import { Tax } from "./Tax.js"
import { Unit } from "./Unit.js"

const Minor = Schema.BigIntFromString

/** One selectable price. The most specific match wins: currency, then channel, then customer group. */
export const Price = Schema.Struct({
  amount: Minor,
  currency: Schema.optionalKey(Currency),
  channel: Schema.optionalKey(Schema.String),
  customerGroup: Schema.optionalKey(Schema.String)
})

export const Variant = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Applies to every order. `prices` entries that match more specifically win over it. */
  price: Schema.optionalKey(Minor),
  prices: Schema.optionalKey(Schema.Array(Price)),
  /** Price base, as on a line: `{ quantity: 100, unit: Unit.g }` prices per 100 g. */
  per: Schema.optionalKey(Schema.Struct({ quantity: Schema.Number, unit: Schema.optionalKey(Unit) }))
})

export const ModifierOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Minor,
  /** Own tax class; absent = the parent line's. */
  tax: Schema.optionalKey(Tax)
})

export const ModifierList = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Selected quantity per parent unit, summed over the list's options. */
  min: Schema.optionalKey(Schema.Int),
  max: Schema.optionalKey(Schema.Int),
  /** Quantity per parent unit that is free, consumed in the order the line selects options. */
  included: Schema.optionalKey(Schema.Int),
  options: Schema.Array(ModifierOption)
})

export const Item = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Opaque; frozen on the result. */
  version: Schema.String,
  /** Defaults to `Unit.piece`. */
  unit: Schema.optionalKey(Unit),
  categories: Schema.optionalKey(Schema.Array(Schema.String)),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Absent = the `Taxes` service decides. */
  tax: Schema.optionalKey(Tax),
  variants: Schema.Array(Variant),
  modifierLists: Schema.optionalKey(Schema.Array(ModifierList)),
  /** The line must carry its own `unitPrice`. */
  openPrice: Schema.optionalKey(Schema.Boolean),
  /** Defaults to true; `false` fails `item.unavailable`. */
  available: Schema.optionalKey(Schema.Boolean)
})
export type Item = typeof Item.Type

/** A menu file: decode JSON with `Schema.decodeUnknownSync(Catalog.Menu)`, then `Catalog.layer(menu)`. */
export const Menu = Schema.Struct({ version: Schema.String, items: Schema.Array(Item) })
export type Menu = typeof Menu.Type

/** One call per order: every item id of the order at once. Modifier options live inside their item. */
export interface Query {
  readonly merchant?: string
  readonly ids: ReadonlyArray<string>
  readonly currency: Currency
  readonly channel?: string
  readonly customer?: { readonly id?: string; readonly groups?: ReadonlyArray<string> }
  readonly at: DateTime.Utc
}

export interface Source {
  readonly items: (q: Query) => Effect.Effect<ReadonlyArray<Item>, CatalogUnavailable>
}

/** No catalog: lines carry their own facts and `item` is only an identity for rules. */
export const none: Source = { items: () => Effect.succeed([]) }

export const Source = Context.Reference<Source>("@pricing-kit/Catalog/Source", { defaultValue: () => none })

/** A cache handle `Catalog.cached` provides so `Catalog.invalidate` can reach it. */
const Invalidator = Context.Reference<((merchant: string | undefined) => Effect.Effect<void>) | undefined>(
  "@pricing-kit/Catalog/Invalidator", { defaultValue: () => undefined })

// A static source answers a lookup with the whole menu when an id is missing, so the resolver can suggest "did you mean".
const staticSource = (items: ReadonlyArray<Item>): Source => ({
  items: (q) => {
    const found = items.filter((i) => q.ids.includes(i.id))
    return Effect.succeed(found.length === new Set(q.ids).size ? found : items)
  }
})

const itemsOf = (items: ReadonlyArray<Item> | Menu): ReadonlyArray<Item> => ("items" in items ? items.items : items)

/** A static list: tests, small shops, a decoded menu file. */
export const layer = (items: ReadonlyArray<Item> | Menu): Layer.Layer<never> =>
  Layer.succeed(Source, staticSource(itemsOf(items)))

/** A layer from one function. */
export const make = (items: Source["items"]): Layer.Layer<never> => Layer.succeed(Source, { items })

/** Built from your own services (DB, HTTP). */
export const layerEffect = <E, R>(source: Effect.Effect<Source, E, R>): Layer.Layer<never, E, R> =>
  Layer.effect(Source, source)

/** For apps without Effect: a rejection becomes `CatalogUnavailable { reason: "failed" }`. */
export const fromPromise = (items: (q: Query) => Promise<ReadonlyArray<Item>>): Layer.Layer<never> =>
  make((q) => Effect.tryPromise({ try: () => items(q), catch: (cause) => new CatalogUnavailable({ reason: "failed", cause }) }))

/** One effect with a static list: quotes, tests. */
export const withItems = (items: ReadonlyArray<Item> | Menu) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(self, Source, staticSource(itemsOf(items)))

export { withItems as with }

const key = (merchant: string | undefined, id: string) => JSON.stringify([merchant, id])

/**
 * Cache a source layer per merchant + item id. A lookup asks the source only for the ids it misses, in one
 * call. Rows must not depend on channel, customer or time: price selection happens after the lookup.
 */
export const cached = (options: { readonly timeToLive: Duration.Input; readonly capacity?: number }) =>
  <E, R>(layer: Layer.Layer<never, E, R>): Layer.Layer<never, E, R> =>
    Layer.effectContext(Effect.gen(function*() {
      const inner = yield* Source
      const cache = yield* Cache.make<string, Item>({
        capacity: options.capacity ?? 4096, timeToLive: options.timeToLive,
        lookup: (k) => Effect.die(`Catalog.cached: no entry ${k}`)
      })
      const source: Source = {
        items: Effect.fnUntraced(function*(q) {
          const hits: Array<Item> = []
          const misses: Array<string> = []
          for (const id of new Set(q.ids)) {
            const hit = yield* Cache.getOption(cache, key(q.merchant, id))
            if (Option.isSome(hit)) hits.push(hit.value)
            else misses.push(id)
          }
          if (misses.length === 0) return hits
          const fetched = yield* inner.items({ ...q, ids: misses })
          for (const item of fetched) yield* Cache.set(cache, key(q.merchant, item.id), item)
          return [...hits, ...fetched]
        })
      }
      const invalidate = (merchant: string | undefined) =>
        Effect.gen(function*() {
          for (const k of yield* Cache.keys(cache)) {
            if ((JSON.parse(k)[0] ?? undefined) === merchant) yield* Cache.invalidate(cache, k)
          }
        })
      return Context.make(Source, source).pipe(Context.add(Invalidator, invalidate))
    })).pipe(Layer.provideMerge(layer))

/** Drop a merchant's cached items (after a menu edit). A no-op without `Catalog.cached`. */
export const invalidate = (merchant?: string): Effect.Effect<void> =>
  Effect.gen(function*() {
    const f = yield* Invalidator
    if (f !== undefined) yield* f(merchant)
  })

/**
 * The rows for an order, decoded; `undefined` when no catalog is provided. An order with no item ids
 * does not call the source.
 */
export const load = Effect.fnUntraced(function*(q: Query): Effect.fn.Return<ReadonlyArray<Item> | undefined, CatalogUnavailable, never> {
  const source = yield* Source
  if (source === none) return undefined
  if (q.ids.length === 0) return []
  const rows = yield* source.items(q)
  return yield* Effect.forEach(rows, (row) =>
    Schema.decodeUnknownEffect(Schema.toType(Item))(row).pipe(
      Effect.mapError(() => new CatalogUnavailable({
        reason: "invalid",
        ...(typeof (row as { id?: unknown } | null)?.id === "string" ? { id: (row as { id: string }).id } : {})
      }))
    ))
})
