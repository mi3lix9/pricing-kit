/**
 * Smoke test on Cloudflare's runtime: bundles `scripts/smoke/workerd-worker.ts` (which imports `dist/`)
 * and runs it in real workerd through Miniflare, without `nodejs_compat`, so no Node APIs are available.
 *
 *   bun run build && bun scripts/smoke-workerd.ts
 */
import { Miniflare } from "miniflare"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const built = await Bun.build({
  entrypoints: [join(root, "scripts/smoke/workerd-worker.ts")],
  target: "browser",
  format: "esm",
  conditions: ["workerd", "worker", "browser"]
})
if (!built.success) throw new AggregateError(built.logs, "bundling the smoke Worker failed")
const script = await built.outputs[0]!.text()

const mf = new Miniflare({ modules: [{ type: "ESModule", path: "worker.mjs", contents: script }], compatibilityDate: "2026-06-01" })
try {
  const response = await mf.dispatchFetch("http://smoke/")
  const text = await response.text()
  if (!response.ok) throw new Error(`Worker answered ${response.status}: ${text.slice(0, 800)}`)
  const results = JSON.parse(text) as Array<[string, string]>
  for (const [name, result] of results) console.log(`${result.startsWith("ok") ? "✓" : "✗"} ${name}: ${result}`)

  const expect: Record<string, (r: string) => boolean> = {
    effect: (r) => r === "ok 2800",
    promise: (r) => r === "ok 2800",
    "promise.error": (r) => r === "ok InvalidInput",
    engine: (r) => r === "ok 2800"
  }
  const failed = Object.entries(expect).filter(([name, ok]) => !ok(results.find(([n]) => n === name)?.[1] ?? "missing"))
  if (failed.length > 0) throw new Error(`workerd smoke failed: ${failed.map(([n]) => n).join(", ")}`)
  console.log("workerd smoke ok")
} finally {
  await mf.dispose()
}
