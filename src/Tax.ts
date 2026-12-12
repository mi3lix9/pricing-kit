/**
 * Tax classes as JSON-safe data. A tax has a UBL/ZATCA category (`S` standard,
 * `Z` zero-rated, `E` exempt, `O` outside scope) and a rate in basis points.
 * Zero-rated, exempt and outside-scope never merge, even though all three are 0%.
 */
import { Schema } from "effect"

export const Category = Schema.Literals(["S", "Z", "E", "O"])
export type Category = typeof Category.Type

export const Tax = Schema.Struct({
  category: Category,
  /** Rate in basis points: 1500 = 15%. */
  bps: Schema.Int,
  /** Exemption or reason code (e.g. `VATEX-SA-35`) for `Z`, `E` and `O`. */
  code: Schema.optionalKey(Schema.String)
})
export interface Tax extends Schema.Schema.Type<typeof Tax> {}

/** Standard-rated: `Tax.vat({ bps: 1500 })`. */
export const vat = (input: { readonly bps: number }): Tax => ({ category: "S", bps: input.bps })
/** Zero-rated (`Z`), optionally with its exemption code. */
export const zero = (code?: string): Tax => (code === undefined ? { category: "Z", bps: 0 } : { category: "Z", bps: 0, code })
/** Exempt (`E`). */
export const exempt = (code?: string): Tax => (code === undefined ? { category: "E", bps: 0 } : { category: "E", bps: 0, code })
/** Outside the scope of the tax (`O`). */
export const outOfScope = (code?: string): Tax => (code === undefined ? { category: "O", bps: 0 } : { category: "O", bps: 0, code })

/** Total ordering used for VAT buckets: category letter, then rate. */
export const compare = (a: Tax, b: Tax): number =>
  a.category < b.category ? -1 : a.category > b.category ? 1 : a.bps - b.bps

export const key = (t: Tax): string => `${t.category}:${t.bps}`
