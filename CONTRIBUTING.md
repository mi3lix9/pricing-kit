# 🤝 Contributing to pricing-kit

Thanks for helping. Bug reports, fixes, docs and new golden cases are all welcome.

## 🐛 Reporting a bug

Open an issue with:

- the pricing-kit version and runtime (Node, Bun, workerd, Hermes);
- the input (`Order.Input`) and the policy (preset, taxes, rules, catalog, FX, options). Money is `bigint`: write it as `2800n`;
- the result you got (`priced.totals`, the lines and buckets concerned) and the one you expected, **worked by hand in minor units**;
- the error `_tag` and the `issues` list for `InvalidInput`;
- the `priced.hash` if you have it.

Remove customer data and real merchant ids first.

## 🛠️ Setup

```sh
git clone https://github.com/mi3lix9/pricing-kit.git
cd pricing-kit
bun install
```

| Command | What it checks |
|---|---|
| `bun run typecheck` | Types for `src/` and `test/`, including every sample in `test/docs/` |
| `bun run test` | Golden cases, property tests, unit tests, refund and split tests, and the docs samples |
| `bun run build && bun run smoke` | The built package imports by name and runs from `dist/` |
| `bun run smoke:workerd` | After a build: the package runs in real workerd (Miniflare), without `nodejs_compat` |
| `bun run smoke:hermes` | After a build: the package bundles with Metro and runs on Hermes. The first run installs Metro, Expo's Babel preset and the Hermes CLI into `~/.cache` |

Run all of them before opening a pull request.

### Optional suite

| Suite | How to run |
|---|---|
| 🧾 fatoora-kit reconciliation | Clone [fatoora-kit](https://github.com/mi3lix9/fatoora-kit) next to this repo (`../fatoora-kit`) and run `bun install` in it, or point `FATOORA_KIT_DIR` at a clone. `bun run test test/fatoora` then checks every golden case and 395 refunds against fatoora-kit's own totals. Skipped without a clone |

## 🧭 Project layout

| Path | Contents |
|---|---|
| `src/Order/` | `Order.price`, the input and result schemas, `refund`, `split` |
| `src/Engine.ts`, `src/internal/` | The pure engine: validation, exact arithmetic (`Calc`), rationals, allocation, rule, catalog and FX resolvers |
| `src/Taxes.ts`, `src/Rules.ts`, `src/Catalog.ts`, `src/FxRates.ts` | The policy services and their loaders |
| `src/Discount.ts`, `src/Charge.ts`, `src/Match.ts`, `src/Tax.ts`, `src/Unit.ts`, `src/Currency.ts` | Data types, as JSON-safe schemas |
| `src/Promise/`, `src/Testing/` | The Promise client and the test policy |
| `test/fixtures/` | The golden cases and their catalog |
| `test/golden/`, `test/property/`, `test/invalid/` | The acceptance oracle |
| `test/docs/` | Every code sample in `docs/`, `README.md` and `skills/`, typechecked and run |
| `docs/` | User documentation |
| `skills/` | Agent skills shipped with the package |

## 🥇 How the golden fixtures work

`test/fixtures/checkout-golden.json` holds 136 cases of a fixed reference checkout profile; `checkout-golden.md` explains each one and states the invariants. Every case must pass **exactly**, with no tolerance, through both `Order.price` and `Engine.compute`.

- A golden case never changes to make a test pass. If one must change, the accounting rule behind it changed: say so in the pull request and update `checkout-golden.md` in the same commit.
- Add a case by working the expected values out by hand in minor units, with the arithmetic in a comment. Never copy an expected value from the engine.
- The property tests (`test/property/`) use independent `bigint` oracles. Keep them independent of `src/internal/Rational.ts`.

## ✍️ Guidelines

- 🔢 **Money is `bigint`.** Counts and rates are integer `number`s (basis points, unit steps, FX ratios). Never use `number` arithmetic on money.
- 🏷️ **Every rounding has a name.** A new rounding point needs a `RoundingMode` in `Pricing.Options.rounding` and a line in [Accuracy](docs/13-accuracy.md). Nothing else rounds.
- 🧪 **Test behaviour, not internals.** Add a test that fails before your fix.
- 🧊 **Refunds and splits read the frozen result only.** Never the catalog, taxes, rules or the clock.
- 📝 **Update `docs/` and `skills/`** when you change public behaviour, and the matching sample in `test/docs/docs.test.ts`. A sample that shows a number asserts it there.
- 🚫 **Never commit** real merchant data, customer data or credentials.

## 🚀 Pull requests

1. Branch from `main`.
2. Keep each pull request to one topic.
3. Describe what changed and why, and paste the output of the checks.

By contributing you agree that your work is released under the [MIT license](LICENSE).
