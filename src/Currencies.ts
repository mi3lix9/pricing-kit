/**
 * The currencies JSON decoding knows. Defaults to the ISO 4217 table; register
 * custom ones (loyalty points, test currencies) with `Currencies.layer([pts])`.
 */
import { Context, Layer } from "effect"
import type { Currency } from "./Currency.js"
import { ISO } from "./internal/iso4217.js"

export const Service = Context.Reference<ReadonlyArray<Currency>>("@pricing-kit/Currencies", { defaultValue: () => ISO })

export const layer = (extra: ReadonlyArray<Currency>): Layer.Layer<never> => Layer.succeed(Service, [...extra, ...ISO])
