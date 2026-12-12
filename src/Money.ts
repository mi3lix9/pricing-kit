/**
 * Money is `bigint` minor units of a currency. `Money.parse` and `Money.toDecimal`
 * are the only bridge to decimal strings (database `numeric` columns, display);
 * the engine never sees one.
 */
import { Effect, Schema } from "effect"
import { Currency } from "./Currency.js"
import { InvalidInput, issue } from "./Errors.js"
import { pow10 } from "./internal/Rational.js"

/** Money in a specific currency, for leaves that are not in the order currency. JSON: `{ amount: "1000", currency }`. */
export const Money = Schema.Struct({ amount: Schema.BigIntFromString, currency: Currency })
export interface Money<C extends string = string> {
  readonly amount: bigint
  readonly currency: Currency<C>
}

export const make = <C extends string>(amount: bigint, currency: Currency<C>): Money<C> => ({ amount, currency })

/** `15423n` in SAR → `"154.23"`: an exact decimal string, never through a float. */
export const toDecimal = (amount: bigint, currency: Pick<Currency, "exponent">): string => {
  const neg = amount < 0n
  const digits = (neg ? -amount : amount).toString().padStart(currency.exponent + 1, "0")
  const cut = digits.length - currency.exponent
  const body = currency.exponent === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`
  return neg ? `-${body}` : body
}

/** Display string. Without a locale: the exact decimal; with one: `Intl.NumberFormat` over that exact decimal. */
export const format = (amount: bigint, currency: Pick<Currency, "exponent">, locale?: string): string => {
  const decimal = toDecimal(amount, currency)
  if (locale === undefined) return decimal
  const nf = new Intl.NumberFormat(locale, { minimumFractionDigits: currency.exponent, maximumFractionDigits: currency.exponent })
  // Intl accepts an exact decimal string (ES2023 NumberFormat v3); the lib typings only list number | bigint.
  return nf.format(decimal as unknown as number)
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

/**
 * `"28.50"` in SAR → `2850n`. Fails `InvalidInput` with `amount.invalid` (not a plain decimal:
 * NaN, exponent notation, grouping, blank) or `amount.imprecise` (more digits than the exponent).
 */
export const parse = (text: string, currency: Pick<Currency, "exponent">): Effect.Effect<bigint, InvalidInput> => {
  const m = DECIMAL.exec(text)
  if (!m) {
    return Effect.fail(new InvalidInput({ issues: [issue("amount.invalid", [], `${JSON.stringify(text)} is not a plain decimal`,
      "Use digits with an optional fraction, e.g. \"28.50\": no exponent, grouping or blanks")] }))
  }
  const [, sign, whole, fraction = ""] = m
  if (fraction.length > currency.exponent) {
    return Effect.fail(new InvalidInput({ issues: [issue("amount.imprecise", [],
      `${JSON.stringify(text)} has ${fraction.length} decimals but the currency has ${currency.exponent}`,
      "Round it first, or price below one minor unit with a per base quantity")] }))
  }
  const minor = BigInt(whole! + fraction.padEnd(currency.exponent, "0"))
  return Effect.succeed(sign === "-" ? -minor : minor)
}

/** `10 ** exponent`, the number of minor units in one major unit. */
export const minorPerMajor = (currency: Pick<Currency, "exponent">): bigint => pow10(currency.exponent)
