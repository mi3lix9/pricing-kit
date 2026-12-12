/**
 * Reconciliation against the real fatoora-kit: every golden case is priced, converted with
 * `Fatoora.simplified`, built by fatoora-kit's own `Invoice.simplified`, and the totals it computes
 * must equal ours to the halala.
 *
 * fatoora-kit is not on npm. Point `FATOORA_KIT_DIR` at a clone with `bun install` done (default:
 * ~/work/pricing-engine/refs/fatoora-kit); without one this file is skipped.
 */
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import golden from "../fixtures/checkout-golden.json" with { type: "json" }
import { Fatoora } from "../../src/fatoora.js"
import { Money, Order, Pricing, Quantity, Tax, Taxes } from "../../src/index.js"
import { toInput } from "../golden/adapter.js"

const dir = process.env.FATOORA_KIT_DIR ?? join(homedir(), "work/pricing-engine/refs/fatoora-kit")
const present = existsSync(join(dir, "src/index.ts")) && existsSync(join(dir, "node_modules"))
if (!present) console.warn(`fatoora reconciliation skipped: no fatoora-kit clone with node_modules at ${dir} (set FATOORA_KIT_DIR)`)

const d2 = (n: bigint) => Money.toDecimal(n, { exponent: 2 })
const Policy = Layer.mergeAll(Pricing.layer({}), Taxes.layer([Tax.vat({ bps: 1500 })]))

/** The fixtures leave Z/E classes without a legal basis; an invoice needs one VATEX code per category. */
const CODES = { Z: "VATEX-SA-35", E: "VATEX-SA-30" } as const
const coded = (t: Tax.Tax): Tax.Tax => (t.category === "Z" || t.category === "E" ? { ...t, code: CODES[t.category] } : t)
const withCodes = (input: Order.Input): Order.Input => ({
  ...input,
  lines: input.lines.map((l) => (l.tax === undefined ? l : { ...l, tax: coded(l.tax) })),
  ...(input.charges === undefined ? {} : { charges: input.charges.map((c) => (typeof c.tax === "object" ? { ...c, tax: coded(c.tax) } : c)) })
})

type Outcome =
  | { readonly id: string; readonly status: "match" }
  | { readonly id: string; readonly status: "not expressible"; readonly why: string }
  | { readonly id: string; readonly status: "mismatch"; readonly detail: string }

type Kit = {
  Invoice: { simplified: (input: unknown) => Effect.Effect<{ totals: Record<string, string> }, { issues?: ReadonlyArray<{ code: string; message: string }> }> }
}
const load = () => import(/* @vite-ignore */ join(dir, "src/index.ts")) as Promise<Kit>

describe.skipIf(!present)("fatoora-kit reconciliation over the golden cases", () => {
  it("every case fatoora-kit can express has the same totals, to the halala", async () => {
    const { Invoice } = await load()
    const outcomes: Array<Outcome> = []
    let fallbacks = 0
    for (const c of golden.cases) {
      const id = c.id
      const priced = await Effect.runPromise(Order.price(withCodes(toInput(c.input))).pipe(Effect.provide(Policy)))
      const input = await Effect.runPromise(Fatoora.simplified(priced, { number: id, uuid: "00000000-0000-4000-8000-000000000000", issueDate: "2026-12-12", issueTime: "10:00:00" }).pipe(Effect.result))
      if (input._tag === "Failure") {
        outcomes.push({ id, status: "not expressible", why: `${input.failure._tag}: ${input.failure.message}` })
        continue
      }
      const info = await Effect.runPromise(Invoice.simplified(input.success).pipe(Effect.result))
      if (info._tag === "Failure") {
        outcomes.push({ id, status: "not expressible", why: `fatoora-kit: ${(info.failure.issues ?? []).map((i) => `${i.code} ${i.message}`).join("; ")}` })
        continue
      }
      // what pricing-kit says, straight from the priced order (no cash rounding or tip in the fixtures)
      const t = priced.totals
      const ours: Record<string, string> = {
        lineExtension: d2(t.lineNetTotal), allowances: d2(t.documentDiscountNet), charges: d2(t.documentChargeNet),
        taxExclusive: d2(t.taxExclusive), vat: d2(t.vat), taxInclusive: d2(t.taxInclusive), prepaid: d2(t.prepaid),
        rounding: d2(t.payableRounding), payable: d2(t.payable)
      }
      const theirs = info.success.totals
      const off = Object.keys(ours).filter((k) => theirs[k] !== ours[k])
      outcomes.push(off.length === 0 ? { id, status: "match" } : { id, status: "mismatch", detail: off.map((k) => `${k}: pricing-kit ${ours[k]}, fatoora-kit ${theirs[k]}`).join("; ") })
      fallbacks += input.success.lines.filter((l, i) => l.quantity !== Quantity.toDecimal(priced.lines[i]!.quantity, priced.lines[i]!.unit)).length
    }
    const count = (s: Outcome["status"]) => outcomes.filter((o) => o.status === s).length
    console.log(`fatoora reconciliation: ${count("match")} matched, ${count("not expressible")} not expressible, ${count("mismatch")} mismatched of ${outcomes.length}`)
    console.log(`  lines written as one unit at the whole amount (price not exact per unit): ${fallbacks}`)
    for (const o of outcomes) if (o.status !== "match") console.log(`  ${o.id} ${o.status}: ${"why" in o ? o.why : o.detail}`)
    expect(outcomes.filter((o) => o.status === "mismatch")).toEqual([])
    expect(count("match")).toBeGreaterThan(100)
  }, 120_000)
})

const original = { number: "INV-1", uuid: "00000000-0000-4000-8000-000000000000", issueDate: "2026-12-12", issueTime: "10:00:00" }

describe.skipIf(!present)("fatoora-kit reconciliation of credit notes over the golden cases", () => {
  it("full refunds, one-step refunds and flat refunds have the totals the refund says", async () => {
    const { Invoice } = await load()
    const outcomes: Array<Outcome> = []
    for (const c of golden.cases) {
      const priced = await Effect.runPromise(Order.price(withCodes(toInput(c.input))).pipe(Effect.provide(Policy)))
      if (priced.lines.length === 0) continue
      const requests = [
        ["full", { lines: priced.lines.map((l) => ({ id: l.id, quantity: l.quantity })), fees: "refund" as const }],
        ["one step of the first line", { lines: [{ id: priced.lines[0]!.id, quantity: 1 }] }],
        ...(priced.totals.taxInclusive >= 2n ? [["flat half", { amount: priced.totals.taxInclusive / 2n, fees: "refund" as const }] as const] : [])
      ] as const
      for (const [label, request] of requests) {
        const id = `${c.id} ${label}`
        const refund = await Effect.runPromise(Order.refund(priced, request).pipe(Effect.result))
        if (refund._tag === "Failure") { outcomes.push({ id, status: "not expressible", why: `refund: ${refund.failure.message}` }); continue }
        const note = await Effect.runPromise(Fatoora.creditNote(refund.success, { number: "CN", original, reason: "Returned", priced, uuid: original.uuid, issueDate: "2026-12-12", issueTime: "10:00:00" }).pipe(Effect.result))
        if (note._tag === "Failure") {
          const f = note.failure
          outcomes.push(f._tag === "TotalsMismatch"
            ? { id, status: "mismatch", detail: f.mismatches.map((m) => `${m.field}: refund says ${m.expected}, invoice computes ${m.computed}`).join("; ") }
            : { id, status: "not expressible", why: `${f._tag}: ${f.message}` })
          continue
        }
        const info = await Effect.runPromise(Invoice.simplified(note.success).pipe(Effect.result))
        if (info._tag === "Failure") { outcomes.push({ id, status: "not expressible", why: `fatoora-kit: ${(info.failure.issues ?? []).map((i) => `${i.code} ${i.message}`).join("; ")}` }); continue }
        const r = refund.success
        const want = { taxExclusive: d2(r.netAmounts.net), vat: d2(r.standaloneVat), taxInclusive: d2(r.netAmounts.net + r.standaloneVat), payable: d2(r.netAmounts.net + r.standaloneVat) }
        const off = Object.keys(want).filter((k) => info.success.totals[k] !== want[k as keyof typeof want])
        outcomes.push(off.length === 0 ? { id, status: "match" } : { id, status: "mismatch", detail: off.map((k) => `${k}: refund says ${want[k as keyof typeof want]}, fatoora-kit ${info.success.totals[k]}`).join("; ") })
      }
    }
    const count = (s: Outcome["status"]) => outcomes.filter((o) => o.status === s).length
    console.log(`fatoora credit notes: ${count("match")} matched, ${count("not expressible")} not expressible, ${count("mismatch")} mismatched of ${outcomes.length}`)
    for (const o of outcomes) if (o.status !== "match") console.log(`  ${o.id} ${o.status}: ${"why" in o ? o.why : o.detail}`)
    // Known divergence, reported rather than bent: `Refund.standaloneVat` adds up per-line rounded VAT, fatoora-kit
    // rounds once per category and rate (XML standard §10), so they differ by 1 halala when lines carry half-halalas.
    // The adapter catches every one of them as `TotalsMismatch`. If either side changes, this list must too.
    expect(outcomes.filter((o) => o.status === "mismatch").map((o) => o.id)).toEqual(KNOWN_VAT_DIVERGENCE)
    expect(outcomes.filter((o) => o.status === "not expressible").map((o) => o.id)).toEqual(["C-21 flat half"])
  }, 120_000)
})

const KNOWN_VAT_DIVERGENCE = [
  "O-15 flat half", "R-02 full", "R-03 full", "R-04 full", "R-04 flat half", "R-11 flat half", "R-13 flat half",
  "R-18 full", "R-18 flat half", "X-01 full", "X-01 flat half", "X-02 full", "X-02 flat half", "P-04 full", "P-04 flat half"
]
