import type { VimContext } from "../../src/input/vim/types.ts"

import { expect, test, vi } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { replaceCharacters } from "../../src/input/vim/change.ts"
import { Vim } from "../../src/input/vim/vim.ts"

function context(buffer: TextBuffer, count = 1): VimContext {
  const vim = new Vim()
  return {
    vim,
    api: vim.api,
    buf: buffer,
    view: new BufferView(buffer),
    count,
    cursor: buffer.positionAt(buffer.cursor),
    offset: buffer.cursor,
    explicitCount: count !== 1,
    linewise: false,
    mode: "normal",
    yank: vi.fn(),
  }
}

test("replacement recipes describe counts and payloads, not keys or source offsets", () => {
  const a = new TextBuffer({ text: "abcdef", cursor: 1 })
  const change = replaceCharacters(context(a, 3), "😀")
  expect(change).toEqual({
    kind: "replace",
    character: "😀",
    target: { kind: "characters", count: 3 },
  })
  expect(a.text).toBe("a😀😀😀ef")
  const b = new TextBuffer({ text: "123456", cursor: 2 })
  const count = change?.target.kind === "characters" ? change.target.count : 0
  replaceCharacters(context(b, count), change!.character)
  expect(b.text).toBe("12😀😀😀6")
  a.remove()
  b.remove()
})

test("replacement recipes retain relative Visual dimensions", () => {
  const buffer = new TextBuffer({ text: "one\ntwo\nthree" })
  buffer.select(1, 6, 5)
  const ctx = context(buffer)
  ctx.mode = "visual"
  const change = replaceCharacters(ctx, "X", 1)
  expect(change).toEqual({
    kind: "replace",
    character: "X",
    target: { kind: "visual", linewise: false, rows: 2, columns: 2 },
  })
  expect(buffer.text).toBe("oXX\nXXo\nthree")
  expect(ctx.yank).not.toHaveBeenCalled()
  buffer.remove()
})

test("failed replacement returns no recipe and leaves the document intact", () => {
  const buffer = new TextBuffer({ text: "ab\ncd", cursor: 1 })
  const ctx = context(buffer, 2)
  expect(replaceCharacters(ctx, "X")).toBeUndefined()
  expect(buffer.text).toBe("ab\ncd")
  expect(buffer.cursor).toBe(1)
  expect(ctx.yank).not.toHaveBeenCalled()
  buffer.remove()
})
