/**
 * Recipe costing and studio (shelf) pricing, in exact rationals. Inputs are decimal `number`s or
 * decimal strings (read through their shortest decimal text, never through float arithmetic), outputs are
 * `Rational`s in major units (riyals) or `null` where the old float code returned `NaN`.
 * `toNumber` is for display, `toMinor` is the named-rounding bridge to `bigint` minor units.
 * The only roundings are the shelf-price ceiling (`ceil` to the increment) and `toMinor`'s mode.
 */
import type { Currency } from "./Currency.js"
import * as R from "./internal/Rational.js"
import type { Rational, RoundingMode } from "./internal/Rational.js"
import * as Unit from "./Unit.js"

export type { Rational }

/** A decimal as typed: `12.5`, `"12.5"`. `NaN`, `Infinity` and malformed text are invalid inputs. */
export type Decimal = number | string

export const ONLINE_FEE_RATE = 0.025
export const ONLINE_FEE_FIXED = 0.25
export const MAX_MARGIN_PERCENT = 95
export const STUDIO_WASTE_RATE = 0.05

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i

/** Exact value of a decimal, or `null` when it is not a finite plain decimal. */
const exact = (x: Decimal): Rational | null => {
  const m = DECIMAL.exec(typeof x === "number" ? (Number.isFinite(x) ? String(x) : "") : x.trim())
  if (!m) return null
  const [, sign, whole, fraction = "", exp = "0"] = m
  const e = Number(exp) - fraction.length
  const n = BigInt(whole! + fraction) * (sign === "-" ? -1n : 1n)
  return e >= 0 ? R.int(n * R.pow10(e)) : R.make(n, R.pow10(-e))
}

const nonNegative = (q: Rational | null): q is Rational => q !== null && q.n >= 0n
const positive = (q: Rational | null): q is Rational => q !== null && q.n > 0n
const positiveInt = (q: Rational | null): q is Rational => positive(q) && q.d === 1n

const HUNDRED = R.int(100n)
const HALF = R.make(1n, 2n)

/** Nearest `number` to `q`, for display. Exact when numerator and denominator fit 53 bits. */
export const toNumber = (q: Rational): number => Number(q.n) / Number(q.d)

/** `q` major units to `bigint` minor units of `currency`, rounded with the named `mode`. */
export const toMinor = (q: Rational, currency: Pick<Currency, "exponent">, mode: RoundingMode): bigint =>
  R.round(R.mul(q, R.int(R.pow10(currency.exponent))), mode)

const ceilTo = (q: Rational, increment: Rational): Rational => R.mul(R.int(R.round(R.div(q, increment), "ceil")), increment)

/** Add or multiply, `null` as soon as one side is unknown. */
const both = (a: Rational | null, b: Rational | null, f: (a: Rational, b: Rational) => Rational) =>
  a === null || b === null ? null : f(a, b)
const divide = (a: Rational | null, b: Rational | null) => (b !== null && b.n === 0n ? null : both(a, b, R.div))

// ---------- Recipe ----------

export type RecipeUnit = "g" | "kg" | "ml" | "l" | "piece"

const UNITS: Record<RecipeUnit, Unit.Unit> = { g: Unit.g, kg: Unit.kg, l: Unit.l, ml: Unit.ml, piece: Unit.piece }

export interface RecipeIngredient {
  readonly packagePrice: Decimal
  readonly packageQuantity: Decimal
  readonly packageUnit: RecipeUnit
  readonly usedQuantity: Decimal
  readonly usedUnit: RecipeUnit
}

export interface RecipeInput {
  readonly yieldPieces: Decimal
  readonly ingredients: ReadonlyArray<RecipeIngredient>
  readonly packaging: Decimal
  readonly otherExpenses: Decimal
  readonly workMinutes: Decimal
  readonly monthlyPay: Decimal
  readonly workDaysPerMonth: Decimal
  readonly workHoursPerDay: Decimal
  readonly online: boolean
  readonly piecesPerInvoice: Decimal
  readonly marginPercent: Decimal
  readonly priceMode: "suggested" | "manual"
  readonly sellingPrice: Decimal
}

export type RecipeIssue =
  | "yieldPieces" | "ingredients" | "packaging" | "otherExpenses" | "workMinutes"
  | "workPlan" | "piecesPerInvoice" | "marginPercent" | "sellingPrice"

type Q = Rational | null

export interface RecipeResult {
  readonly valid: boolean
  readonly issues: ReadonlyArray<RecipeIssue>
  readonly ingredientCosts: ReadonlyArray<Q>
  readonly ingredientsTotal: Rational
  readonly hourlyRate: Q
  readonly laborCost: Q
  readonly recipeTotal: Q
  readonly costPerPiece: Q
  readonly sellingPrice: Q
  readonly feePerPiece: Q
  readonly profitPerPiece: Q
  readonly profitPerRecipe: Q
  readonly actualMarginPercent: Q
  readonly ingredientCostPercent: Q
  readonly suggestedPrice: Q
  readonly suggestedFeePerPiece: Q
  readonly suggestedProfitPerPiece: Q
}

/** Cost of the used quantity of one ingredient; `null` for mismatched dimensions or non-positive quantities. */
export const ingredientCost = (i: RecipeIngredient): Q => {
  const pkg = UNITS[i.packageUnit]
  const used = UNITS[i.usedUnit]
  const price = exact(i.packagePrice)
  const pkgQty = exact(i.packageQuantity)
  const usedQty = exact(i.usedQuantity)
  if (pkg === undefined || used === undefined || pkg.dimension !== used.dimension) return null
  if (!nonNegative(price) || !positive(pkgQty) || !positive(usedQty)) return null
  return R.div(R.mul(R.mul(price, usedQty), R.int(BigInt(used.factor))), R.mul(pkgQty, R.int(BigInt(pkg.factor))))
}

/** Shared by recipe and studio: the fee on one piece sold at `price` (`null` price when online is unknown). */
const feeAt = (online: boolean, price: Q, piecesPerInvoice: Q) => {
  if (!online) return R.zero
  const fixed = divide(exact(ONLINE_FEE_FIXED), piecesPerInvoice)
  return both(both(price, exact(ONLINE_FEE_RATE), R.mul), fixed, R.add)
}

export const calculateRecipe = (input: RecipeInput): RecipeResult => {
  const yieldPieces = exact(input.yieldPieces)
  const packaging = exact(input.packaging)
  const otherExpenses = exact(input.otherExpenses)
  const minutes = exact(input.workMinutes)
  const margin = exact(input.marginPercent)
  const perInvoice = exact(input.piecesPerInvoice)
  const pay = exact(input.monthlyPay)
  const days = exact(input.workDaysPerMonth)
  const hours = exact(input.workHoursPerDay)

  const ingredientCosts = input.ingredients.map(ingredientCost)
  const ingredientsTotal = R.sum(ingredientCosts.map((c) => c ?? R.zero))
  const hourlyRate: Q =
    nonNegative(pay) && positiveInt(days) && days.n <= 31n && positive(hours) && R.cmp(hours, R.int(24n)) <= 0
      ? R.div(pay, R.mul(days, hours))
      : null
  const laborCost = nonNegative(minutes) ? both(hourlyRate, R.div(minutes, R.int(60n)), R.mul) : null
  const recipeTotal = both(both(both(ingredientsTotal, packaging, R.add), laborCost, R.add), otherExpenses, R.add)
  const costPerPiece = divide(recipeTotal, yieldPieces)

  const issues: RecipeIssue[] = []
  const check = (issue: RecipeIssue, ok: boolean) => {
    if (!ok) issues.push(issue)
  }
  check("yieldPieces", positiveInt(yieldPieces))
  check("ingredients", ingredientCosts.length > 0 && ingredientCosts.every((c) => c !== null))
  check("packaging", nonNegative(packaging))
  check("otherExpenses", nonNegative(otherExpenses))
  check("workMinutes", nonNegative(minutes))
  check("workPlan", hourlyRate !== null)
  check("piecesPerInvoice", !input.online || positiveInt(perInvoice))
  check("marginPercent", nonNegative(margin) && R.cmp(margin, R.int(BigInt(MAX_MARGIN_PERCENT))) <= 0)
  const inputsValid = issues.length === 0

  const rate = input.online ? exact(ONLINE_FEE_RATE)! : R.zero
  const suggestedPrice: Q =
    inputsValid && recipeTotal !== null && recipeTotal.n > 0n
      ? ceilTo(
          R.div(
            R.add(costPerPiece!, feeAt(input.online, R.zero, perInvoice)!),
            R.sub(R.sub(R.one, R.div(margin!, HUNDRED)), rate)
          ),
          HALF
        )
      : null
  const manual = exact(input.sellingPrice)
  const sellingPrice = input.priceMode === "suggested" && suggestedPrice !== null ? suggestedPrice : manual
  if (inputsValid && !nonNegative(sellingPrice)) issues.push("sellingPrice")

  const feePerPiece = feeAt(input.online, sellingPrice, perInvoice)
  const suggestedFeePerPiece = feeAt(input.online, suggestedPrice, perInvoice)
  const profitOf = (price: Q, fee: Q) => both(both(price, costPerPiece, R.sub), fee, R.sub)
  const profitPerPiece = profitOf(sellingPrice, feePerPiece)

  return {
    actualMarginPercent: both(divide(profitPerPiece, sellingPrice), HUNDRED, R.mul),
    costPerPiece,
    feePerPiece,
    hourlyRate,
    ingredientCostPercent: both(divide(divide(ingredientsTotal, yieldPieces), sellingPrice), HUNDRED, R.mul),
    ingredientCosts,
    ingredientsTotal,
    issues,
    laborCost,
    profitPerPiece,
    profitPerRecipe: both(profitPerPiece, yieldPieces, R.mul),
    recipeTotal,
    sellingPrice,
    suggestedFeePerPiece,
    suggestedPrice,
    suggestedProfitPerPiece: profitOf(suggestedPrice, suggestedFeePerPiece),
    valid: issues.length === 0
  }
}

export type ProfitOutcome = "loss" | "breakEven" | "profit"

/** Judges a per-piece profit in whole hundredths (halalas), half rounded up. */
export const profitOutcome = (profitPerPiece: Rational): ProfitOutcome => {
  const hundredths = R.round(R.mul(profitPerPiece, HUNDRED), "half-ceil")
  return hundredths < 0n ? "loss" : hundredths === 0n ? "breakEven" : "profit"
}

// ---------- Studio ----------

export interface StudioPolicy {
  readonly currency: string
  readonly vatRate: Decimal
  readonly feeRate: Decimal
  readonly feeFixed: Decimal
  readonly priceIncrement: Decimal
}

const POLICIES = new Map<string, Omit<StudioPolicy, "vatRate">>([
  ["SAR", { currency: "SAR", feeFixed: ONLINE_FEE_FIXED, feeRate: ONLINE_FEE_RATE, priceIncrement: 0.5 }]
])

/** The fee and rounding policy of a currency with the location's VAT rate; `null` for an unknown currency or a bad rate. */
export const studioPolicyFor = (currency: string, vatRate: number): StudioPolicy | null => {
  const base = POLICIES.get(currency)
  return base === undefined || !Number.isFinite(vatRate) || vatRate < 0 ? null : { ...base, vatRate }
}

export interface StudioInput {
  readonly cost: Decimal | null
  readonly markupPercent: Decimal
  readonly marketPreVat: Decimal | null
  readonly online: boolean
  readonly piecesPerInvoice: Decimal
  readonly chosenShelfPrice: Decimal | null
}

export type StudioIssue = "cost" | "markupPercent" | "marketPreVat" | "piecesPerInvoice" | "chosenShelfPrice"

export interface StudioChosen {
  readonly net: Rational
  readonly fee: Rational
  readonly proceeds: Rational
  readonly costPlusBuffer: Q
  readonly belowFloor: boolean
}

export interface StudioResult {
  readonly issues: ReadonlyArray<StudioIssue>
  readonly costPlus: Q
  readonly floorPreVat: Q
  readonly basis: "cost" | "market" | null
  readonly basePreVat: Q
  readonly vat: Q
  readonly suggestedShelf: Q
  readonly chosen: StudioChosen | null
}

export const calculateStudio = (input: StudioInput, policy: StudioPolicy): StudioResult => {
  const optional = (x: Decimal | null) => (x === null ? null : exact(x))
  const cost = optional(input.cost)
  const market = optional(input.marketPreVat)
  const chosenPrice = optional(input.chosenShelfPrice)
  const markup = exact(input.markupPercent)
  const perInvoice = exact(input.piecesPerInvoice)

  const issues: StudioIssue[] = []
  if (input.cost !== null && !nonNegative(cost)) issues.push("cost")
  if (!nonNegative(markup)) issues.push("markupPercent")
  if (input.marketPreVat !== null && !nonNegative(market)) issues.push("marketPreVat")
  if (input.online && !positiveInt(perInvoice)) issues.push("piecesPerInvoice")
  if (input.chosenShelfPrice !== null && !nonNegative(chosenPrice)) issues.push("chosenShelfPrice")
  if (issues.length > 0) {
    return { basePreVat: null, basis: null, chosen: null, costPlus: null, floorPreVat: null, issues, suggestedShelf: null, vat: null }
  }

  const feeRate = input.online ? exact(policy.feeRate)! : R.zero
  const fixed = input.online ? R.div(exact(policy.feeFixed)!, perInvoice!) : R.zero
  const vatRate = exact(policy.vatRate)!
  const costPlus = cost === null
    ? null
    : R.mul(R.mul(cost, R.add(R.one, exact(STUDIO_WASTE_RATE)!)), R.add(R.one, R.div(markup!, HUNDRED)))
  const floorPreVat = costPlus === null ? null : R.div(R.add(costPlus, fixed), R.sub(R.one, feeRate))

  const candidates = [floorPreVat, market].filter((q): q is Rational => q !== null)
  const basePreVat = candidates.length === 0 ? null : candidates.reduce(R.max)
  const basis = basePreVat === null ? null : floorPreVat !== null && R.cmp(basePreVat, floorPreVat) === 0 ? "cost" : "market"
  const vat = basePreVat === null ? null : R.mul(basePreVat, vatRate)
  const suggestedShelf =
    basePreVat === null || vat === null ? null : ceilTo(R.add(basePreVat, vat), exact(policy.priceIncrement)!)

  let chosen: StudioChosen | null = null
  if (chosenPrice !== null) {
    const net = R.div(chosenPrice, R.add(R.one, vatRate))
    const fee = R.add(R.mul(net, feeRate), fixed)
    const proceeds = R.sub(net, fee)
    chosen = {
      belowFloor: floorPreVat !== null && R.cmp(net, floorPreVat) < 0,
      costPlusBuffer: costPlus === null ? null : R.sub(proceeds, costPlus),
      fee,
      net,
      proceeds
    }
  }
  return { basePreVat, basis, chosen, costPlus, floorPreVat, issues, suggestedShelf, vat }
}
