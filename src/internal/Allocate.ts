/**
 * Largest-remainder allocation. Ties go to the lowest stable id (plain code-unit
 * order), never to array position, so reordering input lines cannot move a cent.
 */
import * as R from "./Rational.js"

export interface Share {
  readonly id: string
  readonly weight: R.Rational
}

export const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Split the integer `total` over `shares` in proportion to their weights.
 * Returns `[id, amount]` sorted by id. A zero-weight share always gets zero.
 */
export const allocate = (total: bigint, shares: ReadonlyArray<Share>): ReadonlyArray<readonly [string, bigint]> => {
  const sorted = [...shares].sort((a, b) => byId(a.id, b.id))
  const sumW = R.sum(sorted.map((s) => s.weight))
  if (R.isZero(sumW) || total === 0n) return sorted.map((s) => [s.id, 0n] as const)
  const exact = sorted.map((s) => R.mul(R.int(total), R.div(s.weight, sumW)))
  const base = exact.map(R.floor)
  let left = total - base.reduce((a, b) => a + b, 0n)
  const order = exact
    .map((e, i) => ({ i, frac: R.frac(e), live: !R.isZero(sorted[i]!.weight) }))
    .filter((x) => x.live)
    .sort((a, b) => R.cmp(b.frac, a.frac) || byId(sorted[a.i]!.id, sorted[b.i]!.id))
  const out = [...base]
  for (const x of order) {
    if (left <= 0n) break
    out[x.i]! += 1n
    left -= 1n
  }
  return sorted.map((s, i) => [s.id, out[i]!] as const)
}
