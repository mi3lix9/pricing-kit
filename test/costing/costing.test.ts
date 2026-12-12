import { describe, expect, it } from "vitest"
import { Costing, Currency } from "../../src/index.js"

const n = (q: Costing.Rational | null) => (q === null ? null : Costing.toNumber(q))

const cookies = (overrides: Partial<Costing.RecipeInput> = {}): Costing.RecipeInput => ({
  yieldPieces: 12,
  ingredients: [
    { packagePrice: 6, packageQuantity: 1, packageUnit: "kg", usedQuantity: 250, usedUnit: "g" },
    { packagePrice: 12, packageQuantity: 200, packageUnit: "g", usedQuantity: 100, usedUnit: "g" },
    { packagePrice: 18, packageQuantity: 500, packageUnit: "g", usedQuantity: 150, usedUnit: "g" }
  ],
  packaging: 6,
  otherExpenses: 2,
  workMinutes: 30,
  monthlyPay: 2400,
  workDaysPerMonth: 20,
  workHoursPerDay: 5,
  online: false,
  piecesPerInvoice: 1,
  marginPercent: 40,
  priceMode: "manual",
  sellingPrice: 8,
  ...overrides
})

describe("Costing.calculateRecipe", () => {
  it("costs the cookie tray per piece and suggests a half-riyal price", () => {
    const r = Costing.calculateRecipe(cookies())
    expect(r.valid).toBe(true)
    expect(r.ingredientCosts.map(n)).toEqual([1.5, 6, 5.4])
    expect(n(r.ingredientsTotal)).toBeCloseTo(12.9, 10)
    expect(n(r.hourlyRate)).toBe(24)
    expect(n(r.laborCost)).toBe(12)
    expect(n(r.recipeTotal)).toBeCloseTo(32.9, 10)
    expect(n(r.costPerPiece)).toBeCloseTo(2.741_666_67, 6)
    expect(n(r.suggestedPrice)).toBe(5)
    expect(n(r.profitPerPiece)).toBeCloseTo(5.258_333_33, 6)
    expect(n(r.profitPerRecipe)).toBeCloseTo(63.1, 6)
  })

  it("is exact where floats drift", () => {
    const r = Costing.calculateRecipe(cookies())
    expect(r.ingredientsTotal).toEqual({ n: 129n, d: 10n })
    expect(r.recipeTotal).toEqual({ n: 329n, d: 10n })
  })

  it("folds the online fee into cost and suggestion", () => {
    const r = Costing.calculateRecipe(cookies({ online: true, piecesPerInvoice: 1 }))
    expect(n(r.feePerPiece)).toBeCloseTo(0.45, 10)
    expect(n(r.profitPerPiece)).toBeCloseTo(4.808_333_33, 6)
    expect(n(r.suggestedPrice)).toBe(5.5)
  })

  it("spreads the fixed online fee across the pieces on one invoice", () => {
    const r = Costing.calculateRecipe(cookies({ online: true, piecesPerInvoice: 5 }))
    expect(n(r.feePerPiece)).toBeCloseTo(0.25, 10)
  })

  it("sells at the suggested price while following the suggestion", () => {
    const r = Costing.calculateRecipe(cookies({ priceMode: "suggested", sellingPrice: 8 }))
    expect(n(r.sellingPrice)).toBe(5)
    expect(n(r.profitPerPiece)).toBeCloseTo(2.258_333_33, 6)
  })

  it("keeps a suggested price that lands exactly on a half riyal", () => {
    const r = Costing.calculateRecipe(cookies({
      ingredients: [{ packagePrice: 36, packageQuantity: 1, packageUnit: "piece", usedQuantity: 1, usedUnit: "piece" }],
      monthlyPay: 0,
      otherExpenses: 0,
      packaging: 0
    }))
    expect(n(r.costPerPiece)).toBe(3)
    expect(n(r.suggestedPrice)).toBe(5)
  })

  it("treats a free ingredient as zero cost but rejects mismatched units", () => {
    const r = Costing.calculateRecipe(cookies({
      ingredients: [
        { packagePrice: 0, packageQuantity: 1, packageUnit: "kg", usedQuantity: 10, usedUnit: "g" },
        { packagePrice: 5, packageQuantity: 1, packageUnit: "l", usedQuantity: 10, usedUnit: "g" }
      ]
    }))
    expect(r.ingredientCosts.map(n)).toEqual([0, null])
    expect(r.valid).toBe(false)
    expect(r.suggestedPrice).toBeNull()
  })

  it("names every field that blocks the calculation", () => {
    const r = Costing.calculateRecipe(cookies({
      marginPercent: 96,
      online: true,
      piecesPerInvoice: 0,
      workDaysPerMonth: 32,
      yieldPieces: Number.NaN
    }))
    expect(r.valid).toBe(false)
    expect(r.issues).toEqual(["yieldPieces", "workPlan", "piecesPerInvoice", "marginPercent"])
  })

  it("asks for at least one ingredient", () => {
    expect(Costing.calculateRecipe(cookies({ ingredients: [] })).issues).toEqual(["ingredients"])
  })

  it("reports how much of the chosen price is kept and how much is ingredients", () => {
    const r = Costing.calculateRecipe(cookies())
    expect(n(r.actualMarginPercent)).toBeCloseTo(65.729_166_7, 5)
    expect(n(r.ingredientCostPercent)).toBeCloseTo(13.437_5, 10)
  })

  it("flags a manual price that is not a number", () => {
    const r = Costing.calculateRecipe(cookies({ sellingPrice: Number.NaN }))
    expect(r.issues).toEqual(["sellingPrice"])
    expect(n(r.suggestedPrice)).toBe(5)
  })

  it("accepts decimal strings as typed", () => {
    const r = Costing.calculateRecipe(cookies({ sellingPrice: "8", yieldPieces: "12" }))
    expect(n(r.profitPerRecipe)).toBeCloseTo(63.1, 6)
  })
})

describe("Costing.profitOutcome", () => {
  it("judges the profit in whole halalas", () => {
    const at = (n_: bigint, d: bigint) => ({ n: n_, d })
    expect(Costing.profitOutcome(at(-1n, 100n))).toBe("loss")
    expect(Costing.profitOutcome(at(-4n, 1000n))).toBe("breakEven")
    expect(Costing.profitOutcome(at(4n, 1000n))).toBe("breakEven")
    expect(Costing.profitOutcome(at(5n, 1000n))).toBe("profit")
  })
})

describe("Costing.toMinor", () => {
  it("rounds with the named mode", () => {
    const third = { n: 1n, d: 3n }
    expect(Costing.toMinor({ n: 1n, d: 8n }, Currency.SAR, "half-from-zero")).toBe(13n)
    expect(Costing.toMinor(third, Currency.SAR, "ceil")).toBe(34n)
    expect(Costing.toMinor(third, Currency.SAR, "floor")).toBe(33n)
  })
})

const SAR = Costing.studioPolicyFor("SAR", 0.15)!

const pie = (overrides: Partial<Costing.StudioInput> = {}): Costing.StudioInput => ({
  cost: 12,
  markupPercent: 40,
  marketPreVat: 19,
  online: true,
  piecesPerInvoice: 1,
  chosenShelfPrice: null,
  ...overrides
})

describe("Costing.calculateStudio", () => {
  it("builds the pie's shelf price from cost, waste, markup, fee, market and VAT", () => {
    const r = Costing.calculateStudio(pie(), SAR)
    expect(r.issues).toEqual([])
    expect(n(r.costPlus)).toBeCloseTo(17.64, 10)
    expect(n(r.floorPreVat)).toBeCloseTo(18.348_717_95, 6)
    expect(r.basis).toBe("market")
    expect(n(r.basePreVat)).toBe(19)
    expect(n(r.vat)).toBeCloseTo(2.85, 10)
    expect(n(r.suggestedShelf)).toBe(22)
  })

  it("suggests the cost floor when no market price is known", () => {
    const r = Costing.calculateStudio(pie({ marketPreVat: null }), SAR)
    expect(r.basis).toBe("cost")
    expect(n(r.suggestedShelf)).toBe(21.5)
  })

  it("drops the fee when the item is not sold online", () => {
    const r = Costing.calculateStudio(pie({ marketPreVat: null, online: false }), SAR)
    expect(n(r.floorPreVat)).toBeCloseTo(17.64, 10)
    expect(n(r.suggestedShelf)).toBe(20.5)
  })

  it("applies markup to cost rather than treating it as margin", () => {
    const r = Costing.calculateStudio(pie({ cost: 10, markupPercent: 50, marketPreVat: null, online: false }), SAR)
    expect(n(r.costPlus)).toBeCloseTo(15.75, 10)
  })

  it("spreads the fixed invoice fee across pieces on one invoice", () => {
    const single = Costing.calculateStudio(pie({ marketPreVat: null }), SAR)
    const pair = Costing.calculateStudio(pie({ marketPreVat: null, piecesPerInvoice: 2 }), SAR)
    expect(n(pair.floorPreVat)).toBeCloseTo(18.220_512_82, 6)
    expect(n(pair.floorPreVat)!).toBeLessThan(n(single.floorPreVat)!)
  })

  it("keeps a shelf price that already sits on the rounding increment", () => {
    const at = (marketPreVat: string) => Costing.calculateStudio(pie({ cost: null, marketPreVat, online: false }), SAR)
    expect(n(at("18.695652173913043478").suggestedShelf)).toBe(21.5)
    // exact math has no epsilon: a hair above the boundary goes up (the old float code absorbed 21.5 / 1.15 as 21.5)
    expect(n(at("18.695652173913047").suggestedShelf)).toBe(22)
  })

  it("reports what the merchant keeps at the chosen price", () => {
    const r = Costing.calculateStudio(pie({ cost: 5, marketPreVat: null, chosenShelfPrice: 16 }), SAR)
    expect(n(r.chosen!.net)).toBeCloseTo(13.913_043_48, 6)
    expect(n(r.chosen!.fee)).toBeCloseTo(0.597_826_09, 6)
    expect(n(r.chosen!.proceeds)).toBeCloseTo(13.315_217_39, 6)
    expect(n(r.chosen!.costPlusBuffer)).toBeCloseTo(5.965_217_39, 6)
    expect(r.chosen!.belowFloor).toBe(false)
  })

  it("flags a chosen price below the cost floor without replacing it", () => {
    const r = Costing.calculateStudio(pie({ marketPreVat: null, chosenShelfPrice: 18 }), SAR)
    expect(r.chosen!.belowFloor).toBe(true)
    expect(n(r.chosen!.costPlusBuffer)!).toBeLessThan(0)
    expect(n(r.suggestedShelf)).toBe(21.5)
  })

  it("still reports the chosen price when no cost is entered", () => {
    const r = Costing.calculateStudio(pie({ cost: null, marketPreVat: null, chosenShelfPrice: 16 }), SAR)
    expect(r.suggestedShelf).toBeNull()
    expect(n(r.chosen!.net)).toBeCloseTo(13.913_043_48, 6)
    expect(r.chosen!.costPlusBuffer).toBeNull()
  })

  it("rejects invalid inputs instead of dividing by zero", () => {
    const r = Costing.calculateStudio(pie({ cost: -1, markupPercent: Number.NaN, piecesPerInvoice: 0 }), SAR)
    expect(r.issues).toEqual(["cost", "markupPercent", "piecesPerInvoice"])
    expect(r.suggestedShelf).toBeNull()
  })
})

describe("Costing.studioPolicyFor", () => {
  it("knows the Saudi fee and half-riyal rounding", () => {
    expect(Costing.studioPolicyFor("SAR", 0.15)).toEqual({
      currency: "SAR", feeFixed: 0.25, feeRate: 0.025, priceIncrement: 0.5, vatRate: 0.15
    })
  })

  it("has no policy for a currency whose fees are not configured", () => {
    expect(Costing.studioPolicyFor("USD", 0.15)).toBeNull()
  })

  it("uses the location's VAT rate rather than assuming 15%", () => {
    const r = Costing.calculateStudio(pie({ marketPreVat: null, online: false }), Costing.studioPolicyFor("SAR", 0.05)!)
    expect(n(r.suggestedShelf)).toBe(19)
  })
})
