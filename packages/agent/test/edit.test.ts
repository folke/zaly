import type { ToolContext } from "@zaly/ai"
import type { EditToolMeta } from "../src/tools/edit.ts"

import { applyPatch } from "diff"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, beforeEach, expect, test } from "vitest"
import { editTool } from "../src/tools/edit.ts"

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zaly-edit-test-"))
  path = join(dir, "file.txt")
})
afterEach(() => rmSync(dir, { force: true, recursive: true }))

async function edit(edits: Parameters<typeof editTool.call>[0]["edits"]) {
  const params = await editTool.validator.validateParams({ edits, path })
  const ret = await editTool.call(params, {})
  return ret.result
}

test.each(["\n", "\r\n"])(
  "stores a reversible patch for a small edit in a larger %j file",
  async (eol) => {
    const original = Array.from({ length: 100 }, (_, i) => `line ${i}`).join(eol) + eol
    const modified = original.replace("line 50", "changed 😀")
    writeFileSync(path, original)
    const ctx: ToolContext<EditToolMeta> = {}
    await editTool.call({ path, edits: [{ oldText: "line 50", newText: "changed 😀" }] }, ctx)
    const meta = ctx.meta
    if (!meta) throw new Error("expected edit metadata")
    expect(meta.original).toBe(original)
    expect(meta.content).toBeUndefined()
    expect(meta.patch).toBeTypeOf("string")
    expect(applyPatch(original, meta.patch!, { autoConvertLineEndings: false })).toBe(modified)
    expect(readFileSync(path, "utf8")).toBe(modified)
  }
)

test("keeps full content when a whole-file replacement is smaller than its patch", async () => {
  writeFileSync(path, "before")
  const ctx: ToolContext<EditToolMeta> = {}
  await editTool.call({ path, edits: [{ oldText: "before", newText: "after" }] }, ctx)
  expect(ctx.meta).toMatchObject({ original: "before", content: "after" })
  expect(ctx.meta?.patch).toBeUndefined()
})

test("patch-backed edit metadata survives JSON serialization exactly", async () => {
  const original = `${"unchanged\n".repeat(100)}last line`
  writeFileSync(path, original)
  const ctx: ToolContext<EditToolMeta> = {}
  await editTool.call({ path, edits: [{ oldText: "last line", newText: "last line\n" }] }, ctx)
  const serialized = JSON.stringify(ctx.meta)
  const meta = JSON.parse(serialized) as EditToolMeta
  expect(meta.patch).toBeTypeOf("string")
  expect(applyPatch(meta.original, meta.patch!, { autoConvertLineEndings: false })).toBe(
    `${original}\n`
  )
})

test("requires a non-empty edits array", async () => {
  await expect(editTool.validator.validateParams({ edits: [], path })).rejects.toThrow()
  await expect(
    editTool.validator.validateParams({ newText: "after", oldText: "before", path })
  ).rejects.toThrow()
})

test("applies a single replacement from the edits array", async () => {
  writeFileSync(path, "before\n")
  const result = await edit([{ newText: "after", oldText: "before" }])
  expect(readFileSync(path, "utf8")).toBe("after\n")
  expect(result).toEqual({ bytes: 6, edits: 1, lines: 1, ok: true, path })
})

test("resolves all replacements against the original file", async () => {
  writeFileSync(path, "one two\n")
  const result = await edit([
    { newText: "two", oldText: "one" },
    { newText: "three", oldText: "two" },
  ])
  expect(readFileSync(path, "utf8")).toBe("two three\n")
  expect(result).toMatchObject({ edits: 2 })
})

test("a failed replacement leaves the file untouched and reports its array index", async () => {
  writeFileSync(path, "one two\n")
  await expect(
    edit([
      { newText: "changed", oldText: "one" },
      { newText: "changed", oldText: "missing" },
    ])
  ).rejects.toMatchObject({ code: "NOT_FOUND", data: { editIndex: 1 } })
  expect(readFileSync(path, "utf8")).toBe("one two\n")
})

test("overlapping edits leave the file untouched", async () => {
  writeFileSync(path, "one two\n")
  await expect(
    edit([
      { newText: "changed", oldText: "one two" },
      { newText: "changed", oldText: "two" },
    ])
  ).rejects.toMatchObject({ code: "OVERLAP" })
  expect(readFileSync(path, "utf8")).toBe("one two\n")
})

test("multi exact edits replace non-overlapping matches and keep replacement text literal", async () => {
  writeFileSync(path, "aaa\nkeep\naa\n")
  const result = await edit([{ multi: true, newText: "$&", oldText: "aa" }])
  expect(readFileSync(path, "utf8")).toBe("$&a\nkeep\n$&\n")
  expect(result).toMatchObject({
    changedRanges: [
      { limit: 1, offset: 1 },
      { limit: 1, offset: 3 },
    ],
    matchCounts: [2],
  })
})

test("exact edits still require a unique match unless multi is set", async () => {
  writeFileSync(path, "aaa\n")
  await expect(edit([{ newText: "b", oldText: "aa" }])).rejects.toMatchObject({
    code: "NOT_UNIQUE",
    data: { occurrences: 2 },
  })
  expect(readFileSync(path, "utf8")).toBe("aaa\n")
})

test("preserves CRLF line endings", async () => {
  writeFileSync(path, "one\r\ntwo\r\n")
  await edit([{ newText: "three\nfour", oldText: "one\ntwo" }])
  expect(readFileSync(path, "utf8")).toBe("three\r\nfour\r\n")
})

test("mixes exact and multi regex edits against the original and merges adjacent changed lines", async () => {
  writeFileSync(path, "left=1\nright=2\nrename\n")
  const result = await edit([
    { newText: "left=3", oldText: "rename" },
    {
      flags: "m",
      multi: true,
      pattern: String.raw`^(?<key>\w+)=(\d+)$`,
      replacement: "$<key>: $2",
    },
  ])
  expect(readFileSync(path, "utf8")).toBe("left: 1\nright: 2\nleft=3\n")
  expect(result).toMatchObject({
    changedRanges: [{ limit: 3, offset: 1 }],
    matchCounts: [1, 2],
  })
})

test("regex replacements preserve line endings and expand captures literally", async () => {
  writeFileSync(path, "a\r\nb\r\n")
  await edit([{ pattern: String.raw`(a)\r?\n(b)`, replacement: "$2\n$1 $$ $&" }])
  expect(readFileSync(path, "utf8")).toBe("b\r\na $ a\r\nb\r\n")
})

test.each([
  [{ pattern: "x", replacement: "y" }, "NOT_UNIQUE"],
  [{ multi: true, newText: "y", oldText: "missing" }, "NOT_FOUND"],
  [{ multi: true, newText: "y", oldText: " x tail" }, "OVERLAP"],
  [{ multi: true, pattern: "missing", replacement: "y" }, "NOT_FOUND"],
  [{ pattern: "(", replacement: "y" }, "INVALID_PATTERN"],
  [{ flags: "g", pattern: "x", replacement: "y" }, "INVALID_PATTERN_FLAGS"],
  [{ multi: true, pattern: "^", replacement: "y" }, "EMPTY_PATTERN_MATCH"],
  [{ multi: true, pattern: "x|tail", replacement: "y" }, "OVERLAP"],
] as const)("rejects invalid batches without making partial changes (%s)", async (spec, code) => {
  const original = "x x tail\n"
  writeFileSync(path, original)
  await expect(edit([{ newText: "changed", oldText: "tail" }, spec])).rejects.toMatchObject({
    code,
  })
  expect(readFileSync(path, "utf8")).toBe(original)
})

test("reports updated line numbers after earlier insertions and anchors EOF deletions", async () => {
  writeFileSync(path, "first\r\nkeep\r\nkeep\r\nsecond\r\nkeep\r\ntail\r\n")
  const result = await edit([
    { pattern: String.raw`tail\r\n`, replacement: "" },
    { pattern: "second", replacement: "updated" },
    { pattern: "first", replacement: "new\nfirst" },
  ])
  expect(readFileSync(path, "utf8")).toBe("new\r\nfirst\r\nkeep\r\nkeep\r\nupdated\r\nkeep\r\n")
  expect(result).toMatchObject({
    changedRanges: [
      { limit: 2, offset: 1 },
      { limit: 2, offset: 5 },
    ],
    matchCounts: [1, 1, 1],
  })
})

test("reports no ranges for unchanged or empty results", async () => {
  writeFileSync(path, "x\n")
  await expect(edit([{ pattern: "x", replacement: "$&" }])).resolves.toMatchObject({
    changedRanges: [],
    matchCounts: [1],
  })
  await expect(edit([{ pattern: String.raw`x\n`, replacement: "" }])).resolves.toMatchObject({
    changedRanges: [],
    lines: 0,
    matchCounts: [1],
  })
})

test("caps the changed range list and reports how many were omitted", async () => {
  writeFileSync(path, "before\nkeep\n".repeat(25))
  const result = await edit([{ multi: true, pattern: "before", replacement: "after" }])
  expect(result).toMatchObject({
    changedRanges: Array.from({ length: 20 }, (_, i) => ({ limit: 1, offset: i * 2 + 1 })),
    matchCounts: [25],
    omittedRanges: 5,
  })
})
