/** fast-check generators for valid orders. Every generated order must price successfully. */
import fc from "fast-check"
import { Engine } from "../../src/advanced.js"
import { Charge, Currency, Discount, Order, Pricing, Tax, Unit } from "../../src/index.js"

export const SEED = 20261212
export const RUNS = 250
export const taxes = { _tag: "provided", taxes: [Tax.vat({ bps: 1500 })] } as const

/**
 * A proportional order charge needs eligible line value to take its tax classes from; without it the
 * order is rejected (`charge.proportionalNoBase`), so such carts are not valid generated orders.
 */
const apportionable = (input: Order.Input): boolean => {
  const r = Engine.compute(input, { options: Pricing.defaults, taxes })
  return r._tag === "Success" || !r.failure._tag.startsWith("InvalidInput") ||
    !("issues" in r.failure) || !r.failure.issues.some((i) => i.code === "charge.proportionalNoBase")
}

export const price = (input: Order.Input): Order.Priced => {
  const r = Engine.compute(input, { options: Pricing.defaults, taxes })
  if (r._tag !== "Success") throw new Error(`generated order failed: ${JSON.stringify(r.failure, (_, v) => (typeof v === "bigint" ? `${v}n` : v))}`)
  return r.success
}

const taxArb: fc.Arbitrary<Tax.Tax> = fc.constantFrom(Tax.vat({ bps: 1500 }), Tax.vat({ bps: 1500 }), Tax.zero(), Tax.exempt(), Tax.outOfScope(), Tax.vat({ bps: 500 }))
const money = (max: bigint) => fc.bigInt({ min: 0n, max })
const basis = fc.constantFrom("exclusive" as const, "inclusive" as const)

const quantityArb = fc.oneof(
  fc.record({ quantity: fc.integer({ min: 1, max: 6 }), unit: fc.constant(Unit.piece) }),
  fc.record({ quantity: fc.integer({ min: 1, max: 5000 }), unit: fc.constant(Unit.kg) })
)

const itemDiscount = (id: string): fc.Arbitrary<Discount.Discount> =>
  fc.oneof(
    fc.integer({ min: 0, max: 10000 }).map((bps) => Discount.percent({ id, bps })),
    fc.record({ amount: money(30000n), basis, per: fc.constantFrom("line" as const, "unit" as const) })
      .map((x) => Discount.amount({ id, ...x }))
  )

const itemCharge = (id: string): fc.Arbitrary<Charge.Charge> =>
  fc.oneof(
    fc.record({ bps: fc.integer({ min: 0, max: 3000 }), of: fc.constantFrom("afterDiscounts" as const, "beforeDiscounts" as const, "afterCharges" as const) })
      .map((x) => Charge.percent({ id, ...x })),
    fc.record({ amount: money(5000n), basis, per: fc.constantFrom("line" as const, "unit" as const) })
      .map((x) => Charge.amount({ id, ...x }))
  )

const withIds = <T>(make: (id: string) => fc.Arbitrary<T>, max: number, prefix: string) =>
  fc.integer({ min: 0, max }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => make(`${prefix}${i}`))))

const lineArb = (id: string): fc.Arbitrary<Order.Line> =>
  fc.record({
    q: quantityArb,
    unitPrice: money(250000n),
    per: fc.option(fc.constantFrom(100, 1000), { nil: undefined }),
    tax: taxArb,
    incl: fc.boolean(),
    discounts: withIds(itemDiscount, 2, "d"),
    charges: withIds(itemCharge, 2, "c")
  }).map((x) => ({
    id, quantity: x.q.quantity, unit: x.q.unit, unitPrice: x.unitPrice, tax: x.tax, priceIncludesTax: x.incl,
    ...(x.per === undefined ? {} : { per: { quantity: x.per, unit: x.q.unit } }),
    discounts: x.discounts, charges: x.charges
  }))

const subset = (ids: ReadonlyArray<string>) => fc.option(fc.subarray([...ids]), { nil: undefined })

const orderDiscount = (ids: ReadonlyArray<string>) => (id: string): fc.Arbitrary<Discount.Discount> =>
  fc.oneof(
    fc.record({ bps: fc.integer({ min: 0, max: 10000 }), maxNet: fc.option(money(50000n), { nil: undefined }), eligible: subset(ids) })
      .map((x) => Discount.percent({ id, bps: x.bps, ...(x.maxNet === undefined ? {} : { maxNet: x.maxNet }), ...(x.eligible === undefined ? {} : { eligible: x.eligible }) })),
    fc.record({ amount: money(100000n), basis, eligible: subset(ids) })
      .map((x) => Discount.amount({ id, amount: x.amount, basis: x.basis, per: "order", ...(x.eligible === undefined ? {} : { eligible: x.eligible }) }))
  )

const orderCharge = (ids: ReadonlyArray<string>) => (id: string): fc.Arbitrary<Charge.Charge> =>
  fc.oneof(
    fc.record({
      bps: fc.integer({ min: 0, max: 3000 }),
      of: fc.constantFrom("afterDiscounts" as const, "beforeDiscounts" as const, "afterItemCharges" as const, "afterCharges" as const),
      tax: fc.oneof(taxArb, fc.constant("proportional" as const)), eligible: subset(ids)
    }).map((x) => Charge.percent({ id, bps: x.bps, of: x.of, tax: x.tax, ...(x.eligible === undefined ? {} : { eligible: x.eligible }) })),
    fc.record({ amount: money(20000n), tax: taxArb, basis }).map((x) => Charge.amount({ id, amount: x.amount, basis: x.basis, per: "order", tax: x.tax })),
    fc.record({ amount: money(20000n) }).map((x) => Charge.amount({ id, amount: x.amount, basis: "exclusive", per: "order", tax: "proportional" }))
  )

export const orderArb: fc.Arbitrary<Order.Input> = fc.shuffledSubarray(["A", "B", "C", "D", "E"], { minLength: 1, maxLength: 5 }).chain((ids) =>
  fc.record({
    lines: fc.tuple(...ids.map(lineArb)),
    discounts: withIds(orderDiscount(ids), 2, "od"),
    charges: withIds(orderCharge(ids), 2, "oc")
  }).map((x) => ({ currency: Currency.SAR, lines: x.lines, discounts: x.discounts, charges: x.charges }))
).filter(apportionable)

/** Plain orders for conditional properties: exclusive prices, standard 15% VAT, no adjustments. */
export const plainArb = fc.array(fc.bigInt({ min: 1n, max: 100000n }), { minLength: 1, maxLength: 5 }).map((prices) => ({
  currency: Currency.SAR,
  lines: prices.map((p, i): Order.Line => ({ id: `L${i}`, quantity: 1, unitPrice: p, tax: Tax.vat({ bps: 1500 }), priceIncludesTax: false }))
}))

export const deepFreeze = <T>(x: T): T => {
  if (typeof x === "object" && x !== null && !Object.isFrozen(x)) {
    Object.freeze(x)
    for (const v of Object.values(x)) deepFreeze(v)
  }
  return x
}
