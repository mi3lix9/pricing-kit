/**
 * Currencies: `Currency.SAR` carries `{ code, exponent, numeric }`. Money is always
 * integer minor units of one of these; the exponent says how many decimal places.
 */
import { Effect, Schema } from "effect"
import { InvalidInput, issue } from "./Errors.js"
import { ISO } from "./internal/iso4217.js"

export * from "./internal/iso4217.js"

export interface Currency<C extends string = string> {
  readonly code: C
  /** Decimal places of the minor unit: 2 for SAR, 3 for KWD, 0 for JPY. */
  readonly exponent: number
  /** ISO 4217 numeric code (`"682"`); `"000"` for custom currencies. */
  readonly numeric: string
}

export const Currency = Schema.Struct({
  code: Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9]{2,9}$/)),
  exponent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  numeric: Schema.String.check(Schema.isPattern(/^\d{3}$/))
})

/** Custom currency (loyalty points, crypto, test currencies). */
export const make = <const C extends string>(input: {
  readonly code: C
  readonly exponent: number
  readonly numeric?: string
}): Currency<C> => ({ code: input.code, exponent: input.exponent, numeric: input.numeric ?? "000" })

/** Resolve a runtime code against the ISO table (or `extra`); fails `InvalidInput` `currency.unknown`. */
export const fromCode = (
  code: string,
  extra: ReadonlyArray<Currency> = []
): Effect.Effect<Currency, InvalidInput> => {
  const found = [...extra, ...ISO].find((c) => c.code === code)
  return found
    ? Effect.succeed(found)
    : Effect.fail(
      new InvalidInput({
        issues: [issue("currency.unknown", ["currency"], `Unknown currency code ${JSON.stringify(code)}`,
          "Use an ISO 4217 code such as \"SAR\", or register a custom one with Currency.make and Currencies.layer")]
      })
    )
}
