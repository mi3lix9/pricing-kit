import { describe, expect, it } from "vitest"
import { allocate } from "../../src/internal/Allocate.js"
import * as R from "../../src/internal/Rational.js"

describe("Rational.round", () => {
  const cases: ReadonlyArray<readonly [R.RoundingMode, ReadonlyArray<readonly [bigint, bigint, bigint]>]> = [
    ["ceil", [[5n, 2n, 3n], [-5n, 2n, -2n], [4n, 2n, 2n]]],
    ["floor", [[5n, 2n, 2n], [-5n, 2n, -3n]]],
    ["to-zero", [[5n, 2n, 2n], [-5n, 2n, -2n], [-1n, 3n, 0n]]],
    ["from-zero", [[5n, 2n, 3n], [-5n, 2n, -3n], [1n, 3n, 1n]]],
    ["half-ceil", [[5n, 2n, 3n], [-5n, 2n, -2n], [7n, 3n, 2n]]],
    ["half-floor", [[5n, 2n, 2n], [-5n, 2n, -3n]]],
    ["half-to-zero", [[5n, 2n, 2n], [-5n, 2n, -2n], [8n, 3n, 3n]]],
    ["half-from-zero", [[5n, 2n, 3n], [-5n, 2n, -3n], [7n, 3n, 2n], [-7n, 3n, -2n]]],
    ["half-even", [[5n, 2n, 2n], [7n, 2n, 4n], [-5n, 2n, -2n], [-7n, 2n, -4n]]],
    ["half-odd", [[5n, 2n, 3n], [7n, 2n, 3n], [-5n, 2n, -3n]]]
  ]
  for (const [mode, rows] of cases) {
    it(mode, () => {
      for (const [n, d, want] of rows) expect(R.round(R.make(n, d), mode)).toBe(want)
    })
  }
})

describe("allocate (largest remainder)", () => {
  it("splits exactly and gives the residual to the lowest id on ties", () => {
    const out = allocate(1n, [{ id: "C", weight: R.int(1n) }, { id: "A", weight: R.int(1n) }, { id: "B", weight: R.int(1n) }])
    expect(Object.fromEntries(out)).toEqual({ A: 1n, B: 0n, C: 0n })
  })
  it("gives a tiny line nothing when a big line has the larger remainder", () => {
    const out = allocate(100n, [{ id: "A", weight: R.int(1n) }, { id: "B", weight: R.int(10000n) }])
    expect(Object.fromEntries(out)).toEqual({ A: 0n, B: 100n })
  })
  it("never gives a zero-weight line anything", () => {
    const out = allocate(1000n, [{ id: "A", weight: R.int(0n) }, { id: "B", weight: R.int(100n) }])
    expect(Object.fromEntries(out)).toEqual({ A: 0n, B: 1000n })
  })
  it("works with rational weights", () => {
    const out = allocate(2000n, [{ id: "A", weight: R.make(115n, 1n) }, { id: "B", weight: R.make(100n, 1n) }])
    expect(Object.fromEntries(out)).toEqual({ A: 1070n, B: 930n })
  })
})
