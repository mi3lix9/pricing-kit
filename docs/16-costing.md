# 🍰 Costing

`Costing` prices a recipe from its ingredients and a studio item from its cost, in exact rationals. It is separate from `Order.price`: it answers "what should this cost and sell for", not "what is on this bill".

```ts
import { Costing, Currency } from "pricing-kit"

const r = Costing.calculateRecipe({
  yieldPieces: 12,
  ingredients: [{ packagePrice: 6, packageQuantity: 1, packageUnit: "kg", usedQuantity: 250, usedUnit: "g" }],
  packaging: 6, otherExpenses: 2, workMinutes: 30,
  monthlyPay: 2400, workDaysPerMonth: 20, workHoursPerDay: 5,
  online: false, piecesPerInvoice: 1, marginPercent: 40, priceMode: "suggested", sellingPrice: 0
})
Costing.toNumber(r.suggestedPrice!)                      // 3, for display
Costing.toMinor(r.suggestedPrice!, Currency.SAR, "ceil") // 300n, for money
```

## Inputs and outputs

- Inputs are decimal `number`s or decimal strings (`12.5`, `"12.5"`). They are read through their decimal text, never float arithmetic. `NaN`, `Infinity` and malformed text are invalid inputs.
- Outputs are `Rational` (`{ n, d }`, major units) or `null` where the value is unknown (an invalid input upstream). Invalid inputs are listed in `issues`; nothing throws.
- `toNumber(q)` is for display. `toMinor(q, currency, mode)` is the only bridge to `bigint` minor units and takes a named `RoundingMode`.
- The one rounding inside is the shelf or suggested price: `ceil` to the next half riyal (`priceIncrement` for studio). There is no float tolerance: a value a hair above a boundary goes up.

## Recipe

`calculateRecipe(input)` costs ingredients (units `g kg ml l piece`, mismatched dimensions are `null`), packaging, labour (`monthlyPay / (days × hours)` × minutes) and other expenses, divides by `yieldPieces`, adds the online fee (`ONLINE_FEE_RATE` 2.5% + `ONLINE_FEE_FIXED` 0.25 spread over `piecesPerInvoice`) and suggests a price for `marginPercent` (at most `MAX_MARGIN_PERCENT` 95). `priceMode: "suggested"` sells at the suggestion, `"manual"` at `sellingPrice`.

`profitOutcome(profitPerPiece)` is `"loss" | "breakEven" | "profit"`, judged in whole hundredths.

## Studio

`studioPolicyFor("SAR", 0.15)` gives the fee, fixed fee and price increment of a currency with the location's VAT rate (`null` for an unconfigured currency). `calculateStudio(input, policy)` builds cost-plus (`cost × (1 + STUDIO_WASTE_RATE 5%) × (1 + markup)`), the fee floor, the higher of floor and `marketPreVat`, VAT, the suggested shelf price, and for `chosenShelfPrice` the net, fee, proceeds, buffer over cost-plus and `belowFloor`.

Next: [Runtimes](14-runtimes.md)
