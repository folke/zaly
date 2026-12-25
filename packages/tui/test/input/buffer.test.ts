import { expect, test } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"

function buffer(value = "", cursor = value.length) {
  return new TextBuffer({ cursor, text: value })
}

test("structured lines are canonical and loading establishes a new undo baseline", () => {
  const b = buffer("ac", 1)
  b.insert("b")
  expect(b.lines).toEqual([[{ type: "text", text: "abc" }]])
  expect(b.cursor).toBe(2)
  b.load("new draft", 3)
  b.undo()
  expect(b.text).toBe("new draft")
  expect(b.cursor).toBe(3)
})

test.each(["😀", "e\u0301", "👩‍💻", "🇰🇷"])(
  "movement and deletion respect %s graphemes",
  (cluster) => {
    const b = buffer(`a${cluster}b`, 1)
    b.moveRight()
    expect(b.cursor).toBe(1 + cluster.length)
    b.moveLeft()
    expect(b.cursor).toBe(1)
    b.deleteForward()
    expect(b.text).toBe("ab")
    b.undo()
    expect(b.text).toBe(`a${cluster}b`)
    expect(b.cursor).toBe(1)
  }
)

test("logical line movement and literal newlines are independent of editing policy", () => {
  const b = buffer("first\n  second", 10)
  b.moveLineStart()
  expect(b.cursor).toBe(6)
  b.moveLineEnd()
  expect(b.cursor).toBe(14)
  b.insertNewline()
  expect(b.text).toBe("first\n  second\n")
  b.undo()
  expect(b.text).toBe("first\n  second")
})

test.each([
  [1, 4],
  [4, 1],
])("typing replaces selection %j and undo restores its direction", (anchor, head) => {
  const b = buffer("hello")
  b.select(anchor, head)
  b.insert("i")
  expect(b.text).toBe("hio")
  expect(b.cursor).toBe(2)
  expect(b.selection).toBeUndefined()
  b.undo()
  expect(b.text).toBe("hello")
  expect(b.selection).toEqual({ anchor, head })
  expect(b.cursor).toBe(head)
  b.redo()
  expect(b.text).toBe("hio")
  expect(b.selection).toBeUndefined()
})

test.each(["deleteBack", "deleteForward", "deleteWordBack"] as const)(
  "%s deletes a selection",
  (method) => {
    const b = buffer("hello")
    b.select(1, 4)
    b[method]()
    expect(b.text).toBe("ho")
    b.undo()
    expect(b.text).toBe("hello")
    expect(b.selection).toEqual({ anchor: 1, head: 4 })
  }
)

test("selection positions clamp and snap to graphemes", () => {
  const b = buffer("a😀b")
  b.select(-10, 2)
  expect(b.selection).toEqual({ anchor: 0, head: 1 })
  b.cursor = 100
  expect(b.cursor).toBe(4)
  expect(b.selection).toBeUndefined()
})

test("nested transactions produce one undo step and new edits clear redo", () => {
  const b = buffer("abc")
  b.transaction(() => {
    b.replaceRange(0, 1, "A")
    b.transaction(() => b.replaceRange(2, 3, "C"))
  })
  expect(b.text).toBe("AbC")
  b.undo()
  expect(b.text).toBe("abc")
  b.redo()
  expect(b.text).toBe("AbC")
  b.undo()
  b.insert("!")
  b.redo()
  expect(b.text).toBe("abc!")
})

test("edits made by a throwing transaction remain undoable", () => {
  const b = buffer("draft")
  expect(() =>
    b.transaction(() => {
      b.insert("!")
      throw new Error("interrupted")
    })
  ).toThrow("interrupted")
  expect(b.text).toBe("draft!")
  b.undo()
  expect(b.text).toBe("draft")
})

test("contiguous typing groups until movement breaks the group", () => {
  const b = buffer()
  b.insert("a", "typing")
  b.insert("b", "typing")
  b.moveLeft()
  b.insert("c", "typing")
  b.undo()
  expect(b.text).toBe("ab")
  b.undo()
  expect(b.text).toBe("")
})

test("inline objects and their identity survive deletion and undo", () => {
  const b = new TextBuffer<{ path: string }>()
  const object = b.insertObject({ path: "file.txt" })
  expect(b.length).toBe(1)
  b.deleteBack()
  expect(b.objects).toEqual([])
  b.undo()
  expect(b.objects[0].object).toBe(object)
  expect(b.objects[0].object.data.path).toBe("file.txt")
  b.undo()
  expect(b.text).toBe("")
  expect(b.objects).toEqual([])
})

test("draft history can be restored independently of submitted-history navigation", () => {
  const b = buffer("draft")
  b.insert("!")
  const draft = b.saveHistory()
  b.load("old", 3)
  b.restoreHistory(draft)
  expect(b.text).toBe("draft!")
  b.undo()
  expect(b.text).toBe("draft")
  b.redo()
  expect(b.text).toBe("draft!")
})
