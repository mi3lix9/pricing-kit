import { describe, expect, it } from "vitest"
import { Effect, Schema } from "effect"
import { Charge, Currencies, Currency, Discount, Money, Quantity, Tax, Unit } from "../../src/index.js"

describe("Currency", () => {
  it("constants carry code, exponent and numeric code", () => {
    expect(Currency.SAR).toEqual({ code: "SAR", exponent: 2, numeric: "682" })
    expect(Currency.KWD.exponent).toBe(3)
    expect(Currency.JPY.exponent).toBe(0)
    expect(Currency.CLF.exponent).toBe(4)
  })
  it("the ISO table has unique codes and numerics", () => {
    expect(new Set(Currency.ISO.map((c) => c.code)).size).toBe(Currency.ISO.length)
    expect(new Set(Currency.ISO.map((c) => c.numeric)).size).toBe(Currency.ISO.length)
    expect(Currency.ISO.length).toBeGreaterThan(150)
  })
  it("make registers a custom currency; fromCode finds ISO and custom codes", () => {
    const pts = Currency.make({ code: "PTS", exponent: 0 })
    expect(pts).toEqual({ code: "PTS", exponent: 0, numeric: "000" })
    expect(Effect.runSync(Currency.fromCode("PTS", [pts]))).toBe(pts)
    expect(Effect.runSync(Currency.fromCode("AED")).numeric).toBe("784")
  })
  it("Currencies.layer extends the default table", () => {
    expect(Currencies.Service.defaultValue()).toBe(Currency.ISO)
  })
  it("the schema accepts a currency and rejects a bad code", () => {
    expect(Schema.is(Currency.Currency)(Currency.SAR)).toBe(true)
    expect(Schema.is(Currency.Currency)({ code: "sar", exponent: 2, numeric: "682" })).toBe(false)
  })
})

describe("Money", () => {
  it("parse reads exact decimals into minor units", () => {
    const parse = (t: string, c: Currency.Currency = Currency.SAR) => Effect.runSync(Money.parse(t, c))
    expect(parse("28.50")).toBe(2850n)
    expect(parse("28")).toBe(2800n)
    expect(parse("-0.05")).toBe(-5n)
    expect(parse("2.850", Currency.KWD)).toBe(2850n)
    expect(parse("90071992547409.93")).toBe(9007199254740993n) // beyond Number.MAX_SAFE_INTEGER
    expect(parse("5", Currency.JPY)).toBe(5n)
  })
  it("parse fails amount.imprecise on extra digits, even zeros", () => {
    const e = Effect.runSync(Effect.flip(Money.parse("28.500", Currency.SAR)))
    expect(e.issues[0]!.code).toBe("amount.imprecise")
  })
  it("toDecimal and format are exact and never negative zero", () => {
    expect(Money.toDecimal(15423n, Currency.SAR)).toBe("154.23")
    expect(Money.toDecimal(5n, Currency.SAR)).toBe("0.05")
    expect(Money.toDecimal(-5n, Currency.SAR)).toBe("-0.05")
    expect(Money.toDecimal(0n, Currency.SAR)).toBe("0.00")
    expect(Money.toDecimal(2850n, Currency.KWD)).toBe("2.850")
    expect(Money.toDecimal(7n, Currency.JPY)).toBe("7")
    expect(Money.toDecimal(9007199254740993n, Currency.SAR)).toBe("90071992547409.93")
    expect(Money.format(15423n, Currency.SAR)).toBe("154.23")
    expect(Money.format(15423n, Currency.SAR, "en-US")).toBe("154.23")
  })
  it("Money values are JSON-safe: amount as an integer string", () => {
    const usd = Money.make(1000n, Currency.USD)
    const wire = JSON.parse(JSON.stringify(Schema.encodeSync(Money.Money)(usd)))
    expect(wire.amount).toBe("1000")
    expect(Schema.decodeUnknownSync(Money.Money)(wire)).toEqual(usd)
  })
})

describe("Unit and Quantity", () => {
  it("units carry UN/ECE codes and precision", () => {
    expect([Unit.piece.code, Unit.kg.code, Unit.g.code, Unit.l.code]).toEqual(["H87", "KGM", "GRM", "LTR"])
    expect(Unit.kg.precision).toBe(3)
    expect(Unit.withPrecision(Unit.piece, 1)).toMatchObject({ code: "H87", precision: 1 })
    expect(Unit.make({ code: "BX", dimension: "count", precision: 0, factor: 12 }).factor).toBe(12)
  })
  it("Quantity.toDecimal prints unit steps exactly", () => {
    expect(Quantity.toDecimal(1250, Unit.kg)).toBe("1.250")
    expect(Quantity.toDecimal(5, Unit.kg)).toBe("0.005")
    expect(Quantity.toDecimal(3, Unit.piece)).toBe("3")
    expect(Quantity.toDecimal(5, Unit.withPrecision(Unit.piece, 1))).toBe("0.5")
  })
})

describe("Tax, Discount, Charge constructors", () => {
  it("produce plain JSON-safe data that round-trips through their schemas", () => {
    expect(Tax.vat({ bps: 1500 })).toEqual({ category: "S", bps: 1500 })
    expect(Tax.zero("VATEX-SA-35")).toEqual({ category: "Z", bps: 0, code: "VATEX-SA-35" })
    expect(Tax.exempt()).toEqual({ category: "E", bps: 0 })
    expect(Tax.outOfScope()).toEqual({ category: "O", bps: 0 })
    const d = Discount.amount({ id: "d", amount: 500n, basis: "inclusive", per: "unit", maxNet: 300n })
    const c = Charge.percent({ id: "c", bps: 1000, of: "afterCharges", tax: "proportional", minNet: 5n })
    const back = <A, I>(s: Schema.Codec<A, I>, v: A) => Schema.decodeUnknownSync(s)(JSON.parse(JSON.stringify(Schema.encodeSync(s)(v))))
    expect(back(Discount.Discount, d)).toEqual(d)
    expect(back(Charge.Charge, c)).toEqual(c)
  })
  it("perUnit sets the per", () => {
    expect(Discount.perUnit({ id: "d", amount: 200n, basis: "exclusive" }).per).toBe("unit")
    expect(Charge.perUnit({ id: "c", amount: 200n, basis: "exclusive" }).per).toBe("unit")
  })
})
