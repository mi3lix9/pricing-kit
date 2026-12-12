/**
 * Exact rationals over `bigint`. The engine's only arithmetic: no JS `number`
 * ever touches money. `round` is the single place a fraction becomes an integer,
 * and it always takes a named mode.
 */
import type { RoundingMode } from "effect/BigDecimal"

export type { RoundingMode }

/** `n / d`, always reduced with `d > 0`. */
export interface Rational {
  readonly n: bigint
  readonly d: bigint
}

const gcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a
  let y = b < 0n ? -b : b
  while (y !== 0n) [x, y] = [y, x % y]
  return x
}

export const make = (n: bigint, d: bigint = 1n): Rational => {
  if (d === 0n) throw new RangeError("Rational: zero denominator")
  const g = gcd(n, d) || 1n
  const s = d < 0n ? -1n : 1n
  return { n: (s * n) / g, d: (s * d) / g }
}

export const int = (n: bigint): Rational => ({ n, d: 1n })
export const zero: Rational = int(0n)
export const one: Rational = int(1n)

export const add = (a: Rational, b: Rational): Rational => make(a.n * b.d + b.n * a.d, a.d * b.d)
export const sub = (a: Rational, b: Rational): Rational => make(a.n * b.d - b.n * a.d, a.d * b.d)
export const mul = (a: Rational, b: Rational): Rational => make(a.n * b.n, a.d * b.d)
export const div = (a: Rational, b: Rational): Rational => make(a.n * b.d, a.d * b.n)
export const cmp = (a: Rational, b: Rational): -1 | 0 | 1 => {
  const l = a.n * b.d
  const r = b.n * a.d
  return l < r ? -1 : l > r ? 1 : 0
}
export const min = (a: Rational, b: Rational): Rational => (cmp(a, b) <= 0 ? a : b)
export const max = (a: Rational, b: Rational): Rational => (cmp(a, b) >= 0 ? a : b)
export const isZero = (a: Rational): boolean => a.n === 0n
export const sum = (xs: Iterable<Rational>): Rational => {
  let acc = zero
  for (const x of xs) acc = add(acc, x)
  return acc
}

/** Floor division: the integer part of `a` rounded toward negative infinity. */
export const floor = (a: Rational): bigint => {
  const q = a.n / a.d
  return a.n % a.d !== 0n && a.n < 0n ? q - 1n : q
}

/** Fractional part in `[0, 1)`. */
export const frac = (a: Rational): Rational => sub(a, int(floor(a)))

/** Round to an integer with a named `BigDecimal` rounding mode. */
export const round = (a: Rational, mode: RoundingMode): bigint => {
  const q = floor(a)
  const rem = a.n - q * a.d // 0 <= rem < d
  if (rem === 0n) return q
  const neg = a.n < 0n
  switch (mode) {
    case "ceil": return q + 1n
    case "floor": return q
    case "to-zero": return neg ? q + 1n : q
    case "from-zero": return neg ? q : q + 1n
    default: {
      const twice = 2n * rem
      if (twice < a.d) return q
      if (twice > a.d) return q + 1n
      switch (mode) {
        case "half-ceil": return q + 1n
        case "half-floor": return q
        case "half-to-zero": return neg ? q + 1n : q
        case "half-from-zero": return neg ? q : q + 1n
        case "half-even": return q % 2n === 0n ? q : q + 1n
        case "half-odd": return q % 2n === 0n ? q + 1n : q
      }
    }
  }
}

/** Parse a safe integer `number` count into a Rational (throws on non-integers). */
export const fromCount = (n: number): Rational => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`not a safe integer: ${n}`)
  return int(BigInt(n))
}

export const pow10 = (e: number): bigint => 10n ** BigInt(e)
