# pricing-kit

Exact order pricing for TypeScript, built on Effect.

`docs/` (user docs) and `skills/` (agent skills shipped in the npm package) are public: update them with any change to public behaviour. `internal/` is our gitignored research and design notes; the design spec is `internal/design/design.md`.

# Accuracy rules

- Money is `bigint` minor units everywhere in the public API. Counts and rates are integer `number`s (basis points, quantity steps, FX ratios).
- Inside the engine, intermediates are exact rationals (`bigint` numerator and denominator). Never use JavaScript `number` arithmetic on money.
- Every rounding happens at a named point with a named `RoundingMode`; nothing else rounds.
- `test/fixtures/checkout-golden.json` (136 cases) and the invariants in `test/fixtures/checkout-golden.md` are the acceptance oracle: every case must pass exactly, no tolerances.

# Learning more about Effect

This repository uses the Effect TypeScript library (v4).

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect APIs and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.
