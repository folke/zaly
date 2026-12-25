import type { ClipboardContent } from "../../src/input/clipboard.ts"

import { expect, test, vi } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { clipboard } from "../../src/input/clipboard.ts"
import {
  configureEditing,
  insertNewline,
  insertTab,
  prepareOpenLine,
  pasteText,
  prepareAttachment,
  preparePaste,
  readClipboard,
} from "../../src/input/edit.ts"
import { BufferView } from "../../src/input/view.ts"

const systemClipboard: { read: () => Promise<ClipboardContent | undefined> } = clipboard
const rangeText = "One line\nTwo lines"

test("paste preparation works on primitives without Input or Vim", () => {
  const buffer = new TextBuffer("")
  const view = new BufferView(buffer)
  const policy = { pasteMaxLines: 1 }
  configureEditing(view, () => policy)
  const prepared = preparePaste(view, rangeText)
  expect(prepared).toMatchObject({
    lines: [[{ type: "object", data: { type: "paste", text: rangeText } }]],
  })
  expect(buffer.text).toBe("")
  pasteText(view, rangeText)
  expect(buffer.objects).toHaveLength(1)
  pasteText(view, rangeText)
  expect(buffer.text).toBe(rangeText)
  expect(buffer.objects).toHaveLength(0)
  policy.pasteMaxLines = 10
  expect(preparePaste(view, rangeText)).toBe(rangeText)
  view.remove()
})

test("editing policy is local to a view and rejected files become paths", () => {
  const a = new BufferView(new TextBuffer(""))
  const b = new BufferView(new TextBuffer(""))
  const attachment = {
    type: "image" as const,
    format: "png" as const,
    path: "/tmp/image.png",
    data: new Uint8Array([1]),
  }
  configureEditing(a, () => ({ canAttach: () => false, pasteMaxLines: 1 }))
  configureEditing(b, () => ({ pasteMaxLines: 10 }))
  expect(prepareAttachment(a, attachment)).toEqual({
    lines: [[{ type: "text", text: attachment.path }]],
  })
  expect(prepareAttachment(b, attachment)).toMatchObject({
    lines: [[{ type: "object", data: attachment }]],
  })
  expect(preparePaste(a, rangeText)).not.toBe(rangeText)
  expect(preparePaste(b, rangeText)).toBe(rangeText)
  a.remove()
  b.remove()
})

test("an old policy disposer cannot remove a newer policy", () => {
  const view = new BufferView(new TextBuffer(""))
  const old = configureEditing(view, () => ({ pasteMaxLines: 1 }))
  const current = configureEditing(view, () => ({ pasteMaxLines: 10 }))
  old()
  expect(preparePaste(view, rangeText)).toBe(rangeText)
  current()
  expect(preparePaste(view, rangeText)).toBe(rangeText)
  view.remove()
  expect(() => configureEditing(view, () => ({}))).toThrow("View has been removed")
})

test("a clipboard read retains its explicit view rather than a later target", async () => {
  const a = new BufferView(new TextBuffer(""))
  const b = new BufferView(new TextBuffer(""))
  configureEditing(a, () => ({ pasteMaxLines: 1 }))
  configureEditing(b, () => ({ pasteMaxLines: 10 }))
  const pending = Promise.withResolvers<{ kind: "text"; text: string }>()
  const spy = vi
    .spyOn(systemClipboard, "read")
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ kind: "text", text: rangeText })
  try {
    const first = readClipboard(a)
    const second = readClipboard(b)
    pending.resolve({ kind: "text", text: rangeText })
    expect(await first).toMatchObject({ lines: [[{ type: "object", data: { type: "paste" } }]] })
    expect(await second).toBe(rangeText)
    expect(a.buffer.text).toBe("")
    expect(b.buffer.text).toBe("")
  } finally {
    spy.mockRestore()
    a.remove()
    b.remove()
  }
})

test("disposal cancels clipboard preparation before it can return a fragment", async () => {
  const view = new BufferView(new TextBuffer(""))
  const pending = Promise.withResolvers<{ kind: "text"; text: string }>()
  const spy = vi.spyOn(systemClipboard, "read").mockReturnValue(pending.promise)
  try {
    const result = readClipboard(view)
    view.remove()
    pending.resolve({ kind: "text", text: rangeText })
    expect(await result).toBeUndefined()
  } finally {
    spy.mockRestore()
    view.remove()
  }
})

test.each([
  ["abc", 3, 4, "abc "],
  ["😀x", 3, 4, "😀x "],
  ["éx", 3, 4, "éx  "],
  ["abcdef", 6, 4, "abcdef  "],
  ["\tx", 2, 4, "\tx   "],
] as const)(
  "Tab after %s reaches the next logical cell tab stop",
  (text, cursor, tabWidth, expected) => {
    const buffer = new TextBuffer({ cursor, text })
    const view = new BufferView(buffer, { tabWidth, width: 2, wrap: "char" })
    insertTab(view)
    expect(buffer.text).toBe(expected)
    buffer.undo()
    expect(buffer.text).toBe(text)
    view.remove()
    buffer.remove()
  }
)

test("Tab honors live expansion and replaces selection based on its start", () => {
  const buffer = new TextBuffer({ cursor: 5, text: "abcdef" })
  let expandTab = true
  const view = new BufferView(buffer, {
    get expandTab() {
      return expandTab
    },
    tabWidth: 4,
  })
  buffer.select(1, 5, 5)
  insertTab(view)
  expect(buffer.text).toBe("a   f")
  expandTab = false
  insertTab(view)
  expect(buffer.text).toBe("a   \tf")
  view.remove()
  buffer.remove()
})

test("newline uses effective autoindent without converting the copied whitespace", () => {
  const buffer = new TextBuffer({ cursor: 7, text: "\t  word" })
  let autoIndent = true
  const view = new BufferView(buffer, {
    get autoIndent() {
      return autoIndent
    },
    expandTab: true,
  })
  insertNewline(view)
  expect(buffer.text).toBe("\t  word\n\t  ")
  autoIndent = false
  insertNewline(view)
  expect(buffer.text).toBe("\t  word\n\t  \n")
  view.remove()
  buffer.remove()
})

test("newline replacement takes indentation from the low selection endpoint", () => {
  const buffer = new TextBuffer("  first\n\tsecond")
  const view = new BufferView(buffer)
  buffer.select(1, 10, 10)
  insertNewline(view)
  expect(buffer.text).toBe(" \n econd")
  view.remove()
  buffer.remove()
})

test.each([true, false])(
  "open-line plans use autoIndent=%s and leave editing to the caller",
  (autoIndent) => {
    const buffer = new TextBuffer({ cursor: 0, text: "\t  word\nnext" })
    const view = new BufferView(buffer, { autoIndent })
    const indent = autoIndent ? "\t  " : ""
    const below = prepareOpenLine(view, true)
    expect(below).toEqual({
      insert: { position: { column: 7, line: 0 }, text: `\n${indent}` },
      position: { column: indent.length, line: 1 },
    })
    const above = prepareOpenLine(view, false)
    expect(above).toEqual({
      insert: { position: { column: 0, line: 0 }, text: `${indent}\n` },
      position: { column: indent.length, line: 0 },
    })
    expect(buffer.text).toBe("\t  word\nnext")
    view.remove()
    buffer.remove()
  }
)

test("Tab measures rendered object labels but never edits their identity or payload", () => {
  const data = { type: "image", text: "not text" }
  const buffer = new TextBuffer("")
  buffer.insertObject(data)
  const original = buffer.objects[0].object
  const view = new BufferView(buffer, { objectText: () => "😀x", tabWidth: 4 })
  insertTab(view)
  expect(buffer.text).toBe("\uFFFC ")
  expect(buffer.objects[0].object).toEqual(original)
  expect(buffer.objects[0].object.data).toBe(data)
  view.remove()
  buffer.remove()
})

test("a literal multiline paste does not acquire autoindent", () => {
  const buffer = new TextBuffer({ cursor: 5, text: "  one" })
  const view = new BufferView(buffer, { autoIndent: true })
  configureEditing(view, () => ({ pasteMaxLines: 100 }))
  pasteText(view, "\n  two\nthree")
  expect(buffer.text).toBe("  one\n  two\nthree")
  view.remove()
  buffer.remove()
})
