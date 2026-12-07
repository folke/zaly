import type { ImportGraph, ImportGraphEdge, ImportGraphModule } from "./import-graph.ts"

import { statSync, writeFileSync } from "node:fs"
import { registerHooks } from "node:module"
// oxlint-disable-next-line no-restricted-imports -- Do not preload application dependencies before tracing.
import { isAbsolute, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const [specifier, output] = process.argv.slice(2)
if (!specifier || !output) throw new Error("Expected an import specifier and report path")

const root = pathToFileURL(`${process.cwd()}/.zaly-import-graph.mjs`).href
const entry = "zaly:import-graph-entry"
function entrySpecifier(target: string): string {
  const path = resolve(target)
  if (
    isAbsolute(target) ||
    target.startsWith("./") ||
    target.startsWith("../") ||
    statSync(path, { throwIfNoEntry: false })?.isFile()
  )
    return pathToFileURL(path).href
  return target
}

const edges: ImportGraphEdge[] = []
const modules = new Map<string, ImportGraphModule>()
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const start = performance.now()
    const loaded = nextLoad(url, context)
    const loadMs = performance.now() - start
    const source = loaded.source
    modules.set(url, {
      bytes: typeof source === "string" ? Buffer.byteLength(source) : (source?.byteLength ?? 0),
      format: loaded.format ?? undefined,
      loadMs,
      url,
    })
    return loaded
  },
  resolve(id, context, nextResolve) {
    const isEntry = id === entry
    const start = performance.now()
    const resolved = nextResolve(
      isEntry ? entrySpecifier(specifier) : id,
      isEntry ? { ...context, parentURL: root } : context
    )
    edges.push({
      from: isEntry ? "<entry>" : (context.parentURL ?? "<entry>"),
      resolveMs: performance.now() - start,
      specifier: isEntry ? specifier : id,
      to: resolved.url,
    })
    return resolved
  },
})

const start = performance.now()
let failure: string | undefined
try {
  await import(entry)
} catch (error) {
  failure = error instanceof Error ? (error.stack ?? error.message) : String(error)
  process.exitCode = 1
} finally {
  const elapsedMs = performance.now() - start
  hooks.deregister()
  const graph: ImportGraph = {
    cwd: process.cwd(),
    edges,
    elapsedMs,
    error: failure,
    modules: [...modules.values()],
    specifier,
  }
  writeFileSync(output, `${JSON.stringify(graph, undefined, 2)}\n`)
}
