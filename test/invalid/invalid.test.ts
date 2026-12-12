/**
 * Invalid-input fixtures I-01..I-36 from checkout-golden.md. Each case either maps to
 * a pricing-kit issue code or is a compile-time guarantee (`@ts-expect-error`), with
 * the runtime guard asserted as well where a JSON caller could still send it.
 * The fixtures' own codes (DECIMAL_STRING_REQUIRED, …) are a proposed contract;
 * ours are the `code` of an `InvalidInput` issue.
 */
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Engine } from "../../src/advanced.js"
import { Charge, Currency, Discount, InvalidInput, Money, Order, Pricing, Tax, Taxes } from "../../src/index.js"

const SAR = Currency.SAR
const vat = Tax.vat({ bps: 1500 })
const line = (over: Record<string, unknown> = {}): any => ({ id: "A", quantity: 1, unitPrice: 10000n, tax: vat, priceIncludesTax: false, ...over })
const order = (over: Record<string, unknown> = {}): any => ({ currency: SAR, lines: [line()], ...over })
const taxes = { _tag: "provided", taxes: [vat] } as const

/** Issue codes of the InvalidInput a bad order produces. */
const codes = (input: unknown): ReadonlyArray<string> => {
  const r = Engine.compute(input as Order.Input, { options: Pricing.defaults, taxes })
  if (r._tag === "Success") return []
  if (!(r.failure instanceof InvalidInput)) throw new Error(`expected InvalidInput, got ${r.failure._tag}`)
  return r.failure.issues.map((i) => i.code)
}

const parseCode = (text: string): ReadonlyArray<string> => {
  const e = Effect.runSync(Effect.flip(Money.parse(text, SAR)))
  return e.issues.map((i) => i.code)
}

const cases: ReadonlyArray<readonly [id: string, why: string, run: () => ReadonlyArray<string>, code: string]> = [
  ["I-02", "NaN is not a plain decimal", () => parseCode("NaN"), "amount.invalid"],
  ["I-03", "Infinity is not a plain decimal", () => parseCode("Infinity"), "amount.invalid"],
  ["I-04", "malformed decimal", () => parseCode("1.2.3"), "amount.invalid"],
  ["I-10", "blank string", () => parseCode(""), "amount.invalid"],
  ["I-11", "scientific notation", () => parseCode("1e3"), "amount.invalid"],
  ["I-12", "grouping separator", () => parseCode("1,000.00"), "amount.invalid"],
  ["I-36", "more decimals than the currency exponent", () => parseCode("10.001"), "amount.imprecise"],
  ["I-05", "negative unit price", () => codes(order({ lines: [line({ unitPrice: -1n })] })), "price.negative"],
  ["I-06", "negative quantity", () => codes(order({ lines: [line({ quantity: -1 })] })), "count.notPositive"],
  ["I-07", "zero quantity", () => codes(order({ lines: [line({ quantity: 0 })] })), "count.notPositive"],
  ["I-08", "zero price base", () => codes(order({ lines: [line({ per: { quantity: 0 } })] })), "per.notPositive"],
  ["I-09", "negative price base", () => codes(order({ lines: [line({ per: { quantity: -5 } })] })), "per.notPositive"],
  ["I-13", "discount over 100%", () => codes(order({ discounts: [Discount.percent({ id: "d", bps: 10001 })] })), "discount.percentRange"],
  ["I-14", "negative discount percent", () => codes(order({ discounts: [Discount.percent({ id: "d", bps: -1 })] })), "discount.percentRange"],
  ["I-15", "negative fixed discount", () => codes(order({ discounts: [Discount.amount({ id: "d", amount: -1n, basis: "exclusive" })] })), "discount.negative"],
  ["I-16", "fixed discount without a basis (also a type error)", () => codes(order({ discounts: [{ _tag: "Amount", id: "d", amount: 100n, per: "order" }] })), "adjustment.basisMissing"],
  ["I-17", "negative service charge", () => codes(order({ charges: [Charge.amount({ id: "c", amount: -1n, basis: "exclusive", tax: vat })] })), "charge.negative"],
  ["I-18", "order charge without a tax class", () => codes(order({ charges: [Charge.amount({ id: "c", amount: 100n, basis: "exclusive" })] })), "charge.taxMissing"],
  ["I-19", "unrecognised calculation base (also a type error)", () => codes(order({ charges: [{ ...Charge.percent({ id: "c", bps: 1000, tax: vat }), of: "whenever" }] })), "charge.baseUnknown"],
  ["I-20", "duplicate line ids", () => codes(order({ lines: [line(), line()] })), "line.duplicateId"],
  ["I-21", "duplicate adjustment ids in one scope", () => codes(order({ discounts: [Discount.percent({ id: "d", bps: 100 }), Discount.percent({ id: "d", bps: 200 })] })), "adjustment.duplicateId"],
  ["I-22", "eligible line that does not exist", () => codes(order({ discounts: [Discount.percent({ id: "d", bps: 100, eligible: ["Z"] })] })), "adjustment.unknownLine"],
  ["I-23", "eligible line listed twice", () => codes(order({ discounts: [Discount.percent({ id: "d", bps: 100, eligible: ["A", "A"] })] })), "adjustment.duplicateLine"],
  ["I-24", "unknown tax category (also a type error)", () => codes(order({ lines: [line({ tax: { category: "X", bps: 1500 } })] })), "tax.category"],
  ["I-25", "negative tax rate", () => codes(order({ lines: [line({ tax: { category: "S", bps: -1 } })] })), "tax.negativeRate"],
  ["I-26", "zero-rated with a nonzero rate", () => codes(order({ lines: [line({ tax: { category: "Z", bps: 1500 } })] })), "tax.rateMismatch"],
  ["I-27", "exempt with a nonzero rate", () => codes(order({ lines: [line({ tax: { category: "E", bps: 1500 } })] })), "tax.rateMismatch"],
  ["I-28", "standard-rated with a zero rate", () => codes(order({ lines: [line({ tax: { category: "S", bps: 0 } })] })), "tax.rateMismatch"],
  ["I-30", "empty checkout", () => codes(order({ lines: [] })), "lines.empty"],
  ["I-31", "negative prepayment", () => codes(order({ prepaid: -1n })), "prepaid.negative"],
  ["I-32", "prepayment above the invoice total", () => codes(order({ prepaid: 11501n })), "prepaid.exceedsTotal"],
  ["I-33", "payable rounding without approval", () => codes(order({ payableRounding: { amount: 1n } })), "rounding.unapproved"],
  ["I-34", "charge minimum above maximum", () => codes(order({ charges: [Charge.percent({ id: "c", bps: 100, tax: vat, minNet: 500n, maxNet: 100n })] })), "adjustment.boundsInvalid"],
  ["I-35", "negative discount cap", () => codes(order({ discounts: [Discount.percent({ id: "d", bps: 100, maxNet: -1n })] })), "adjustment.boundsInvalid"]
]

describe("invalid-input fixtures", () => {
  for (const [id, why, run, code] of cases) it(`${id} ${why} → ${code}`, () => expect(run()).toContain(code))

  it("I-01 money as a JS number is a type error and fails the shape check", () => {
    // @ts-expect-error unitPrice must be a bigint
    const bad: Order.Input = { currency: SAR, lines: [{ id: "A", quantity: 1, unitPrice: 1000, tax: vat }] }
    const exit = Effect.runSyncExit(
      Order.price(bad).pipe(Effect.provide(Layer.mergeAll(Pricing.layer({}), Taxes.layer([vat]))))
    )
    expect(exit._tag).toBe("Failure")
  })

  it("I-16 and I-19 are compile-time guarantees too", () => {
    // @ts-expect-error basis is required on a fixed amount
    Discount.amount({ id: "d", amount: 100n })
    // @ts-expect-error `of` only accepts the four named bases
    Charge.percent({ id: "c", bps: 100, of: "whenever" })
    // @ts-expect-error tax categories are S, Z, E, O
    Tax.vat({ category: "X", bps: 1 }).category satisfies "S"
  })

  it("I-29 an unknown currency code fails currency.unknown", () => {
    const e = Effect.runSync(Effect.flip(Currency.fromCode("XXZ")))
    expect(e.issues.map((i) => i.code)).toEqual(["currency.unknown"])
    // This library prices any ISO currency, so USD (unsupported in the fixtures' SAR-only profile) is valid here.
    expect(Effect.runSync(Currency.fromCode("USD")).exponent).toBe(2)
  })

  it("a custom unit with factor 0 or a negative tip is an issue, never a thrown RangeError", () => {
    const broken = { code: "BX", dimension: "count", precision: 0, factor: 0 }
    expect(codes(order({ lines: [line({ unit: broken })] }))).toContain("unit.invalid")
    expect(codes(order({ tip: { amount: -1n } }))).toContain("tip.invalid")
    expect(codes(order({ tip: { bps: 1.5, of: "afterTax" } }))).toContain("tip.invalid")
  })

  it("reports every issue at once, with path, message and fix", () => {
    const r = Engine.compute(order({ lines: [line({ quantity: 0, unitPrice: -1n })] }), { options: Pricing.defaults, taxes })
    if (r._tag !== "Failure") throw new Error("expected failure")
    expect(r.failure).toBeInstanceOf(InvalidInput)
    const issues = (r.failure as InvalidInput).issues
    expect(issues.map((i) => i.code)).toEqual(["count.notPositive", "price.negative"])
    expect(issues[0]!.path).toEqual(["lines", 0, "quantity"])
    expect(issues[0]!.fix.length).toBeGreaterThan(0)
  })
})
