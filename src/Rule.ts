/**
 * The fields that turn a `Discount` or `Charge` into a rule: what it applies to
 * (`on`, `exclude`), when (`trigger`, `valid`, `hours`, `conditions`) and how it
 * combines (`priority`, `combinesWith`, `stopAfter`, `stack`).
 *
 * | Field | Meaning |
 * |---|---|
 * | `trigger` | `"automatic"` (default) applies when it matches; `"manual"` only via `apply`; `{ code }` when the order's `codes` has it (case-insensitive) |
 * | `valid` | half-open `[from, until)`, checked at `priced.pricedAt` |
 * | `hours` | weekly windows in `Pricing.Options.timeZone`; `until <= from` runs past midnight, and its `days` name the day it starts. Absent or empty = always |
 * | `conditions` | `minSubtotal` (net, after item discounts, before order discounts and charges), `customerGroups`, `channels` |
 * | `priority` | higher first (default 0), ties by id |
 * | `combinesWith` | classes it may share a line with: `"line"` (a discount on its lines), `"order"` (an order discount). Absent = all; `[]` = alone. `"delivery"` is reserved |
 * | `stopAfter` | once applied to a line, lower-priority rules skip that line |
 * | `stack` | `"sequential"` (default: each takes its share of what is left) or `"additive"` (percentages of the amount before the run of additive discounts) |
 */
import { Schema } from "effect"
import { Match } from "./Match.js"

export const Trigger = Schema.Union([
  Schema.Literals(["automatic", "manual"]),
  Schema.Struct({ code: Schema.String })
])
export type Trigger = typeof Trigger.Type

export const Day = Schema.Literals(["SU", "MO", "TU", "WE", "TH", "FR", "SA"])
export const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const

const Clock = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))
export const Hours = Schema.Struct({ days: Schema.Array(Day), from: Clock, until: Clock })
export type Hours = typeof Hours.Type

export const Valid = Schema.Struct({
  from: Schema.optionalKey(Schema.DateTimeUtcFromString),
  until: Schema.optionalKey(Schema.DateTimeUtcFromString)
})

export const Conditions = Schema.Struct({
  minSubtotal: Schema.optionalKey(Schema.BigIntFromString),
  customerGroups: Schema.optionalKey(Schema.Array(Schema.String)),
  channels: Schema.optionalKey(Schema.Array(Schema.String))
})

export const Class = Schema.Literals(["line", "order", "delivery"])

/** Spread into `Discount` and `Charge`. */
export const fields = {
  on: Schema.optionalKey(Match),
  exclude: Schema.optionalKey(Match),
  trigger: Schema.optionalKey(Trigger),
  valid: Schema.optionalKey(Valid),
  hours: Schema.optionalKey(Schema.Array(Hours)),
  conditions: Schema.optionalKey(Conditions),
  priority: Schema.optionalKey(Schema.Int),
  combinesWith: Schema.optionalKey(Schema.Array(Class)),
  stopAfter: Schema.optionalKey(Schema.Boolean),
  stack: Schema.optionalKey(Schema.Literals(["sequential", "additive"]))
}

/** The same fields as constructor options. */
export type Extras = {
  readonly on?: Match
  readonly exclude?: Match
  readonly trigger?: Trigger
  readonly valid?: { readonly from?: typeof Schema.DateTimeUtcFromString.Type; readonly until?: typeof Schema.DateTimeUtcFromString.Type }
  readonly hours?: ReadonlyArray<Hours>
  readonly conditions?: typeof Conditions.Type
  readonly priority?: number
  readonly combinesWith?: ReadonlyArray<typeof Class.Type>
  readonly stopAfter?: boolean
  readonly stack?: "sequential" | "additive"
}
