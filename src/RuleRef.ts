/** A rule is a discount or a charge; `apply` and `block` take a rule value or its id. */
import { Schema } from "effect"
import { Charge } from "./Charge.js"
import { Discount } from "./Discount.js"

/** Discounts and charges say which they are with `kind`, which the constructors set. */
export const Rule = Schema.Union([Discount, Charge])
export type Rule = typeof Rule.Type

/** What `apply` and `block` take: a rule value, or its id (the JSON form). */
export const Ref = Schema.Union([Schema.String, Rule])
export type Ref = typeof Ref.Type

export const refId = (r: Ref): string => (typeof r === "string" ? r : r.id)
