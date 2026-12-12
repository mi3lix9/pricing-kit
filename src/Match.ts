/**
 * The matcher algebra for rules (`on`, `exclude`), stored as data so rules
 * round-trip through JSON and databases:
 *
 * ```ts
 * Match.categories(["drinks"])
 * Match.every([Match.tags(["grill"]), Match.not(Match.items(["water"]))])
 * ```
 *
 * A matcher tests what a line says about itself: `item { id, variant, categories }`
 * and `tags`.
 */
import { Schema } from "effect"

export type Match =
  | { readonly _tag: "All" }
  | { readonly _tag: "Items"; readonly ids: ReadonlyArray<string> }
  | { readonly _tag: "Variants"; readonly ids: ReadonlyArray<string> }
  | { readonly _tag: "Categories"; readonly ids: ReadonlyArray<string> }
  | { readonly _tag: "Tags"; readonly ids: ReadonlyArray<string> }
  | { readonly _tag: "Any"; readonly of: ReadonlyArray<Match> }
  | { readonly _tag: "Every"; readonly of: ReadonlyArray<Match> }
  | { readonly _tag: "Not"; readonly match: Match }

const ids = Schema.Array(Schema.String)
const self = Schema.suspend((): Schema.Codec<Match> => Match)

export const Match: Schema.Codec<Match> = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("All") }),
  Schema.Struct({ _tag: Schema.Literal("Items"), ids }),
  Schema.Struct({ _tag: Schema.Literal("Variants"), ids }),
  Schema.Struct({ _tag: Schema.Literal("Categories"), ids }),
  Schema.Struct({ _tag: Schema.Literal("Tags"), ids }),
  Schema.Struct({ _tag: Schema.Literal("Any"), of: Schema.Array(self) }),
  Schema.Struct({ _tag: Schema.Literal("Every"), of: Schema.Array(self) }),
  Schema.Struct({ _tag: Schema.Literal("Not"), match: self })
])

/** Every line. */
export const all: Match = { _tag: "All" }
/** Lines of these catalog items (`item.id`). */
export const items = (ids: ReadonlyArray<string>): Match => ({ _tag: "Items", ids })
/** Lines of these variants, written `"item:variant"`. */
export const variants = (ids: ReadonlyArray<string>): Match => ({ _tag: "Variants", ids })
/** Lines in any of these categories (`item.categories`). */
export const categories = (ids: ReadonlyArray<string>): Match => ({ _tag: "Categories", ids })
/** Lines with any of these tags. */
export const tags = (ids: ReadonlyArray<string>): Match => ({ _tag: "Tags", ids })
/** At least one matcher matches. */
export const any = (of: ReadonlyArray<Match>): Match => ({ _tag: "Any", of })
/** Every matcher matches. */
export const every = (of: ReadonlyArray<Match>): Match => ({ _tag: "Every", of })
/** The matcher does not match. */
export const not = (match: Match): Match => ({ _tag: "Not", match })

/** What a matcher can see of a line. */
export interface Facts {
  readonly item?: { readonly id: string; readonly variant?: string; readonly categories?: ReadonlyArray<string> } | undefined
  readonly tags?: ReadonlyArray<string> | undefined
}

/** Whether `m` matches a line with these facts. */
export const test = (m: Match, f: Facts): boolean => {
  switch (m._tag) {
    case "All": return true
    case "Items": return f.item !== undefined && m.ids.includes(f.item.id)
    case "Variants": return f.item?.variant !== undefined && m.ids.includes(`${f.item.id}:${f.item.variant}`)
    case "Categories": return (f.item?.categories ?? []).some((c) => m.ids.includes(c))
    case "Tags": return (f.tags ?? []).some((t) => m.ids.includes(t))
    case "Any": return m.of.some((x) => test(x, f))
    case "Every": return m.of.every((x) => test(x, f))
    case "Not": return !test(m.match, f)
  }
}
