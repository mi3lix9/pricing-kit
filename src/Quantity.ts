/**
 * Quantities are integer `number` steps of a unit's precision: `1250` of `Unit.kg`
 * is 1.250 kg. No fraction crosses the API; `toDecimal` is for invoices and receipts
 * (EN 16931 BT-129).
 */
import type { Unit } from "./Unit.js"

/** `1250` steps of `Unit.kg` → `"1.250"`. Exact: the steps are an integer and the scale is a power of ten. */
export const toDecimal = (steps: number, unit: Pick<Unit, "precision">): string => {
  const neg = steps < 0
  const digits = BigInt(Math.abs(steps)).toString().padStart(unit.precision + 1, "0")
  const cut = digits.length - unit.precision
  const body = unit.precision === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`
  return neg ? `-${body}` : body
}
