<div align="center">

<img src="assets/icon.svg" width="96" height="96" alt="pricing-kit">

# pricing-kit

**Exact order pricing for TypeScript.**<br>
Lines, modifiers, units, discounts, charges, inclusive and exclusive VAT, rules, catalogs, multi-currency, refunds and splits. Integer money, no floating point.

[![npm](https://img.shields.io/npm/v/pricing-kit?color=6366f1)](https://www.npmjs.com/package/pricing-kit)
[![license](https://img.shields.io/badge/license-MIT-blue)](#-license)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](https://www.typescriptlang.org)
[![Effect](https://img.shields.io/badge/built%20on-Effect%20v4-black)](https://effect.website)

[📚 Docs](docs/README.md) · [🚀 Getting started](docs/01-getting-started.md) · [🤖 Agent skills](#-agent-skills) · [🤝 Contributing](CONTRIBUTING.md)

</div>

> [!NOTE]
> **Unofficial.** pricing-kit is a community project. It is not affiliated with, or endorsed by, ZATCA or any other tax authority.

## ✨ Why pricing-kit

- 🔢 **Exact by construction**: money is `bigint` minor units, rates are basis points, quantities are unit steps. Inside, every intermediate is an exact rational. No `number` arithmetic on money.
- 🏷️ **Every rounding has a name**: price, tax and discount each have a `RoundingMode`. Nothing else rounds.
- 🧾 **The whole checkout waterfall**: merchandise → item discounts → order discounts → item charges → order charges → VAT per category → payable, with tip, cash rounding, prepaid and quote protection.
- 💸 **Inclusive and exclusive VAT**: standard, zero-rated, exempt and outside-scope (`S`, `Z`, `E`, `O`) never merge. Line VAT and bucket VAT are both reported.
- 🎟️ **Rules as data**: schedules, time zones, codes, manual apply, block, combining, and an `explain` for every rule that did not apply. Rules round-trip through JSON.
- 📚 **Catalog and policy are yours**: a small loader returns your items; taxes and rules load per merchant, cached. Lines send ids and quantities, never prices.
- 🌍 **Multi-currency**: foreign prices, exact FX ratios, and report-currency totals.
- ↩️ **Refunds and splits**: cumulative, from the frozen result only. The last refund takes the last halala.
- 🧪 **Proven**: 136 golden cases and 24 property tests, all exact. No tolerances.
- ⚡ **Effect or Promises**: a full [Effect](https://effect.website) API, and the same API with `async`/`await`.
- 🪶 **Pure JavaScript**: runs on Node, Bun, Cloudflare Workers, Hermes (React Native) and browsers.

## 📦 Install

```sh
npm install pricing-kit effect
# or: bun add pricing-kit effect · pnpm add pricing-kit effect
```

### 🤖 Or let your coding agent do it

Paste this into Claude Code, Cursor, Codex or any coding agent, in your app's repo:

```text
Add exact order pricing to this app with the pricing-kit npm package.

1. Install pricing-kit with this repo's package manager, run `npx skills sync`, and read the
   pricing-kit and pricing-kit-integration skills before writing any code.
2. Before coding, ask me with your question tool (one question per decision, with options):
   - Where prices come from: a database catalog, a menu file, or the client (ad hoc lines).
   - Whether prices include VAT, and which taxes apply (KSA 15% is a preset).
   - Where discount and charge rules live: code, a database, or per merchant.
   - Whether orders use other currencies, and where exchange rates come from.
   - Whether the POS must price offline.
3. Use the Effect API (`pricing-kit`) if this app uses Effect, otherwise `pricing-kit/promise`.
4. Money is `bigint` minor units everywhere. Never use `number` arithmetic on money, and never
   round by hand: use the named rounding modes of the policy.
5. Price on the server, from facts (ids, quantities, codes), and freeze the `Priced` result
   (it carries a `hash`) with the order. Refund and split from that frozen result.
6. Test with `pricing-kit/testing`, then add the golden cases you care about as tests.
```

## 🚀 Quick start

### With Promises

```ts
import { Currency, Preset } from "pricing-kit"
import { PricingClient } from "pricing-kit/promise"

await using pricing = PricingClient.make({ layer: Preset.Ksa })

const priced = await pricing.price({
  currency: Currency.SAR,
  lines: [{ id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n }]
})

priced.totals.payable // bigint, minor units (halalas)
```

### With Effect

```ts
import { Effect } from "effect"
import { Currency, Discount, Order, Preset, Unit } from "pricing-kit"

const lunch = Discount.percent({ id: "lunch", bps: 1000 })

const program = Effect.gen(function* () {
  const priced = yield* Order.price({
    currency: Currency.SAR,
    lines: [
      { id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n, discounts: [lunch] },
      { id: "l2", name: "Rice", quantity: 1250, unit: Unit.kg, unitPrice: 1200n } // 1.250 kg
    ]
  })
  return priced.totals.payable // 6540n: 65.40 SAR, VAT included
})

program.pipe(Effect.provide(Preset.Ksa))
```

`Preset.Ksa` is KSA VAT: prices include 15% VAT, half-up rounding. Pricing without a tax set fails `TaxesNotConfigured` instead of silently changing money.

## 🧭 How it fits together

```mermaid
flowchart LR
  I["Order.Input<br/>facts: lines, codes, customer"] --> P["Order.price"]
  C["Policy (context)<br/>Taxes · Rules · Catalog · FxRates · Pricing"] --> P
  P --> W["Waterfall<br/>merchandise → discounts → charges → VAT"]
  W --> R["Priced<br/>totals · lines · taxes · explain · hash"]
  R --> F["Order.refund"]
  R --> S["Order.split"]
```

The input carries **facts**. The context carries **policy**. The same input under another policy gives another result, and the result records which policy produced it.

## 📥 Entry points

| Import | What you get |
|---|---|
| `pricing-kit` | `Order`, `Discount`, `Charge`, `Tax`, `Taxes`, `Rules`, `Match`, `Catalog`, `Currency`, `Money`, `Fx`, `Unit`, `Preset`, `Pricing` and every error |
| `pricing-kit/promise` | `PricingClient`: the same operations with Promises; failures reject with the tagged error |
| `pricing-kit/testing` | `PricingTest.layer`: a ready test policy: taxes, options, rules, catalog, FX and an optional frozen clock |
| `pricing-kit/advanced` | `Engine.compute` (pure, synchronous), `resolveCatalog` and `CatalogFacts`, `Rational` with named rounding, `Allocate` |
| `pricing-kit/fatoora` | Turns a priced order or refund into [fatoora-kit](https://github.com/mi3lix9/fatoora-kit) invoice input, totals checked to the halala |

## 🔌 Bring your own policy

| Service | Default | Swap in |
|---|---|---|
| 🧾 `Taxes` | none: pricing fails | `Preset.Ksa`, `Taxes.layer([...])`, `Taxes.make(loader)` per merchant, `Taxes.none` |
| ⚙️ `Pricing` options | half-up, exclusive prices, UTC | `Pricing.layer(patch)`, `Preset.ksa(patch)`, `Pricing.withOptions(patch)` for one call |
| 🎟️ `Rules` | none | `Rules.layer([...])`, `Rules.make(loader)`, `Rules.cached(...)` |
| 📚 `Catalog` | none: lines carry their prices | `Catalog.layer(items)`, `Catalog.make(loader)`, `Catalog.fromPromise`, `Catalog.cached(...)` |
| 💱 `FxRates` | none: foreign prices fail | `Fx.fixed({ base, rates })`, `Fx.layer(source)` |
| 🪙 `Currencies` | ISO 4217 | `Currencies.layer([custom])` |

## 📚 Documentation

| | |
|---|---|
| 🚀 [Getting started](docs/01-getting-started.md) | Install, price your first order with Effect and with Promises |
| 🧠 [Concepts](docs/02-concepts.md) | Integer money, exact rationals, named rounding, facts vs policy, the waterfall |
| 🧾 [Orders](docs/03-orders.md) | Lines, units, modifiers, discounts, charges, prepaid, quotes, cash rounding, tip |
| 💸 [Taxes](docs/04-taxes.md) | Categories, inclusive prices, line VAT vs attributed VAT, presets, loaders, stacked non-VAT levies |
| 🎟️ [Rules](docs/05-rules.md) | Match, triggers, schedules, conditions, apply and block, combining, explain |
| 📚 [Catalog](docs/06-catalog.md) | Items, price selection, modifiers, overrides, per-merchant loaders, cache, offline |
| 💱 [Currencies](docs/07-currencies.md) | Currency, Money, FX, report currencies |
| ↩️ [Refunds and splits](docs/08-refunds-and-splits.md) | Cumulative refunds, fees, split by ways, lines and amounts |
| ⏳ [Promise API](docs/09-promise-api.md) | Using pricing-kit without Effect |
| 🧪 [Testing](docs/10-testing.md) | `PricingTest`, frozen clocks, golden tests |
| 🚨 [Errors](docs/11-errors.md) | Every error tag and issue code, and what to do |
| 🛠️ [Advanced](docs/12-advanced.md) | `Engine.compute`, `Rational`, `Allocate` |
| ✅ [Accuracy](docs/13-accuracy.md) | How we prove correctness |
| 📱 [Runtimes](docs/14-runtimes.md) | Node, Bun, Workers, React Native, browsers |
| 🧾 [fatoora-kit integration](docs/15-fatoora.md) | From a priced order to a ZATCA invoice |

## 🤖 Agent skills

pricing-kit ships [agent skills](skills/) so coding agents (Claude Code, Cursor, Codex and others) use it correctly:

| Skill | Teaches |
|---|---|
| `pricing-kit` | The golden path: price, discounts, rules, catalog, currencies, refunds, splits |
| `pricing-kit-integration` | Wiring a real app: catalog and rules from a database, per-merchant loaders, caching, Promise vs Effect, POS offline |
| `pricing-kit-troubleshooting` | Error tags, issue codes, and "my total is off by one halala" |

```sh
# from the npm package you installed (skills stay in step with the package version)
npx skills sync

# or straight from GitHub, via skills.sh
npx skills add mi3lix9/pricing-kit
```

## 🛡️ Correctness

pricing-kit is checked against a fixed reference checkout profile:

- ✅ 136 golden cases pass exactly: every line, document discount, document charge, tax bucket, allocation and total.
- 🔁 24 property tests over generated carts hold the accounting invariants (see [Accuracy](docs/13-accuracy.md)).
- ↩️ Refund sequences conserve every balance and a full reversal exhausts them exactly.
- 📱 The built package runs on Node, in real workerd (Miniflare) and on Hermes.

## 🤝 Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the checks to run and how the golden fixtures work.

## 📄 License

[MIT](LICENSE). ZATCA and the related names are used only to describe compatibility.
