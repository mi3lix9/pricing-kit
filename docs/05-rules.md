# Rules

```ts
import { Effect } from "effect"
import { Currency, Discount, Match, Order, Rules } from "pricing-kit"
import { PricingTest } from "pricing-kit/testing"

const happyHour = Discount.percent({
  id: "happy",
  bps: 2000,
  on: Match.categories(["drinks"]),
  hours: [{ days: ["MO", "TU", "WE", "TH", "FR"], from: "16:00", until: "19:00" }]
})

const program = Order.price({
  currency: Currency.SAR,
  lines: [{ id: "l1", quantity: 2, unitPrice: 1500n, item: { id: "latte", categories: ["drinks"] } }]
}).pipe(Rules.with([happyHour]))

// Monday 16:00 in Riyadh (UTC+3): the rule applies
program.pipe(Effect.provide(PricingTest.layer({ now: "2027-03-01T13:00:00Z" })))
```

A **rule** is a `Discount` or a `Charge` plus the fields that say what it applies to, when, and how it combines. Rules are policy: they live in the context (`Rules`), and the order carries only facts (`codes`, `apply`, `block`). A client cannot invent a discount.

## 🎯 What a rule applies to

`on` and `exclude` take a `Match`, a plain-data matcher that round-trips through JSON:

| Matcher | Matches a line when |
|---|---|
| `Match.all` | Always |
| `Match.items(["burger"])` | `line.item.id` is listed |
| `Match.variants(["burger:double"])` | `line.item.id:line.item.variant` is listed |
| `Match.categories(["drinks"])` | One of `line.item.categories` is listed |
| `Match.tags(["grill"])` | One of `line.tags` is listed (catalog tags are added) |
| `Match.any([...])`, `Match.every([...])`, `Match.not(m)` | Composition |

`Match.test(matcher, { item, tags })` runs one by hand.

A matcher sees only what a line says about itself, so a line needs `item` or `tags` to be matched. With a [catalog](06-catalog.md), categories and tags come from the item.

| Rule shape | Becomes |
|---|---|
| Percent discount, no `on` | An order discount over every line |
| Percent discount with `on` | A line discount on each matching line |
| Fixed discount, `per: "order"` | An order discount; `on`, if given, becomes its `eligible` lines |
| Fixed discount, `per: "line"` or `"unit"` | A line discount on each matching line (every line without `on`) |
| Percent charge without `on`, fixed charge `per: "order"` | An order charge (it needs its own `tax`) |
| Other charges | A line charge on each matching line |

## ⏰ When it applies

| Field | Meaning |
|---|---|
| `trigger` | `"automatic"` (default): applies when it matches. `"manual"`: only when staff `apply` it. `{ code: "WELCOME" }`: when `input.codes` has it, case-insensitively |
| `valid` | Half-open `[from, until)`, checked at `priced.pricedAt` |
| `hours` | Weekly windows in `Pricing.Options.timeZone`. Absent or empty is always |
| `conditions` | `minSubtotal`, `customerGroups`, `channels` |

```ts
import { DateTime } from "effect"
import { Discount } from "pricing-kit"

export const ramadan = Discount.percent({
  id: "ramadan",
  bps: 1000,
  trigger: { code: "RAMADAN10" },
  valid: { from: DateTime.makeUnsafe("2027-02-18T00:00:00Z"), until: DateTime.makeUnsafe("2027-03-20T00:00:00Z") },
  conditions: { minSubtotal: 5000n, customerGroups: ["members"], channels: ["pos"] }
})
```

### Time

- The instant is `input.at`, else the Effect `Clock`. It is recorded as `priced.pricedAt`, and it is part of the `hash` whenever rules were consulted.
- `hours` are local to `Pricing.Options.timeZone` (`Preset.Ksa` sets `Asia/Riyadh`; the default is `UTC`). A `from` is inclusive and `until` exclusive: 16:00 to 19:00 covers 16:00 and 18:59.
- A window with `until <= from` runs past midnight and belongs to the day it **starts**: `{ days: ["MO"], from: "22:00", until: "02:00" }` covers Monday 22:00 to Tuesday 02:00.
- Days are `"SU" "MO" "TU" "WE" "TH" "FR" "SA"`. Daylight saving follows the zone.
- An unknown zone fails `InvalidInput` (`options.timeZone`).

### Conditions

| Condition | Checked against |
|---|---|
| `minSubtotal` | The order's net after item discounts, before order discounts and charges |
| `customerGroups` | `input.customer.groups`: one match is enough |
| `channels` | `input.channel` |

A failed check is an explanation (`minNotMet`, `groupNotMet`, `channelNotMet`), never an error.

## 🙋 Apply and block

| Field | Where | Meaning |
|---|---|---|
| `apply` | order or line | Staff applied a manual rule (a rule value, or its id as in JSON). An order-level `apply` uses the rule's own `on`; a line-level one restricts it to that line |
| `block` | line | The rule must not touch this line. Wins over `apply` and over automatic matches |

`apply` skips the trigger (a code rule can be applied without the code) but still honours `valid`, `hours` and `conditions`. An unknown id fails `ref.unknown` with a "did you mean" fix.

```ts
import { Currency, Discount, type Order } from "pricing-kit"

export const staffDiscount = Discount.percent({ id: "staff", bps: 5000, trigger: "manual" })

export const input = {
  currency: Currency.SAR,
  lines: [{ id: "l1", quantity: 1, unitPrice: 2000n }],
  apply: ["staff"]
} satisfies Order.Input
```

## 🧩 Combining

| Field | Meaning |
|---|---|
| `priority` | Higher first (default 0), ties by id. Line discounts always come before order discounts |
| `combinesWith` | The classes it may share a line with: `"line"` (a discount on its lines), `"order"` (an order discount). Absent is all; `[]` is alone. `"delivery"` is reserved |
| `stopAfter` | Once applied to a line, lower-priority rules skip that line |
| `stack` | `"sequential"` (default): each takes its share of what is left. `"additive"`: percentages of the amount before the run of additive discounts |

Sequential 10% and 10% of 100.00 is 19.00 off; additive is 20.00 off.

Two discounts that cannot combine and have the **same priority** on the same line fail `RuleConflict`. Break the tie:

```ts
import { Discount } from "pricing-kit"

export const a = Discount.percent({ id: "a", bps: 1000, combinesWith: [], priority: 1 }) // alone, and wins
export const b = Discount.percent({ id: "b", bps: 1000 }) // explained as lostToCombination
```

Charges never combine or conflict.

## 🔍 Explain and available

Every rule that matched a line but did not (fully) apply is in `priced.explain`:

| `reason` | Meaning |
|---|---|
| `notStarted`, `ended` | Outside `valid` |
| `outsideHours` | Outside `hours` |
| `minNotMet`, `groupNotMet`, `channelNotMet` | A condition failed |
| `codeNotEntered` | A `{ code }` rule and the code is not in `codes` |
| `manualNotApplied` | A manual rule nobody applied |
| `blocked` | The line blocks it |
| `lostToCombination` | A higher-priority rule excluded it, or `stopAfter` |
| `ineffective` | It applied but changed nothing (a zero discount) |

```ts
import type { Order } from "pricing-kit"

declare const priced: Order.Priced

priced.explain // [{ id: "happy", kind: "discount", reason: "outsideHours", lines: ["l1"] }]
priced.available // [{ lineId: "l1", rules: ["staff"] }]: manual rules on offer for each line
```

`available` is an offer, not an application: show it to staff as buttons. A manual rule is not offered while its schedule says no.

`priced.discount(id)` and `priced.charge(id)` give the applied amount (negative for discounts) and **throw** when the rule did not apply: check `priced.explain` first, or read `priced.adjustments`.

## 🗄️ Where rules live

| Source | Use |
|---|---|
| `Rules.layer([...])` | The same rules for every order |
| `Rules.layerEffect(build)` | Built once from your own services |
| `Rules.make(load)` + `Rules.layerLoader(loader)` | A loader that runs for every order: one layer serves every merchant |
| `Rules.cached({ timeToLive })(loader)` | Cache a loader per `merchant`. Returns an `Effect<Loader>` |
| `Rules.with([...])` | Rules for one effect |
| `Rules.none` | No rules (the default) |

A loader gets `{ merchant, channel, customer, at }` and fails `SourceUnavailable({ source: "rules" })` when it cannot answer. Prefer one that depends on the merchant only, so it can be cached.

```ts
import { Effect, Layer } from "effect"
import { Rules } from "pricing-kit"

declare const loadFromDb: (merchant: string | undefined) => Effect.Effect<ReadonlyArray<Rules.Rule>>

export const RulesLive = Layer.unwrap(
  Rules.cached({ timeToLive: "5 minutes" })(Rules.make((query) => loadFromDb(query.merchant))).pipe(Effect.map(Rules.layerLoader))
)
```

Rules are JSON. Decode rows from a database with the schema:

```ts
import { Schema } from "effect"
import { Discount } from "pricing-kit"

const row = { _tag: "Percent", id: "happy", kind: "discount", bps: 2000, on: { _tag: "Categories", ids: ["drinks"] } }
export const rule = Schema.decodeUnknownSync(Schema.toType(Discount.Discount))(row)
```

Rows need `kind` (`"discount"` or `"charge"`): the constructors set it. A rule without one fails `rule.kindMissing`; duplicate ids fail `rule.duplicateId`. Money is a `bigint` (an integer string in JSON), dates are ISO strings.

Next: [Catalog](06-catalog.md)
