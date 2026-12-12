# 📱 Runtimes

pricing-kit is plain JavaScript on Effect. It has no native modules, no `fetch`, no Web Crypto, no file system and no `node:` imports, so it runs the same everywhere ES2022 and `bigint` run.

## 🧭 What runs where

| | Node | Bun | Cloudflare Workers (workerd) | React Native (Hermes) | Browsers |
|---|---|---|---|---|---|
| `pricing-kit` (Effect API) | ✅ | ✅ | ✅ | ✅ | ✅ |
| `pricing-kit/promise` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `pricing-kit/advanced` (`Engine.compute`) | ✅ | ✅ | ✅ | ✅ | ✅ |
| `pricing-kit/testing` | ✅ | ✅ | ➖ for tests | ➖ for tests | ➖ for tests |
| Needs | ES2022 | ES2022 | no `nodejs_compat` | `TextEncoder` / `TextDecoder` | ES2022, `bigint` |

Checked by `bun run smoke` (the built package imported by name on Node), `bun run smoke:workerd` (real workerd through Miniflare, without `nodejs_compat`) and `bun run smoke:hermes` (Metro with Expo's Babel preset, then the Hermes CLI). Each prices an order with the Effect API, the Promise client and the pure engine. Bun and browsers run the same JavaScript; they are not in the smoke suite.

Monorepos can consume the TypeScript source instead of `dist`: every export has a `mi3lix9:source` condition (a unique name, so enabling it does not also switch other packages that ship a `source` condition) (and `bun`, which Bun picks up by itself) pointing at `src/*.ts`.

### ☁️ Cloudflare Workers

No flags needed. Create the `PricingClient` once at module scope and reuse it across requests; the runtime builds on the first call.

```ts
import { Currency, Preset } from "pricing-kit"
import { PricingClient } from "pricing-kit/promise"

const pricing = PricingClient.make({ layer: Preset.Ksa })

export default {
  async fetch(request: Request): Promise<Response> {
    const { lines } = (await request.json()) as { lines: Array<{ id: string; quantity: number; unitPrice: string }> }
    const priced = await pricing.price({
      currency: Currency.SAR,
      lines: lines.map((l) => ({ ...l, unitPrice: BigInt(l.unitPrice) }))
    })
    return Response.json({ payable: priced.totals.payable.toString() })
  }
}
```

`bigint` does not serialize with `JSON.stringify`. Send money as integer strings (`"2800"`) and write responses with `.toString()`, or encode a whole result with `Schema.encodeSync(Order.Priced)`.

### 📱 React Native

Import `pricing-kit`, `pricing-kit/promise` or `pricing-kit/advanced` as usual. Hermes needs `TextEncoder` and `TextDecoder`, which React Native provides; the smoke test polyfills just those two only because the Hermes CLI it runs on predates them. There is no `Buffer`, crypto or WebAssembly requirement.

For a render that must not pay for a runtime, use the pure engine:

```ts
import { Currency, Pricing, Tax } from "pricing-kit"
import { Engine } from "pricing-kit/advanced"

export const quote = (quantity: number) => {
  const result = Engine.compute(
    { currency: Currency.SAR, lines: [{ id: "a", quantity, unitPrice: 2800n }] },
    { options: Pricing.merge(Pricing.defaults, { pricesIncludeTax: true }), taxes: { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] } }
  )
  return result._tag === "Success" ? result.success.totals.payable : undefined
}
```

`Engine.compute` is synchronous and takes plain data, so it fits a `useMemo`. Pass `at` or `rules.pricedAt` yourself: the engine never reads a clock.

### 🌐 Browsers

Bundlers need no configuration. Keep `bigint` out of `JSON.stringify` and out of `localStorage` as is: store `Schema.encodeSync(Order.Priced)` output.

## 🧾 The POS pattern: price on the device, confirm on the server

A POS can price offline for the screen, but the server is the authority:

```mermaid
sequenceDiagram
  participant POS as 📱 POS (pricing-kit)
  participant S as 🖥️ Server (pricing-kit)
  POS->>POS: Order.price(input) for the screen
  POS->>S: input: ids, quantities, codes, quotedPayable
  S->>S: Order.price(input) with the merchant's policy
  S-->>POS: priced (hash, quote)
  Note over S: capture only if quote.canCapture
```

- Send **facts** (ids, quantities, codes, the quoted payable), never a price or a total.
- The server prices again with its own catalog, taxes and rules and compares with `quotedPayable`.
- Keep the server's `Priced` with the order. Refunds and splits read it, never the device's.

See the [`pricing-kit-integration`](../skills/pricing-kit-integration/SKILL.md) skill for offline catalogs and caching.

Next: [fatoora-kit integration](15-fatoora.md)
