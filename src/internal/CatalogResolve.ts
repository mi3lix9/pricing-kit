/**
 * The catalog resolver: pure, runs before the engine. It turns an `Order.Input` whose lines reference
 * catalog items into an `Order.Input` of plain lines (name, price, unit, tax, categories and tags
 * filled), and returns the catalog facts to freeze on the result.
 *
 * Each charged modifier becomes its own line `<lineId>/<option>`, `relatedTo` its parent, so it keeps its
 * own tax class. A parent line's own discounts and charges do not cover its modifiers (a fixed amount
 * would otherwise apply twice); modifier lines inherit the parent's categories and tags, so rules and
 * order discounts that match them cover the modifiers too. Modifier lines are appended after all input
 * lines, which keeps every issue path the engine reports pointing at the line the caller wrote. A modifier
 * covered by `included` gets no line; every selected modifier, free or charged, is listed in the parent's
 * `modifiers` (charged and free quantities), which never changes a money field.
 */
import * as Result from "effect/Result"
import type { Item } from "../Catalog.js"
import type { Currency } from "../Currency.js"
import { InvalidInput, issue, type Issue, type Path } from "../Errors.js"
import type { Input, Line, PricedLine } from "../Order/Model.js"
import type { Options } from "../Pricing.js"
import * as Unit from "../Unit.js"

type Extras = Partial<Pick<PricedLine, "relatedTo" | "item" | "override" | "modifiers">>

/** What the engine freezes on the result. */
export interface CatalogFacts {
  readonly provided: boolean
  /** Item id → version, for the items this order used. */
  readonly versions: Readonly<Record<string, string>>
  readonly lines: Readonly<Record<string, Extras>>
}

const distance = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]!
}

/** The closest known id within a small edit distance, as a ` Did you mean "x"?` hint. */
const didYouMean = (id: string, known: ReadonlyArray<string>): string => {
  const lower = id.toLowerCase()
  let best: string | undefined
  let bestD = Math.max(2, Math.floor(id.length / 3)) + 1
  for (const k of known) {
    const d = distance(lower, k.toLowerCase())
    if (d < bestD) { best = k; bestD = d }
  }
  return best === undefined ? "" : ` Did you mean ${JSON.stringify(best)}?`
}

const union = (a: ReadonlyArray<string> | undefined, b: ReadonlyArray<string> | undefined): Array<string> => [...new Set([...(a ?? []), ...(b ?? [])])]

/** The most specific matching price: currency (4) beats channel (2) beats customer group (1). */
const selectPrice = (v: Item["variants"][number], o: Input & { readonly currency: Currency }): bigint | undefined => {
  let best: { amount: bigint; score: number } | undefined
  const candidates = [...(v.price === undefined ? [] : [{ amount: v.price }]), ...(v.prices ?? [])] as ReadonlyArray<NonNullable<typeof v.prices>[number]>
  for (const p of candidates) {
    if (p.currency !== undefined && p.currency.code !== o.currency.code) continue
    if (p.channel !== undefined && p.channel !== o.channel) continue
    if (p.customerGroup !== undefined && !(o.customer?.groups ?? []).includes(p.customerGroup)) continue
    const score = (p.currency === undefined ? 0 : 4) + (p.channel === undefined ? 0 : 2) + (p.customerGroup === undefined ? 0 : 1)
    if (best === undefined || score > best.score) best = { amount: p.amount, score }
  }
  return best?.amount
}

export const resolveCatalog = (
  input: Input & { readonly currency: Currency }, items: ReadonlyArray<Item> | undefined, options: Options
): Result.Result<{ readonly input: Input; readonly catalog: CatalogFacts }, InvalidInput> => {
  const byId = new Map((items ?? []).map((i) => [i.id, i]))
  const issues: Array<Issue> = []
  const out: Array<Line> = []
  const tail: Array<Line> = []
  const extras: Record<string, Extras> = {}
  const versions: Record<string, string> = {}

  input.lines.forEach((l, i) => {
    const p: Path = ["lines", i]
    const { modifiers, priceOverride, ...rest } = l
    let line: Line = rest
    let item: Item | undefined
    let price = l.unitPrice
    let extra: Extras = {}

    if (items !== undefined && l.item !== undefined) {
      item = byId.get(l.item.id)
      if (item === undefined) {
        issues.push(issue("item.unknown", [...p, "item", "id"], `No catalog item ${JSON.stringify(l.item.id)}.${didYouMean(l.item.id, [...byId.keys()])}`, "Use an item id from the merchant's catalog"))
        return
      }
      if (item.available === false) {
        issues.push(issue("item.unavailable", [...p, "item", "id"], `Item ${JSON.stringify(item.id)} is not available`, "Remove the line, or mark the item available in the catalog"))
        return
      }
      const wanted = l.item.variant
      const variant = wanted === undefined
        ? (item.variants.length === 1 ? item.variants[0] : undefined)
        : item.variants.find((v) => v.id === wanted)
      if (variant === undefined) {
        const ids = item.variants.map((v) => v.id)
        issues.push(issue("variant.unknown", [...p, "item", "variant"],
          wanted === undefined ? `Item ${JSON.stringify(item.id)} has ${ids.length === 0 ? "no variants" : `variants ${ids.join(", ")}`}: choose one`
            : `No variant ${JSON.stringify(wanted)} on item ${JSON.stringify(item.id)}.${didYouMean(wanted, ids)}`,
          "Set item.variant to one of the item's variant ids"))
        return
      }
      versions[item.id] = item.version
      const unit = item.unit ?? Unit.piece
      if (l.unit !== undefined) issues.push(issue("unit.locked", [...p, "unit"], "A catalog item's unit comes from the catalog", "Remove the line's unit"))
      if (l.per !== undefined) issues.push(issue("price.locked", [...p, "per"], "A catalog item's price base comes from the catalog", "Remove the line's per"))
      const listed = selectPrice(variant, input)
      if (item.openPrice === true) {
        if (l.unitPrice === undefined) issues.push(issue("price.required", [...p, "unitPrice"], `Item ${JSON.stringify(item.id)} has an open price`, "Set unitPrice on the line"))
      } else if (listed === undefined) {
        issues.push(issue("price.missing", [...p, "item"], `Item ${JSON.stringify(item.id)} has no price for ${input.currency.code}${input.channel === undefined ? "" : ` on ${input.channel}`}`, "Add a matching entry to the variant's prices"))
      } else if (l.unitPrice !== undefined) {
        issues.push(issue("price.locked", [...p, "unitPrice"], `The price of ${JSON.stringify(item.id)} comes from the catalog`, "Remove unitPrice, or use priceOverride where the channel allows it"))
      }
      price = item.openPrice === true ? l.unitPrice : listed
      const name = item.variants.length > 1 ? `${item.name} (${variant.name})` : item.name
      line = {
        ...rest,
        name: l.name ?? name, unit,
        ...(price === undefined ? {} : { unitPrice: price }),
        ...(variant.per === undefined ? {} : { per: variant.per }),
        ...(l.tax === undefined && item.tax !== undefined ? { tax: item.tax } : {}),
        // the catalog is the authority on categories: a line cannot claim one to unlock a rule
        item: { id: item.id, variant: variant.id, ...(item.categories === undefined ? {} : { categories: item.categories }) },
        tags: union(l.tags, item.tags)
      }
      if (typeof price === "bigint") {
        extra = {
          item: {
            id: item.id, variant: variant.id, name, price, unit, categories: item.categories ?? [], version: item.version,
            ...(variant.per === undefined ? {} : { per: { quantity: variant.per.quantity, unit: variant.per.unit ?? unit } }),
            ...(item.tax === undefined ? {} : { tax: item.tax })
          }
        }
      }
    }

    if (priceOverride !== undefined) {
      const rule = options.priceOverrides
      if (rule === undefined || input.channel === undefined || !rule.channels.includes(input.channel)) {
        issues.push(issue("price.overrideNotAllowed", [...p, "priceOverride"],
          `Price overrides are not allowed on ${input.channel === undefined ? "an order without a channel" : `channel ${JSON.stringify(input.channel)}`}`,
          "Allow the channel in Pricing.Options.priceOverrides.channels, or remove priceOverride"))
      } else if (rule.requireReason && (priceOverride.reason ?? "").trim() === "") {
        issues.push(issue("price.overrideNotAllowed", [...p, "priceOverride", "reason"], "A price override needs a reason", "Set priceOverride.reason"))
      } else {
        line = { ...line, unitPrice: priceOverride.unitPrice }
        extra = {
          ...extra,
          override: {
            ...(typeof price === "bigint" ? { from: price } : {}), to: priceOverride.unitPrice,
            ...(priceOverride.reason === undefined ? {} : { reason: priceOverride.reason }),
            ...(priceOverride.by === undefined ? {} : { by: priceOverride.by })
          }
        }
      }
    }

    // Lists with a minimum are checked even when the line selects nothing.
    if ((modifiers?.length ?? 0) > 0 || (item?.modifierLists?.length ?? 0) > 0) {
      const sold = expandModifiers(l, line, item, modifiers ?? [], p, issues, tail, extras)
      if (sold.length > 0) extra = { ...extra, modifiers: sold }
    }
    if (Object.keys(extra).length > 0) extras[l.id] = extra
    out.push(line)
  })

  if (issues.length > 0) return Result.fail(new InvalidInput({ issues }))
  return Result.succeed({
    input: { ...input, lines: [...out, ...tail] },
    catalog: { provided: items !== undefined, versions, lines: extras }
  })
}

const duplicate = (path: Path, id: string): Issue =>
  issue("modifier.duplicate", path, `Modifier id ${JSON.stringify(id)} is used twice on this line`,
    "Give each ad hoc modifier its own id (not a catalog option's), and list a repeated option once with its total quantity")

const expandModifiers = (
  parent: Line, line: Line, item: Item | undefined, modifiers: NonNullable<Line["modifiers"]>,
  p: Path, issues: Array<Issue>, tail: Array<Line>, extras: Record<string, Extras>
): NonNullable<Extras["modifiers"]> => {
  const lists = item?.modifierLists ?? []
  const free = new Map(lists.map((l) => [l.id, l.included ?? 0]))
  const picked = new Map(lists.map((l) => [l.id, 0]))
  // One entry per option (or ad hoc modifier), in selection order: repeated options add up.
  const entries = new Map<string, { name: string; q: number; price: bigint; tax: Line["tax"]; included: number; list?: string; at: number }>()
  const before = issues.length
  modifiers.forEach((m, j) => {
    const mp: Path = [...p, "modifiers", j]
    const q = m.quantity ?? 1
    if (!Number.isSafeInteger(q)) { issues.push(issue("count.notInteger", [...mp, "quantity"], `Modifier quantity ${q} is not an integer`, "Use whole units")); return }
    if (q <= 0) { issues.push(issue("count.notPositive", [...mp, "quantity"], `Modifier quantity ${q} must be above 0`, "Remove the modifier instead")); return }
    if ("option" in m) {
      const list = lists.find((l) => l.options.some((o) => o.id === m.option))
      const option = list?.options.find((o) => o.id === m.option)
      if (list === undefined || option === undefined) {
        const known = lists.flatMap((l) => l.options.map((o) => o.id))
        issues.push(issue("modifier.unknown", [...mp, "option"],
          `No modifier ${JSON.stringify(m.option)}${item === undefined ? " (the line has no catalog item)" : ` on item ${JSON.stringify(item.id)}`}.${didYouMean(m.option, known)}`,
          item === undefined ? "Use an ad hoc modifier { name, unitPrice }, or sell a catalog item" : "Use an option id from the item's modifier lists"))
        return
      }
      picked.set(list.id, picked.get(list.id)! + q)
      const prev = entries.get(option.id)
      if (prev !== undefined && prev.list === undefined) { issues.push(duplicate(mp, option.id)); return }
      entries.set(option.id, prev === undefined
        ? { name: option.name, q, price: option.price, tax: option.tax, included: 0, list: list.id, at: j }
        : { ...prev, q: prev.q + q })
      return
    }
    if (typeof m.unitPrice !== "bigint") { issues.push(issue("amount.notBigint", [...mp, "unitPrice"], "Money must be a bigint of minor units", "Write 200n for 2.00")); return }
    if (m.unitPrice < 0n) { issues.push(issue("price.negative", [...mp, "unitPrice"], "Modifier price is negative", "Use a Discount for money off")); return }
    const included = m.included ?? 0
    if (!Number.isSafeInteger(included) || included < 0) { issues.push(issue("count.notPositive", [...mp, "included"], `Included ${included} must be a whole number of 0 or more`, "Use 0 or more")); return }
    const id = m.id ?? String(j)
    // an ad hoc modifier is its own thing: a repeated id (or a catalog option's id) would merge two prices
    if (entries.has(id)) { issues.push(duplicate(mp, id)); return }
    entries.set(id, { name: m.name, q, price: m.unitPrice, tax: m.tax, included, at: j })
  })
  for (const l of lists) {
    const n = picked.get(l.id)!
    if ((l.min !== undefined && n < l.min) || (l.max !== undefined && n > l.max)) {
      issues.push(issue("modifier.count", [...p, "modifiers"], `${l.name}: ${n} selected, allowed ${l.min ?? 0} to ${l.max ?? "any"} per unit`, "Select a quantity within the list's min and max"))
    }
  }
  if (issues.length > before || !Number.isSafeInteger(parent.quantity) || parent.quantity <= 0) return []
  const sold: Array<NonNullable<Extras["modifiers"]>[number]> = []
  for (const [id, e] of entries) {
    // `included` is per parent unit: a list's free quantity is used up in selection order.
    const left = e.list === undefined ? e.included : free.get(e.list)!
    const used = Math.min(e.q, left)
    if (e.list !== undefined) free.set(e.list, left - used)
    const charged = (e.q - used) * parent.quantity
    const lineId = `${parent.id}/${id}`
    sold.push({ id, name: e.name, quantity: e.q * parent.quantity, free: used * parent.quantity, charged, ...(charged > 0 ? { line: lineId } : {}) })
    if (charged <= 0) continue
    const tax = e.tax ?? line.tax
    const categories = line.item?.categories
    tail.push({
      id: lineId, name: e.name, quantity: charged, unit: line.unit ?? Unit.piece, unitPrice: e.price,
      ...(tax === undefined ? {} : { tax }),
      ...(line.priceIncludesTax === undefined ? {} : { priceIncludesTax: line.priceIncludesTax }),
      relatedTo: parent.id,
      item: { id, ...(categories === undefined ? {} : { categories }) },
      ...(line.tags === undefined ? {} : { tags: line.tags }),
      // a blocked rule stays off the line's extras too; `apply` does not follow (a per-line amount would apply twice)
      ...(line.block === undefined ? {} : { block: line.block })
    })
    extras[lineId] = { relatedTo: parent.id }
  }
  return sold
}
