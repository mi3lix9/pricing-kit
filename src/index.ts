/**
 * pricing-kit: exact order pricing on Effect. Integer money, no floating point.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Currency, Discount, Order, Preset, Unit } from "pricing-kit"
 *
 * const lunch = Discount.percent({ id: "lunch", bps: 1000 })
 *
 * const program = Effect.gen(function* () {
 *   const priced = yield* Order.price({
 *     currency: Currency.SAR,
 *     lines: [
 *       { id: "l1", name: "Burger", quantity: 2, unitPrice: 2800n, discounts: [lunch] },
 *       { id: "l2", name: "Rice", quantity: 1250, unit: Unit.kg, unitPrice: 1200n }
 *     ]
 *   })
 *   return priced.totals.payable          // bigint minor units
 * })
 *
 * program.pipe(Effect.provide(Preset.Ksa))
 * ```
 *
 * Money is `bigint` minor units, rates are basis points, quantities are unit
 * steps. Inside, every intermediate is an exact rational and every rounding has a
 * name. The pure engine (`Engine.compute`) and the allocation helpers are in
 * `pricing-kit/advanced`.
 */
export * as Catalog from "./Catalog.js"
export * as Charge from "./Charge.js"
export * as Costing from "./Costing.js"
export * as Currencies from "./Currencies.js"
export * as Currency from "./Currency.js"
export * as Discount from "./Discount.js"
export * as Levy from "./Levy.js"
export * as Match from "./Match.js"
export * as Fx from "./Fx.js"
export * as FxRates from "./FxRates.js"
export * as Money from "./Money.js"
export * as Order from "./Order/index.js"
export * as Preset from "./Preset.js"
export * as Pricing from "./Pricing.js"
export * as Quantity from "./Quantity.js"
export * as Rules from "./Rules.js"
export * as Tax from "./Tax.js"
export * as Taxes from "./Taxes.js"
export * as Unit from "./Unit.js"
export { CatalogUnavailable, FxRateMissing, InvalidInput, isPricingError, Issue, PricingError, RefundExceeded, RuleConflict, SourceUnavailable, TaxesNotConfigured, UnitMismatch } from "./Errors.js"

export const version = "0.0.0"
