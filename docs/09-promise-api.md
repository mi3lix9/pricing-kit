# Promise API

```ts
import { Currency, InvalidInput, Preset, isPricingError } from "pricing-kit"
import { PricingClient } from "pricing-kit/promise"

await using pricing = PricingClient.make({ layer: Preset.Ksa })

try {
  const priced = await pricing.price({
    currency: Currency.SAR,
    lines: [{ id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n }]
  })
  const refund = await pricing.refund(priced, { lines: [{ id: "l1", quantity: 1 }] })
  const split = await pricing.split(priced, { ways: 2 })
  console.log(priced.totals.payable, refund.returnAmounts.total, split.shares)
} catch (error) {
  if (error instanceof InvalidInput) console.error(error.issues.map((i) => `${i.code}: ${i.fix}`))
  else if (isPricingError(error)) console.error(error._tag, error.fix)
  else throw error
}
```

`pricing-kit/promise` is the library with Promises. No Effect knowledge needed beyond the layer that holds your policy. Same behavior, same errors, same results.

| Import | What |
|---|---|
| `PricingClient.make({ layer })` | A client |
| Types | `PricingClient`, `Options`, `CallOptions`, `Twin`, `Services` |

## ⚙️ The client

| Method | Effect twin | |
|---|---|---|
| `price(input, options?)` | `Order.price` | `Promise<Order.Priced>` |
| `check(input, options?)` | `Order.check` | `Promise<Order.Checked>` |
| `refund(priced, request, options?)` | `Order.refund` | `Promise<Order.Refund>` |
| `split(priced, request, options?)` | `Order.split` | `Promise<Order.Split>` |
| `dispose()` | | Release the runtime and the layer's resources. Idempotent |

Every call takes `CallOptions` last: `{ signal?: AbortSignal }`. Aborting interrupts the running fiber and the call rejects with `signal.reason`. A signal that is already aborted rejects before any work.

The client builds one `ManagedRuntime` **lazily, on the first call**, and reuses it. Concurrent first calls share the build. Dispose it with `await using` or `await pricing.dispose()`.

## 🧱 The layer

The `layer` option is the same policy the Effect API reads from the context: a preset, taxes, rules, a catalog, FX.

```ts
import { Effect, Layer } from "effect"
import { Catalog, Fx, Currency, Preset, Rules } from "pricing-kit"
import { PricingClient } from "pricing-kit/promise"

declare const loadItems: (ids: ReadonlyArray<string>) => Promise<ReadonlyArray<Catalog.Item>>

export const pricing = PricingClient.make({
  layer: Layer.mergeAll(
    Preset.Ksa,
    Catalog.fromPromise((query) => loadItems(query.ids)).pipe(Catalog.cached({ timeToLive: "1 minute" })),
    Fx.fixed({ base: Currency.SAR, rates: { USD: { from: 100, to: 375 } } }),
    Rules.layer([])
  )
})
```

`Catalog.fromPromise` turns a rejection into `CatalogUnavailable { reason: "failed" }`. A loader for taxes, rules or FX fails `SourceUnavailable { source }`, which rejects the call: retry it.

Merge layers that set the same service with care: `Layer.mergeAll(Preset.Ksa, Pricing.layer(patch))` replaces the preset's options. Use `Preset.ksa(patch)`.

## 🚨 Errors

Failures reject with the **same tagged error classes** the Effect API fails with, so `instanceof`, `_tag`, `fix` and `issues` all work:

| Rejection | |
|---|---|
| `InvalidInput` | `issues[]` with `code`, `path`, `message`, `fix` |
| `TaxesNotConfigured`, `UnitMismatch`, `CatalogUnavailable`, `RuleConflict`, `FxRateMissing`, `RefundExceeded` | See [Errors](11-errors.md) |
| An aborted signal | `signal.reason` |
| A defect (a bug, a thrown value in your loader) | The thrown value |

`isPricingError(value)` is true for any of the eight pricing errors. Everything else is a bug or an abort: rethrow it.

## 🔁 With another runtime

The client is plain Promises, so it works in Express handlers, Next.js route handlers, React Native and workers. In a serverless function, create the client once at module scope: the first call builds the runtime, later calls reuse it.

Next: [Testing](10-testing.md)
