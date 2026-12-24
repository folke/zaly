import { expect, test } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { adjustVisualRows, visualOffset, visualPoint } from "../../src/vim/editing/visual.ts"

test("Visual points use byte columns and clamp to whole graphemes", () => {
  const buffer = new TextBuffer("a😀e\u0301")
  expect(visualPoint(buffer, 3)).toEqual({ byte: 5, line: 0 })
  expect(visualOffset(buffer, { byte: 3, line: 0 })).toBe(1)
  expect(visualOffset(buffer, { byte: 7, line: 0 })).toBe(3)
  expect(visualOffset(buffer, { byte: 99, line: 0 })).toBe(5)
})

test("Visual byte conversion preserves a literal replacement character", () => {
  const buffer = new TextBuffer("a\uFFFD")
  expect(visualOffset(buffer, { byte: 4, line: 0 })).toBe(2)
})

test("ordinary same-line edits retain Visual byte columns", () => {
  const selection = { anchor: { byte: 2, line: 0 }, head: { byte: 4, line: 0 }, linewise: false }
  expect(adjustVisualRows(selection, "abcdef", "XYabcdef")).toEqual(selection)
})

test("Visual row adjustment shifts following lines and clamps deleted rows", () => {
  const selection = { anchor: { byte: 1, line: 1 }, head: { byte: 2, line: 2 }, linewise: true }
  expect(adjustVisualRows(selection, "one\ntwo\nthree", "new\none\ntwo\nthree")).toEqual({
    anchor: { byte: 1, line: 2 },
    head: { byte: 2, line: 3 },
    linewise: true,
  })
  expect(adjustVisualRows(selection, "one\ntwo\nthree", "one")).toEqual({
    anchor: { byte: 1, line: 1 },
    head: { byte: 2, line: 1 },
    linewise: true,
  })
})
