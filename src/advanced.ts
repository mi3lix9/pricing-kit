/**
 * The building blocks under `Order.price`: the pure, synchronous `Engine.compute`
 * (for React Native renders, workers and servers that do not want an Effect
 * runtime), exact `Rational` math with named rounding, and the largest-remainder
 * `Allocate`.
 *
 * `resolveCatalog` is the catalog step `Order.price` runs before the engine. A
 * synchronous caller that has its menu in memory runs it first, so lines that name a
 * catalog item (and their modifiers) become plain priced lines:
 *
 * ```ts
 * const resolved = resolveCatalog({ ...input, currency }, menu, options)   // Result<{ input, catalog }, InvalidInput>
 * if (Result.isFailure(resolved)) throw resolved.failure
 * const priced = Engine.compute(resolved.success.input, {
 *   options, taxes: { _tag: "provided", taxes }, catalog: resolved.success.catalog
 * })
 * ```
 *
 * `menu` is a `ReadonlyArray<Catalog.Item>` (`undefined` = no catalog), `currency` a `Currency` value, and
 * `options` the `Pricing.Options`. Pass `catalog` to `compute` so the result freezes the item facts and
 * versions, exactly as `Order.price` does.
 */
export * as Engine from "./Engine.js"
export { resolveCatalog } from "./internal/CatalogResolve.js"
export type { CatalogFacts } from "./internal/CatalogResolve.js"
export * as Rational from "./internal/Rational.js"
export * as Allocate from "./internal/Allocate.js"
