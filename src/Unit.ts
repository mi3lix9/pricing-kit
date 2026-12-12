/**
 * Units mirror currencies: a unit has a `precision` and quantities are integer
 * steps of `10^-precision` (1250 steps of `Unit.kg` is 1.250 kg). `factor` is the
 * unit's size in the dimension's base (g, ml, cm, min, piece), so kg → g is 1000.
 * Codes are UN/ECE Recommendation 20.
 */
import { Schema } from "effect"

export const Dimension = Schema.Literals(["count", "mass", "volume", "length", "time"])
export type Dimension = typeof Dimension.Type

export const Unit = Schema.Struct({
  code: Schema.String,
  dimension: Dimension,
  precision: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  factor: Schema.Int.check(Schema.isGreaterThan(0))
})
export interface Unit extends Schema.Schema.Type<typeof Unit> {}

export const make = (input: {
  readonly code: string
  readonly dimension: Dimension
  readonly precision: number
  readonly factor?: number
}): Unit => ({ code: input.code, dimension: input.dimension, precision: input.precision, factor: input.factor ?? 1 })

/** Same unit with another precision: half portions are `withPrecision(Unit.piece, 1)`, quantity 5 = 0.5. */
export const withPrecision = (unit: Unit, precision: number): Unit => ({ ...unit, precision })

export const piece: Unit = make({ code: "H87", dimension: "count", precision: 0 })
export const kg: Unit = make({ code: "KGM", dimension: "mass", precision: 3, factor: 1000 })
export const g: Unit = make({ code: "GRM", dimension: "mass", precision: 0 })
export const l: Unit = make({ code: "LTR", dimension: "volume", precision: 3, factor: 1000 })
export const ml: Unit = make({ code: "MLT", dimension: "volume", precision: 0 })
export const m: Unit = make({ code: "MTR", dimension: "length", precision: 3, factor: 100 })
export const cm: Unit = make({ code: "CMT", dimension: "length", precision: 0 })
export const h: Unit = make({ code: "HUR", dimension: "time", precision: 2, factor: 60 })
export const min: Unit = make({ code: "MIN", dimension: "time", precision: 0 })
