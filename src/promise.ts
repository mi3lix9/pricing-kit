/**
 * The Promise API for code that does not use Effect:
 *
 * ```ts
 * import { Currency, Preset } from "pricing-kit"
 * import { PricingClient } from "pricing-kit/promise"
 *
 * await using pricing = PricingClient.make({ layer: Preset.Ksa })
 * const priced = await pricing.price({ currency: Currency.SAR, lines: [...] }, { signal })
 * ```
 *
 * Same behavior and errors as the Effect API: failures reject with the tagged
 * error classes (`_tag`, `fix`). One lazy `ManagedRuntime` per client.
 */
export { PricingClient } from "./Promise/index.js"
export type { CallOptions, Options, Services, Twin } from "./Promise/index.js"
