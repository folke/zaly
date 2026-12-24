// Generate the checked-in Vim oracle with the installed Neovim, never during ordinary tests.
import type { NeovimFixture, NeovimState } from "../test/vim/fixtures/neovim-cases.ts"

import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { format } from "oxfmt"
import { vimKeys } from "../src/vim/core/keys.ts"
import { neovimCases } from "../test/vim/fixtures/neovim-cases.ts"

type Position = [number, number]
type RawState = {
  lines: string[]
  cursor: Position
  mode: "n" | "v" | "V" | "\u0016" | "i" | "R"
  selection: {
    anchor: Position
    head: Position
    linewise: boolean
    last?: Position
    block?: { left: number; right: number }
  } | null
  viewport: NeovimState["viewport"] | null
  registers: NeovimState["registers"]
}

const registers = ['"', "a"]
const output = fileURLToPath(new URL("../test/vim/fixtures/neovim.json", import.meta.url))
const script = fileURLToPath(new URL("neovim-fixtures.lua", import.meta.url))
const nvim = process.env.NVIM_BIN ?? "nvim"
const check = process.argv.includes("--check")
if (process.argv.slice(2).some((arg) => arg !== "--check"))
  throw new Error("Usage: bun packages/tui/scripts/neovim-fixtures.ts [--check]")
if (new Set(neovimCases.map((c) => c.name)).size !== neovimCases.length)
  throw new Error("Neovim case names must be unique")
for (const c of neovimCases) for (const keys of c.keys) vimKeys(keys)

function bytePosition(text: string, cursor: number): Position {
  const prefix = text.slice(0, cursor).split("\n")
  return [prefix.length, Buffer.byteLength(prefix.at(-1)!)]
}

function offset(lines: string[], [row, column]: Position): number {
  const prefix = lines.slice(0, row - 1).reduce((sum, line) => sum + line.length + 1, 0)
  return (
    prefix +
    Buffer.from(lines[row - 1]!)
      .subarray(0, column)
      .toString("utf8").length
  )
}

function normalize(state: RawState): NeovimState {
  const text = state.lines.join("\n")
  let selection: NeovimState["selection"]
  if (state.selection && !state.selection.block) {
    const s = state.selection
    const a = offset(state.lines, s.anchor)
    const h = offset(state.lines, s.head)
    const backward = a > h
    let start: number
    let end: number
    if (s.linewise) {
      const first = Math.min(s.anchor[0], s.head[0])
      const last = Math.max(s.anchor[0], s.head[0])
      start = offset(state.lines, [first, 0])
      end = last < state.lines.length ? offset(state.lines, [last + 1, 0]) : text.length
    } else {
      start = Math.min(a, h)
      end = offset(state.lines, s.last!)
    }
    selection = backward ? { anchor: end, head: start } : { anchor: start, head: end }
  }
  return {
    text,
    cursor: offset(state.lines, state.cursor),
    mode: (
      {
        n: "normal",
        v: "visual",
        V: "visual",
        "\u0016": "visual-block",
        i: "insert",
        R: "replace",
      } as const
    )[state.mode],
    ...(selection ? { selection } : {}),
    ...(state.selection?.block
      ? {
          block: {
            anchor: offset(state.lines, state.selection.anchor),
            head: offset(state.lines, state.selection.head),
            left: state.selection.block.left,
            right: state.selection.block.right,
          },
        }
      : {}),
    ...(state.viewport
      ? {
          viewport: {
            top: state.viewport.top,
            width: state.viewport.width,
            height: state.viewport.height,
          },
        }
      : {}),
    registers: Object.fromEntries(
      registers.map((name) => {
        const value = state.registers[name]!
        return [
          name,
          {
            text: value.text,
            linewise: value.linewise,
            ...(value.blockwise !== undefined ? { blockwise: value.blockwise } : {}),
          },
        ]
      })
    ),
  }
}

const dir = mkdtempSync(join(tmpdir(), "zaly-neovim-fixtures-"))
try {
  const result = join(dir, "results.json")
  const request = {
    output: result,
    registers,
    cases: neovimCases.map((c) => ({
      ...c,
      lines: c.text.split("\n"),
      cursor: bytePosition(c.text, c.cursor),
    })),
  }
  try {
    execFileSync(
      nvim,
      ["--clean", "--headless", "-i", "NONE", "-n", "-c", `lua dofile(${JSON.stringify(script)})`],
      {
        input: JSON.stringify(request),
        timeout: 30_000,
        stdio: ["pipe", "pipe", "pipe"],
      }
    )
  } catch (error) {
    const progress = `${result}.progress`
    const last = existsSync(progress) ? readFileSync(progress, "utf8").trim() : "startup"
    throw new Error(`Neovim failed at ${last}`, { cause: error })
  }
  const raw = JSON.parse(readFileSync(result, "utf8")) as {
    neovim: NeovimFixture["neovim"]
    cases: Record<string, RawState[]>
  }
  const fixture: NeovimFixture = {
    neovim: {
      version: execFileSync(nvim, ["--version"], { encoding: "utf8", timeout: 5000 }).split(
        "\n"
      )[0]!,
      mappings: Object.fromEntries(
        Object.entries(raw.neovim.mappings).toSorted(([a], [b]) => a.localeCompare(b))
      ),
      options: Object.fromEntries(
        Object.entries(raw.neovim.options).toSorted(([a], [b]) => a.localeCompare(b))
      ),
    },
    cases: Object.fromEntries(
      neovimCases.map((c) => [
        c.name,
        {
          input: {
            text: c.text,
            cursor: c.cursor,
            keys: c.keys,
            ...(c.options ? { options: c.options } : {}),
            ...(c.seed ? { seed: c.seed } : {}),
            ...(c.layout ? { layout: c.layout } : {}),
          },
          states: raw.cases[c.name]!.map(normalize),
        },
      ])
    ),
  }
  const formatted = await format(output, JSON.stringify(fixture), { printWidth: 100 })
  if (formatted.errors.length) throw new Error(JSON.stringify(formatted.errors))
  const serialized = formatted.code
  if (check) {
    if (readFileSync(output, "utf8") !== serialized)
      throw new Error(
        "Neovim fixtures differ. Regenerate and review the diff before updating the baseline."
      )
  } else writeFileSync(output, serialized)
  console.log(
    `${check ? "Verified" : "Generated"} ${neovimCases.length} cases with ${fixture.neovim.version}`
  )
} finally {
  rmSync(dir, { force: true, recursive: true })
}
