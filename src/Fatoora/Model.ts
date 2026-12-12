/**
 * The shapes `pricing-kit/fatoora` produces and the errors it raises.
 *
 * fatoora-kit (ZATCA e-invoicing) is not a dependency: these are structural copies of what its
 * `Invoice.simplified` / `Invoice.standard` accept, so an object built here is passed to it as is.
 * Amounts are decimal strings, categories and rates follow ZATCA (`rate` is a percent: "15").
 */
import { Schema } from "effect"
import { Path } from "../Errors.js"

/** VATEX exemption reason codes. */
export type ExemptionCode =
  | "VATEX-SA-29" | "VATEX-SA-29-7" | "VATEX-SA-30"
  | "VATEX-SA-32" | "VATEX-SA-33" | "VATEX-SA-34-1" | "VATEX-SA-34-2" | "VATEX-SA-34-3" | "VATEX-SA-34-4"
  | "VATEX-SA-34-5" | "VATEX-SA-35" | "VATEX-SA-36" | "VATEX-SA-EDU" | "VATEX-SA-HEA" | "VATEX-SA-MLTRY"
  | "VATEX-SA-OOS"

export interface Vat {
  readonly category: "S" | "Z" | "E" | "O"
  /** Percent as a decimal string: "15" for 1500 bps. */
  readonly rate: string
  readonly exemptionCode?: ExemptionCode
  readonly exemptionReason?: string
}

/** A document allowance or charge, or a line's. */
export interface Adjustment {
  readonly amount: string
  readonly reason?: string
  /** UNCL 5189 (allowance) / UNCL 7161 (charge). */
  readonly reasonCode?: string
  readonly vat?: Vat
}

export interface Line {
  readonly id: string
  readonly name: string
  readonly quantity: string
  /** Net price per unit, VAT exclusive. */
  readonly unitPrice: string
  /** UN/ECE Recommendation 20. */
  readonly unitCode: string
  readonly vat: Vat
  readonly discount?: Adjustment
  readonly charge?: Adjustment
}

export interface InvoiceRef {
  readonly number: string
  readonly uuid?: string
  readonly issueDate?: string
  readonly issueTime?: string
}

export interface Buyer {
  readonly name?: string
  readonly vatNumber?: string
  readonly otherId?: {
    readonly scheme: "TIN" | "CRN" | "MOM" | "MLS" | "700" | "SAG" | "NAT" | "GCC" | "IQA" | "PAS" | "OTH"
    readonly value: string
  }
  readonly address?: {
    readonly street?: string
    readonly building?: string
    readonly district?: string
    readonly city?: string
    readonly postalCode?: string
    readonly additionalNumber?: string
    readonly province?: string
    readonly country?: string
  }
}

/** What fatoora-kit's `Invoice.simplified` / `Invoice.standard` take. Pass it on unchanged. */
export interface Input {
  readonly number: string
  readonly uuid?: string
  readonly issueDate?: string
  readonly issueTime?: string
  readonly type?: "invoice" | "credit-note"
  readonly original?: InvoiceRef
  readonly reason?: string
  readonly flags?: {
    readonly thirdParty?: boolean
    readonly nominal?: boolean
    readonly export?: boolean
    readonly summary?: boolean
    readonly selfBilled?: boolean
  }
  /** Absent for SAR. */
  readonly currency?: { readonly code: string; readonly rate: string }
  readonly buyer?: Buyer
  readonly supplyDate?: string
  readonly supplyPeriod?: { readonly start: string; readonly end: string }
  readonly lines: readonly [Line, ...Array<Line>]
  readonly allowances?: ReadonlyArray<Adjustment>
  readonly charges?: ReadonlyArray<Adjustment>
  /** Already paid (BT-113): the order's `prepaid`. */
  readonly paid?: string
  /** Payable rounding (BT-114): the order's `payableRounding`. */
  readonly rounding?: string
  readonly payment?: { readonly means: "cash" | "credit" | "bank-transfer" | "card" | "other"; readonly terms?: string; readonly account?: string }
  readonly notes?: ReadonlyArray<string>
  readonly orderReference?: string
  readonly contractReference?: string
}

/** The totals fatoora-kit computes from an `Input` (BT-106 to BT-115), as decimal strings. */
export interface Totals {
  readonly lineExtension: string
  readonly allowances: string
  readonly charges: string
  readonly taxExclusive: string
  readonly vat: string
  readonly taxInclusive: string
  readonly prepaid: string
  readonly rounding: string
  readonly payable: string
}

/**
 * The totals fatoora-kit would compute from the invoice differ from the priced order's. Nothing is
 * bent: `mismatches` lists each field with the order's amount (`expected`) and the invoice's (`computed`).
 */
export class TotalsMismatch extends Schema.TaggedError<TotalsMismatch>()("TotalsMismatch", {
  mismatches: Schema.Array(Schema.Struct({ field: Schema.String, expected: Schema.String, computed: Schema.String }))
}) {
  override get message() {
    const first = this.mismatches[0]
    return first === undefined ? "Totals mismatch" : `Invoice ${first.field} would be ${first.computed}, the order has ${first.expected}${this.mismatches.length > 1 ? ` (+${this.mismatches.length - 1} more)` : ""}`
  }
  get fix() {
    return "Do not issue this invoice: report the order and both totals"
  }
}

/** A Z, E or O tax class has no valid VATEX exemption code for its category. */
export class ExemptionCodeInvalid extends Schema.TaggedError<ExemptionCodeInvalid>()("ExemptionCodeInvalid", {
  path: Path,
  category: Schema.Literals(["Z", "E", "O"]),
  code: Schema.optionalKey(Schema.String)
}) {
  override get message() {
    return this.code === undefined
      ? `Tax category ${this.category} needs a VATEX exemption code`
      : `${JSON.stringify(this.code)} is not a ${this.category} exemption code`
  }
  get fix() {
    return `Set code on the tax class: Tax.${this.category === "Z" ? "zero" : this.category === "E" ? "exempt" : "outOfScope"}("VATEX-SA-...")`
  }
}

/** The order cannot be written as a ZATCA invoice: a currency with other than 2 decimals, a foreign currency without `rate`, a refund of another order. */
export class NotExpressible extends Schema.TaggedError<NotExpressible>()("NotExpressible", {
  reason: Schema.String
}) {
  override get message() {
    return this.reason
  }
  get fix() {
    return "Fix the cause named in the message, or issue this document another way"
  }
}

export const FatooraError = Schema.Union([TotalsMismatch, ExemptionCodeInvalid, NotExpressible])
export type FatooraError = typeof FatooraError.Type
