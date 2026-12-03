import type { Pkg } from "./utils.ts"

import { execFile } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { join, relative, resolve } from "pathe"

const exec = promisify(execFile)

export function defaultImportSpecifier(pkg: Pick<Pkg, "name" | "exports">): string | undefined {
  const keys = Object.keys(pkg.exports)
  const key = keys.includes(".")
    ? "."
    : keys.find((candidate) => candidate !== "./package.json" && !candidate.startsWith("./zaly"))
  if (!key) return undefined
  return key === "." ? pkg.name : pkg.name + key.slice(1)
}

export type ImportGraphEdge = {
  from: string
  to: string
  specifier: string
  resolveMs: number
}

export type ImportGraphModule = {
  url: string
  format?: string
  loadMs: number
  bytes: number
}

export type ImportGraph = {
  specifier: string
  cwd: string
  elapsedMs: number
  edges: ImportGraphEdge[]
  modules: ImportGraphModule[]
  error?: string
}

function label(url: string, cwd: string): string {
  return url.startsWith("file:") ? relative(cwd, fileURLToPath(url)) : url
}

export function formatImportGraph(graph: ImportGraph): string {
  const modules = new Map(graph.modules.map((mod) => [mod.url, mod]))
  const children = new Map<string, ImportGraphEdge[]>()
  const seenEdges = new Set<string>()
  for (const edge of graph.edges) {
    const key = JSON.stringify([edge.from, edge.to, edge.specifier])
    if (seenEdges.has(key)) continue
    seenEdges.add(key)
    const siblings = children.get(edge.from) ?? []
    siblings.push(edge)
    children.set(edge.from, siblings)
  }
  const lines = [
    `Cold Node import: ${graph.specifier}`,
    `${graph.elapsedMs.toFixed(2)} ms instrumented import wall time · ${modules.size} loaded modules · ${seenEdges.size} edges`,
    "Hook timings measure resolution/source loading, NOT parsing, evaluation, or inclusive dependency cost.",
    "↩ = already expanded; all importer edges remain in the JSON/DOT reports.",
    "",
  ]
  const expanded = new Set<string>()
  const visit = (parent: string, prefix: string) => {
    const edges = children.get(parent) ?? []
    for (const [i, edge] of edges.entries()) {
      const last = i === edges.length - 1
      const mod = modules.get(edge.to)
      const repeated = expanded.has(edge.to)
      const timing = mod ? ` [${mod.loadMs.toFixed(2)} ms load, ${mod.bytes} B]` : ""
      lines.push(
        `${prefix}${last ? "└─" : "├─"} ${edge.specifier} → ${label(edge.to, graph.cwd)}${timing}${repeated ? " ↩" : ""}`
      )
      if (repeated) continue
      expanded.add(edge.to)
      visit(edge.to, prefix + (last ? "   " : "│  "))
    }
  }
  visit("<entry>", "")
  lines.push("", "Slowest source loads (not evaluation):")
  for (const mod of graph.modules.toSorted((a, b) => b.loadMs - a.loadMs).slice(0, 10)) {
    lines.push(
      `  ${mod.loadMs.toFixed(2).padStart(8)} ms  ${String(mod.bytes).padStart(8)} B  ${label(mod.url, graph.cwd)}`
    )
  }
  if (graph.error) lines.push("", "Import failed:", graph.error)
  return `${lines.join("\n")}\n`
}

export function importGraphDot(graph: ImportGraph): string {
  const urls = [...new Set(["<entry>", ...graph.edges.flatMap((edge) => [edge.from, edge.to])])]
  const ids = new Map(urls.map((url, i) => [url, `n${i}`]))
  const lines = ["digraph imports {", "  rankdir=LR;", "  node [shape=box];"]
  for (const url of urls)
    lines.push(`  ${ids.get(url)} [label=${JSON.stringify(label(url, graph.cwd))}];`)
  const seen = new Set<string>()
  for (const edge of graph.edges) {
    const line = `  ${ids.get(edge.from)} -> ${ids.get(edge.to)} [label=${JSON.stringify(edge.specifier)}];`
    if (!seen.has(line)) lines.push(line)
    seen.add(line)
  }
  return [...lines, "}", ""].join("\n")
}

export async function runImportGraph(
  specifier: string,
  opts: { cwd: string; output?: string }
): Promise<void> {
  const dir = opts.output ? resolve(opts.output) : mkdtempSync(join(tmpdir(), "zaly-import-graph-"))
  mkdirSync(dir, { recursive: true })
  const json = join(dir, "graph.json")
  let failure: unknown
  try {
    await exec(
      "node",
      [fileURLToPath(new URL("import-graph-runner.ts", import.meta.url)), specifier, json],
      {
        cwd: opts.cwd,
        maxBuffer: 10 * 1024 * 1024,
      }
    )
  } catch (error) {
    failure = error
  }
  if (!existsSync(json)) throw failure ?? new Error("Node did not produce an import graph")
  const graph = JSON.parse(readFileSync(json, "utf8")) as ImportGraph
  const text = formatImportGraph(graph)
  writeFileSync(join(dir, "graph.txt"), text)
  writeFileSync(join(dir, "graph.dot"), importGraphDot(graph))
  process.stdout.write(text)
  process.stdout.write(`\nReports: ${dir}/graph.{json,txt,dot}\n`)
  if (failure) throw failure
}
