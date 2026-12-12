/**
 * Every error pricing-kit raises. Each carries what a person or an agent needs
 * to fix the cause without reading the design notes: a stable issue `code`, the
 * `path` into the input, a `message` and a one-line `fix`.
 */
import { Schema } from "effect"

export const Path = Schema.Array(Schema.Union([Schema.String, Schema.Number]))
export type Path = typeof Path.Type

/** One problem in an input. `InvalidInput` always reports every issue at once. */
export const Issue = Schema.Struct({
  /** Stable code such as `count.notInteger` or `adjustment.basisMissing`. */
  code: Schema.String,
  path: Path,
  message: Schema.String,
  fix: Schema.String
})
export type Issue = typeof Issue.Type

export const issue = (code: string, path: Path, message: string, fix: string): Issue => ({ code, path, message, fix })

/** The input is invalid in one or more ways. */
export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  issues: Schema.Array(Issue)
}) {
  override get message() {
    const first = this.issues[0]
    const more = this.issues.length > 1 ? ` (+${this.issues.length - 1} more)` : ""
    return first ? `${first.code} at ${first.path.join(".") || "input"}: ${first.message}${more}` : "Invalid input"
  }
  get fix() {
    return this.issues[0]?.fix ?? "Check the input against Order.Input"
  }
}

/** No tax set was provided: pricing without one would silently change money. */
export class TaxesNotConfigured extends Schema.TaggedError<TaxesNotConfigured>()("TaxesNotConfigured", {}) {
  override get message() {
    return "No taxes configured"
  }
  get fix() {
    return "Provide Preset.Ksa, Taxes.layer([...]) or Taxes.none"
  }
}

/** A price and a quantity are measured in different dimensions (kg vs pieces). */
export class UnitMismatch extends Schema.TaggedError<UnitMismatch>()("UnitMismatch", {
  path: Path,
  quantityUnit: Schema.String,
  priceUnit: Schema.String
}) {
  override get message() {
    return `Quantity unit ${this.quantityUnit} cannot be priced per ${this.priceUnit}`
  }
  get fix() {
    return `Use a price base (per) in the same dimension as the line unit, e.g. per: { quantity: 1, unit: Unit.kg } for a quantity in kg`
  }
}

/** The catalog lookup failed (`failed`) or returned rows that do not decode (`invalid`). Never a zero price. */
export class CatalogUnavailable extends Schema.TaggedError<CatalogUnavailable>()("CatalogUnavailable", {
  reason: Schema.Literals(["failed", "invalid"]),
  /** The id of the row that did not decode. */
  id: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect())
}) {
  override get message() {
    return this.reason === "invalid"
      ? `Catalog row ${this.id === undefined ? "" : JSON.stringify(this.id) + " "}does not decode as Catalog.Item`
      : "The catalog lookup failed"
  }
  get fix() {
    return this.reason === "invalid"
      ? "Map your rows to Catalog.Item: money is bigint minor units, ids and names are strings"
      : "Check the catalog source (database, network) and retry; the order was not priced"
  }
}

/**
 * A loader you provided (`Rules.make`, `Taxes.make`, `FxRates`, a catalog source) could not answer. Fail with
 * it from your loader instead of dying: the order was not priced, and a caller can retry. A catalog source
 * can also fail `CatalogUnavailable`.
 */
export class SourceUnavailable extends Schema.TaggedError<SourceUnavailable>()("SourceUnavailable", {
  source: Schema.Literals(["rules", "taxes", "catalog", "fx"]),
  cause: Schema.optionalKey(Schema.Defect())
}) {
  override get message() {
    return `The ${this.source} source is unavailable`
  }
  get fix() {
    return `Check the ${this.source} source (database, network) and retry; the order was not priced`
  }
}

/** Two rules that cannot combine have the same priority and apply to the same line. */
export class RuleConflict extends Schema.TaggedError<RuleConflict>()("RuleConflict", {
  rules: Schema.Array(Schema.String),
  lineId: Schema.optionalKey(Schema.String)
}) {
  override get message() {
    return `Rules ${this.rules.map((r) => JSON.stringify(r)).join(" and ")} conflict${this.lineId === undefined ? "" : ` on line ${JSON.stringify(this.lineId)}`}: same priority, and they do not combine`
  }
  get fix() {
    return "Give one of them a higher priority, or list the other's class in its combinesWith"
  }
}

/** A price or a report currency needs an exchange rate the `FxRates` service does not have. */
export class FxRateMissing extends Schema.TaggedError<FxRateMissing>()("FxRateMissing", {
  from: Schema.String,
  to: Schema.String,
  path: Path
}) {
  override get message() {
    return `No ${this.from}→${this.to} rate`
  }
  get fix() {
    return `Provide Fx.fixed({ base: Currency.${this.to}, rates: { ${this.from}: { from, to } } }) or Fx.layer(source)`
  }
}

/** A refund asks for more than is left of the original: quantity (steps) or amount (minor units). */
export class RefundExceeded extends Schema.TaggedError<RefundExceeded>()("RefundExceeded", {
  what: Schema.Literals(["quantity", "amount"]),
  path: Path,
  requested: Schema.BigIntFromString,
  available: Schema.BigIntFromString
}) {
  override get message() {
    return `Cannot refund ${this.requested} ${this.what === "amount" ? "minor units" : "unit steps"}: ${this.available} left`
  }
  get fix() {
    return `Request at most ${this.available}`
  }
}

export const PricingError = Schema.Union([InvalidInput, TaxesNotConfigured, UnitMismatch, CatalogUnavailable, SourceUnavailable, RuleConflict, FxRateMissing, RefundExceeded])
export type PricingError = typeof PricingError.Type
export const isPricingError = Schema.is(PricingError)
