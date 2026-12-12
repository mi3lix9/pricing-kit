/**
 * Test doubles: `PricingTest.layer({ now, options, taxes })` is a ready test
 * policy (KSA-like, VAT 15%, optional frozen clock). More options (`fx`, `catalog`) join
 * it as those services land.
 */
export * as PricingTest from "./Testing/index.js"
