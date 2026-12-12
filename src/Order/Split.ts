/**
 * `Order.split(priced, request)`: divide what is payable between payers so the shares
 * add up to `totals.payable` exactly. Remainders go by largest remainder, ties to the
 * lowest index. Reads the frozen result only.
 *
 * - `{ ways: 3 }`: equal shares.
 * - `{ byLines: [["a", "b"], ["c"]] }`: each payer pays their lines; everything that is not
 *   a line (fees, tip, roundings, prepaid) is shared in proportion to what each payer's lines cost.
 * - `{ amounts: [3000n, 7000n] }`: payers name their shares; they must add up to the payable.
 */
import { Effect, Schema } from "effect"
import * as Result from "effect/Result"
import { Currency } from "../Currency.js"
import { InvalidInput, issue, type Issue } from "../Errors.js"
import { allocate } from "../internal/Allocate.js"
import * as R from "../internal/Rational.js"
import type { Priced } from "./Model.js"

export class Split extends Schema.Class<Split>("@pricing-kit/Order/Split")({
  currency: Currency,
  /** The `hash` of the priced order this split divides. */
  original: Schema.String,
  payable: Schema.BigIntFromString,
  shares: Schema.Array(Schema.Struct({
    index: Schema.Number,
    amount: Schema.BigIntFromString,
    /** The lines this payer chose (`byLines` only). */
    lines: Schema.optionalKey(Schema.Array(Schema.String))
  }))
}) {}

export type SplitRequest =
  | { readonly ways: number }
  | { readonly byLines: ReadonlyArray<ReadonlyArray<string>> }
  | { readonly amounts: ReadonlyArray<bigint> }

/** Zero-padded so that id order is index order: ties go to the lowest index. */
const at = (i: number): string => String(i).padStart(8, "0")
const spread = (total: bigint, weights: ReadonlyArray<bigint>): ReadonlyArray<bigint> =>
  allocate(total, weights.map((w, i) => ({ id: at(i), weight: R.int(w) }))).map(([, amount]) => amount)
const sum = (xs: Iterable<bigint>): bigint => {
  let s = 0n
  for (const x of xs) s += x
  return s
}

const compute = (p: Priced, req: SplitRequest): Result.Result<Split, InvalidInput> => {
  const bad = (i: Issue) => Result.fail(new InvalidInput({ issues: [i] }))
  const done = (amounts: ReadonlyArray<bigint>, lines?: ReadonlyArray<ReadonlyArray<string>>) =>
    Result.succeed(new Split({
      currency: p.currency, original: p.hash, payable: p.totals.payable,
      shares: amounts.map((amount, index) => ({ index, amount, ...(lines ? { lines: lines[index]! } : {}) }))
    }))
  if ("ways" in req) {
    if (!Number.isSafeInteger(req.ways) || req.ways < 1) return bad(issue("split.waysInvalid", ["ways"], `${req.ways} is not a number of payers`, "Use a whole number of 1 or more"))
    return done(spread(p.totals.payable, Array.from({ length: req.ways }, () => 1n)))
  }
  if ("amounts" in req) {
    if (req.amounts.length === 0 || req.amounts.some((a) => typeof a !== "bigint" || a < 0n)) {
      return bad(issue("split.amountInvalid", ["amounts"], "Each share is a bigint of 0 or more, and there is at least one", "Write [3000n, 7000n]"))
    }
    const total = sum(req.amounts)
    return total === p.totals.payable
      ? done(req.amounts)
      : bad(issue("split.amountsMismatch", ["amounts"], `The shares add up to ${total}, the payable is ${p.totals.payable}`, `Make them add up to ${p.totals.payable}`))
  }
  const owner = new Map<string, number>()
  const issues: Array<Issue> = []
  req.byLines.forEach((group, i) => group.forEach((id, j) => {
    if (!p.lines.some((l) => l.id === id)) issues.push(issue("split.unknownLine", ["byLines", i, j], `No line ${JSON.stringify(id)} on this order`, "Use ids from priced.lines"))
    else if (owner.has(id)) issues.push(issue("split.duplicateLine", ["byLines", i, j], `Line ${JSON.stringify(id)} is on two payers`, "Give each line to one payer"))
    owner.set(id, i)
  }))
  for (const l of p.lines) if (!owner.has(l.id)) issues.push(issue("split.unassignedLine", ["byLines"], `Line ${JSON.stringify(l.id)} has no payer`, "Every line goes to one payer"))
  if (req.byLines.length === 0) issues.push(issue("split.waysInvalid", ["byLines"], "No payers", "List at least one payer"))
  if (issues.length > 0) return Result.fail(new InvalidInput({ issues }))
  const own = req.byLines.map((group) => sum(group.map((id) => p.lines.find((l) => l.id === id)!.attributedGross)))
  const rest = spread(p.totals.payable - sum(own), sum(own) > 0n ? own : own.map(() => 1n))
  return done(own.map((x, i) => x + rest[i]!), req.byLines)
}

/** Split the payable between payers; see the module notes for the three forms. */
export const split = Effect.fn("Order.split")((priced: Priced, request: SplitRequest) => Effect.fromResult(compute(priced, request)))
