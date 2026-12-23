import { expect, test } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import {
  bufferLines,
  documentText,
  joinFragments,
  sliceFragment,
  textFragment,
} from "../../src/input/document.ts"
import { BufferView } from "../../src/input/view.ts"

const plain = (text: string) =>
  text.split("\n").map((part) => (part ? [{ text: part, type: "text" }] : []))

test("lines normalize text runs, embedded newlines, and empty documents", () => {
  const lines = bufferLines([
    [
      { text: "a", type: "text" },
      { text: "b\nc", type: "text" },
      { text: "", type: "text" },
    ],
  ])
  expect(lines).toEqual(plain("ab\nc"))
  expect(bufferLines([])).toEqual([[]])
  expect(Object.isFrozen(lines)).toBe(true)
  expect(Object.isFrozen(lines[0])).toBe(true)
  expect(Object.isFrozen(lines[0][0])).toBe(true)
})

test.each([
  [0, 0],
  [0, 4],
  [3, 4],
  [4, 7],
  [2, 6],
  [0, 9],
  [7, 9],
])("fragments splice logical range %j", (start, end) => {
  const text = "abc\ndef\nX"
  const fragment = textFragment(text)
  expect(documentText(sliceFragment(fragment.lines, start, end).lines)).toBe(text.slice(start, end))
  const joined = joinFragments(
    sliceFragment(fragment.lines, 0, start),
    textFragment("NEW\n"),
    sliceFragment(fragment.lines, end, text.length)
  )
  expect(documentText(joined.lines)).toBe(`${text.slice(0, start)}NEW\n${text.slice(end)}`)
})

test("an inline object is one document unit, not its label", () => {
  const b = new TextBuffer<{ label: string }>("ab")
  b.cursor = 1
  const object = b.insertObject({ label: "a very long attachment label" })
  expect(b.lines).toEqual([[{ text: "a", type: "text" }, object, { text: "b", type: "text" }]])
  expect(b.text).toBe("a\uFFFCb")
  expect(b.length).toBe(3)
  expect(b.toText((part) => part.data.label)).toBe("aa very long attachment labelb")
  b.cursor = 1
  b.moveRight()
  expect(b.cursor).toBe(2)
  b.deleteBack()
  expect(b.text).toBe("ab")
  b.undo()
  expect(b.objects[0].object).toBe(object)
})

test("object boundaries remain atomic beside combining marks", () => {
  const b = new TextBuffer<string>()
  b.insertObject("image")
  b.insert("\u0301x")
  b.cursor = 0
  b.moveRight()
  expect(b.cursor).toBe(1)
  b.moveRight()
  expect(b.cursor).toBe(2)
  b.deleteBack()
  expect(b.text).toBe("\uFFFCx")
  expect(b.objects).toHaveLength(1)
})

test("putting a rich fragment assigns fresh identities without copying opaque data", () => {
  const payload = { bytes: new Uint8Array([1, 2, 3]) }
  const b = new TextBuffer<typeof payload>()
  const first = b.insertObject(payload)
  const fragment = b.extract()
  b.insertFragment(fragment)
  expect(b.objects.map(({ object }) => object.id)).toEqual([first.id, first.id + 1])
  expect(b.objects[1].object.data).toBe(payload)
  b.undo()
  expect(b.objects).toHaveLength(1)
  b.redo()
  expect(b.objects).toHaveLength(2)
})

test("object labels cannot create attachments when inserted as ordinary text", () => {
  const b = new TextBuffer<{ label: string }>()
  b.insertObject({ label: "[Image #1]" })
  b.insert("[Image #1]")
  expect(b.objects).toHaveLength(1)
  expect(b.length).toBe(11)
})

test("view maps cells inside object labels back to the same atomic document position", () => {
  const b = new TextBuffer<{ label: string }>("ab")
  b.cursor = 1
  b.insertObject({ label: "[image]" })
  const view = new BufferView(b, { objectText: (part) => part.data.label, width: 40 })
  expect(view.render()).toEqual(["a[image]b"])
  expect(view.point(2)).toEqual({ column: 8, row: 0 })
  expect(view.position({ column: 4, row: 0 })).toBe(1)
  expect(view.position({ column: 8, row: 0 })).toBe(2)
  expect(view.selection(1, 2)).toEqual([{ empty: false, from: 1, row: 0, to: 8 }])
})

test("zero-width insertion inside a surrogate pair snaps without deleting the grapheme", () => {
  const b = new TextBuffer("a😀b")
  b.replaceRange(2, 2, "X")
  expect(b.text).toBe("aX😀b")
  b.undo()
  expect(b.text).toBe("a😀b")
})

test("external document edits retain identities and clone duplicated references", () => {
  const b = new TextBuffer<{ file: string }>()
  b.insertObject({ file: "one" })
  const fragment = b.extract()
  b.editDocument(joinFragments(fragment, fragment))
  expect(b.objects.map(({ object }) => object.id)).toEqual([1, 2])
  b.undo()
  expect(b.objects).toHaveLength(1)
})

test("object-label tabs use the same cell layout as surrounding text", () => {
  const b = new TextBuffer<string>("中")
  b.insertObject("image")
  const view = new BufferView(b, { objectText: () => "\tx\t", width: 40 })
  expect(view.point(2)).toEqual({ column: 8, row: 0 })
  expect(view.render()).toEqual(["中  x   "])
})

test("remove aborts primitive signals once and leaves snapshots readable", () => {
  const b = new TextBuffer("kept")
  const view = new BufferView(b)
  let removed = 0
  b.signal.addEventListener("abort", () => {
    expect(b.signal.aborted).toBe(true)
    removed++
  })
  b.remove()
  b.remove()
  expect(removed).toBe(1)
  expect(view.signal.aborted).toBe(true)
  expect(b.text).toBe("kept")
  expect(() => b.insert("bad")).toThrow("removed")
  expect(() => new BufferView(b)).toThrow("removed")
})

test("plain text range edits and undo agree with string splicing", () => {
  const b = new TextBuffer("alpha\nbeta\n")
  const values = [b.text]
  for (let i = 0; i < 40; i++) {
    const start = (i * 7) % (b.length + 1)
    const end = Math.min(b.length, start + (i % 4))
    const inserted = i % 3 ? String(i) : "\n"
    const expected = b.text.slice(0, start) + inserted + b.text.slice(end)
    b.replaceRange(start, end, inserted)
    expect(b.text).toBe(expected)
    if (expected !== values.at(-1)) values.push(expected)
  }
  for (let i = values.length - 2; i >= 0; i--) {
    b.undo()
    expect(b.text).toBe(values[i])
  }
})
