/**
 * The building blocks under `Order.price`: the pure, synchronous `Engine.compute`
 * (for React Native renders, workers and servers that do not want an Effect
 * runtime), exact `Rational` math with named rounding, and the largest-remainder
 * `Allocate`.
 */
export * as Engine from "./Engine.js"
export * as Rational from "./internal/Rational.js"
export * as Allocate from "./internal/Allocate.js"
