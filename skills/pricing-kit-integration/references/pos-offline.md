# POS offline

A POS prices for the screen with no network, and the server confirms.

## On the device

1. **Sync** the merchant's menu as a `Catalog.Menu` JSON file (`{ version, items }`, money as integer strings), the tax set and the rules (JSON rows). Store them locally. Refresh when online.
2. **Decode once** at startup:

   ```ts
   import { Schema } from "effect"
   import { Catalog } from "pricing-kit"

   declare const file: unknown // the synced menu JSON
   export const menu = Schema.decodeUnknownSync(Catalog.Menu)(file)
   ```

3. **Build the policy** from the local copies: `Catalog.layer(menu)`, `Taxes.layer(taxes)` (or `Preset.ksa(...)`), `Rules.layer(rules)`.
4. **Price** with `PricingClient.make({ layer })` for each cart change. It is fast and has no I/O. Create it once.
5. **Show** `priced.totals.payable`, `priced.explain` and `priced.available` (manual discounts as buttons).
6. **Keep** the `Priced` (`Schema.encodeSync(Order.Priced)`) with the sale.

With no Effect runtime at all, `resolveCatalog(input, menu, options)` turns catalog lines into priced ones (`CatalogFacts`), then `Engine.compute(input, { options, taxes, catalog })` prices them. Both are in `pricing-kit/advanced`.

## Sending to the server

Send **facts**: line ids, `item`, quantities, modifiers, codes, `apply`/`block`, customer groups, channel, payment method, the `at` instant the sale happened, and `quotedPayable` (what the screen showed). Never prices or totals.

## On the server

Price again with the server's policy and compare:

```ts
import { DateTime } from "effect"
import type { Order } from "pricing-kit"
import type { PricingClient } from "pricing-kit/promise"

declare const pricing: PricingClient
declare const facts: Omit<Order.Input, "at"> & { at: string }
declare const quotedPayable: bigint

export const confirm = async () => {
  const priced = await pricing.price({ ...facts, at: DateTime.makeUnsafe(facts.at), quotedPayable })
  if (!priced.quote?.canCapture) {
    // the menu or a rule changed since the device last synced: return the server's total and ask the cashier to accept it
  }
  return priced
}
```

- A mismatch is expected after a menu change. `quote.difference` is `server − device`. Never auto-accept it by editing `payableRounding`.
- Record the server's `priced.hash` and `policy.source.catalog.versions`: they show which menu version each side used.
- Refund and split from the server's stored `Priced`.

## Offline sales

Queue the facts with a client-generated order id and the sale instant (`at`). On sync, price with `at` set to that instant so time-based rules (happy hour) apply as they did at the counter. If the server's total differs, record both and let a person reconcile: pricing-kit reports the difference and never hides it.

## Keep it light

- One `PricingClient` per app process; do not rebuild layers per cart.
- Sync the menu by `version`; replace the whole `Catalog.layer` when it changes.
- `bigint` does not survive `JSON.stringify` or `AsyncStorage`: store `Schema.encodeSync(Order.Priced)` output and menu JSON as strings.
