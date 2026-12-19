import { expect, test } from "vitest"
import {
  looseSelectionFilter,
  mcpSelectionFilter,
  selectionFilter,
} from "../src/app/resources/selection.ts"

const selection = new Map([
  ["commands/one.md", true],
  ["commands/two.md", true],
  ["commands/three.md", false],
])

test("compact selections choose excludes without changing the source filter", () => {
  const filter = { enabled: true, exclude: ["commands/*"], include: ["skills/**"] }
  expect(selectionFilter(filter, selection, { compact: true })).toEqual({
    enabled: true,
    exclude: ["commands/three.md"],
  })
  expect(filter).toEqual({ enabled: true, exclude: ["commands/*"], include: ["skills/**"] })
})

test("default-off resources always save an explicit include list", () => {
  expect(selectionFilter({ default: false }, selection, { compact: true })).toEqual({
    default: false,
    include: ["commands/one.md", "commands/two.md"],
  })
  expect(selectionFilter({ default: false }, new Map(), { compact: true })).toEqual({
    default: false,
    include: [],
  })
})

test("loose resource edits preserve MCP allowlists and deny rules", () => {
  const filter = {
    include: ["commands/**", "mcp/fixture", "mcp/fixture/tools/get_*"],
    exclude: ["mcp/fixture/tools/get_secret"],
  }
  expect(looseSelectionFilter(filter, selection, filter, true)).toEqual({
    include: ["commands/one.md", "commands/two.md", "mcp/fixture", "mcp/fixture/tools/get_*"],
    exclude: ["commands/three.md", "mcp/fixture/tools/get_secret"],
  })
})

test("loose resource edits preserve implicit user defaults without inventing an allowlist", () => {
  expect(looseSelectionFilter({}, selection, undefined, true)).toEqual({
    exclude: ["commands/three.md"],
  })
})

test("turning a server off preserves undiscovered tool rules and filesystem rules", () => {
  const filter = {
    include: ["commands/**", "mcp/fixture", "mcp/fixture/tools/get_*"],
    exclude: ["commands/private.md", "mcp/fixture/tools/get_secret"],
  }
  expect(
    mcpSelectionFilter(filter, new Set(["mcp/fixture"]), new Map([["mcp/fixture", false]]), {
      servers: ["mcp/fixture"],
      user: true,
    })
  ).toEqual({
    include: ["commands/**", "mcp/fixture/tools/get_*"],
    exclude: ["commands/private.md", "mcp/fixture/tools/get_secret"],
  })
})

test("MCP tool edits take over discovered tool globs but retain other resource rules", () => {
  const filter = {
    include: ["commands/**", "mcp/fixture", "mcp/fixture/tools/*"],
    exclude: ["mcp/fixture/tools/*", "commands/private.md"],
  }
  expect(
    mcpSelectionFilter(
      filter,
      new Set(["mcp/fixture", "mcp/fixture/tools/get", "mcp/fixture/tools/write"]),
      new Map([
        ["mcp/fixture/tools/get", true],
        ["mcp/fixture/tools/write", false],
      ]),
      { servers: ["mcp/fixture"], user: true }
    )
  ).toEqual({
    include: ["commands/**", "mcp/fixture", "mcp/fixture/tools/get"],
    exclude: ["commands/private.md"],
  })
})

test("MCP-only edits preserve the selected filesystem inventory when replacing a broad glob", () => {
  expect(
    mcpSelectionFilter(
      { include: ["**"] },
      new Set(["commands/review.md", "mcp/fixture"]),
      new Map([["mcp/fixture", false]]),
      { servers: ["mcp/fixture"], user: true }
    )
  ).toEqual({ include: ["commands/review.md"], exclude: [] })
})
