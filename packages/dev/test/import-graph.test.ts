import type { ImportGraph } from "../src/import-graph.ts"

import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { afterEach, expect, test } from "vitest"
import { defaultImportSpecifier, formatImportGraph, importGraphDot } from "../src/import-graph.ts"

const exec = promisify(execFile)
const runner = fileURLToPath(new URL("../src/import-graph-runner.ts", import.meta.url))
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs.length = 0
})

function fixture(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "zaly-import-graph-test-"))
  dirs.push(dir)
  for (const [name, source] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, source)
  }
  return dir
}

async function collect(dir: string, entry = "./entry.mjs") {
  const output = join(dir, "graph.json")
  const result = await exec("node", [runner, entry, output], { cwd: dir }).catch(
    (error: unknown) => error
  )
  const graph = JSON.parse(readFileSync(output, "utf8")) as ImportGraph
  return { graph, result }
}

test("selects a root export when available, otherwise a non-binary public entry", () => {
  expect(
    defaultImportSpecifier({
      name: "@zaly/agent",
      exports: { ".": { default: "./dist/index.mjs" } },
    })
  ).toBe("@zaly/agent")
  expect(
    defaultImportSpecifier({
      name: "@zaly/cli",
      exports: {
        "./zaly": { default: "./dist/zaly.mjs" },
        "./main": { default: "./dist/main.mjs" },
      },
    })
  ).toBe("@zaly/cli/main")
  expect(
    defaultImportSpecifier({
      name: "@zaly/cli",
      exports: { "./zaly": { default: "./dist/zaly.mjs" } },
    })
  ).toBeUndefined()
})

test("traces a cold graph with shared dependencies, cycles, and CommonJS without loading lazy modules", async () => {
  const dir = fixture({
    "entry.mjs":
      "import './left.mjs'; import './right.mjs'; export const lazy = () => import('./lazy.mjs')",
    "left.mjs": "import './shared.mjs'; import './common.cjs'",
    "right.mjs": "import './shared.mjs'",
    "shared.mjs": "import './left.mjs'; export const value = 1",
    "common.cjs": "module.exports = require('node:path').sep",
    "lazy.mjs": "throw new Error('must not load')",
  })
  const { graph, result } = await collect(dir)
  expect(result).toHaveProperty("stdout")
  expect(graph.error).toBeUndefined()
  expect(graph.elapsedMs).toBeGreaterThan(0)
  const url = (file: string) => pathToFileURL(join(dir, file)).href
  expect(graph.edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ from: "<entry>", specifier: "./entry.mjs", to: url("entry.mjs") }),
      expect.objectContaining({ from: url("left.mjs"), to: url("shared.mjs") }),
      expect.objectContaining({ from: url("right.mjs"), to: url("shared.mjs") }),
      expect.objectContaining({ from: url("shared.mjs"), to: url("left.mjs") }),
      expect.objectContaining({ specifier: "node:path", to: "node:path" }),
    ])
  )
  expect(graph.modules.some((mod) => mod.url === url("lazy.mjs"))).toBe(false)
  expect(graph.modules.find((mod) => mod.url === url("entry.mjs"))?.bytes).toBeGreaterThan(0)
  const text = formatImportGraph(graph)
  expect(text).toContain("↩")
  expect(text).toContain("NOT parsing, evaluation")
  expect(text).toContain("Slowest source loads")
  expect(text.length).toBeLessThan(10_000)
  const dot = importGraphDot(graph)
  expect(dot).toContain("digraph imports")
  expect(dot).toContain('label="./shared.mjs"')
})

test.each(["bare", "relative", "absolute", "url"] as const)(
  "traces TypeScript entry files from %s paths",
  async (form) => {
    const dir = fixture({
      "src/entry #1.ts":
        "import { value } from './dependency.ts'; export const result: number = value",
      "src/dependency.ts": "export const value: number = 42",
    })
    const path = join(dir, "src/entry #1.ts")
    const entry = {
      bare: "src/entry #1.ts",
      relative: "./src/entry #1.ts",
      absolute: path,
      url: pathToFileURL(path).href,
    }[form]
    const { graph, result } = await collect(dir, entry)
    expect(result).toHaveProperty("stdout")
    expect(graph.error).toBeUndefined()
    expect(graph.specifier).toBe(entry)
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: "<entry>",
          specifier: entry,
          to: pathToFileURL(path).href,
        }),
        expect.objectContaining({
          from: pathToFileURL(path).href,
          to: pathToFileURL(join(dir, "src/dependency.ts")).href,
        }),
      ])
    )
  }
)

test("preserves bare package resolution relative to the requested cwd", async () => {
  const dir = fixture({
    "node_modules/@fixture/graph/package.json": JSON.stringify({
      name: "@fixture/graph",
      type: "module",
      exports: "./entry.mjs",
    }),
    "node_modules/@fixture/graph/entry.mjs": "export const value = 42",
  })
  const { graph, result } = await collect(dir, "@fixture/graph")
  expect(result).toHaveProperty("stdout")
  expect(graph.error).toBeUndefined()
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from: "<entry>",
      specifier: "@fixture/graph",
      to: pathToFileURL(join(dir, "node_modules/@fixture/graph/entry.mjs")).href,
    })
  )
})

test("preserves the partial graph and error when evaluation fails", async () => {
  const dir = fixture({
    "entry.mjs": "import './bad.mjs'",
    "bad.mjs": "throw new Error('import graph failure')",
  })
  const { graph, result } = await collect(dir)
  expect(result).toBeInstanceOf(Error)
  expect(graph.error).toContain("import graph failure")
  expect(graph.edges.some((edge) => edge.specifier === "./bad.mjs")).toBe(true)
  expect(formatImportGraph(graph)).toContain("Import failed:")
})

test("reports resolution failures even before the entry loads", async () => {
  const dir = fixture({})
  const { graph, result } = await collect(dir, "missing-graph-package")
  expect(result).toBeInstanceOf(Error)
  expect(graph.error).toContain("missing-graph-package")
  expect(graph.edges).toEqual([])
  expect(formatImportGraph(graph)).toContain("Import failed:")
})
