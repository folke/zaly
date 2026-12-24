import type { ClipboardContent } from "../../src/input/clipboard.ts"

import { expect, test, vi } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { clipboard } from "../../src/input/clipboard.ts"
import {
  configureEditing,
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
