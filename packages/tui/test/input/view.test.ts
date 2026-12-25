import { expect, test } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"

function setup(value: string, width = 8, cursor = 0) {
  const buffer = new TextBuffer({ cursor, text: value })
  const view = new BufferView(buffer, { width })
  return { buffer, view }
}

test("layout caches invalidate on document and view configuration changes", () => {
  const { buffer, view } = setup("hello world", 5)
  const rows = view.rows
  expect(rows.map((row) => row.text)).toEqual(["hello", "world"])
  expect(view.rows).toBe(rows)
  expect(view.point(6)).toEqual({ column: 0, row: 1 })
  expect(view.position({ column: 0, row: 1 })).toBe(6)
  view.configure({ width: 20 })
  expect(view.rows).not.toBe(rows)
  expect(view.render()).toEqual(["hello world"])
  buffer.insert("!")
  expect(view.render()).toEqual(["!hello world"])
})

test.each(["😀", "e\u0301", "👩‍💻", "🇰🇷"])(
  "positions map graphemes without splitting %s",
  (cluster) => {
    const { view } = setup(`a${cluster}b`, 20)
    const end = 1 + cluster.length
    const point = view.point(end)
    expect(view.position(point)).toBe(end)
    if (cluster.length > 1) expect(view.point(2)).toEqual(view.point(1))
    expect(view.position({ column: 0, row: 0 })).toBe(0)
  }
)

test("tab stops are shared by rendering, mapping, and logical movement", () => {
  const { view } = setup("a\tb\n123456", 20)
  expect(view.render()).toEqual(["a   b", "123456"])
  expect(view.point(2)).toEqual({ column: 4, row: 0 })
  expect(view.position({ column: 3, row: 0 })).toBe(1)
  expect(view.position({ column: 4, row: 0 })).toBe(2)
  expect(view.logicalMotion(2, 1)).toEqual({ column: 4, position: 8 })
  view.configure({ tabWidth: 2 })
  expect(view.render()).toEqual(["a b", "123456"])
  expect(view.point(2)).toEqual({ column: 2, row: 0 })
})

test("logical and visual row motions resolve different positions", () => {
  const { view } = setup("abcdefgh\n12345678", 4, 1)
  expect(view.rows.map((row) => row.text)).toEqual(["abcd", "efgh", "1234", "5678"])
  expect(view.visualMotion(1, 1)).toEqual({ column: 1, position: 5 })
  expect(view.logicalMotion(1, 1)).toEqual({ column: 1, position: 10 })
  expect(view.visualMotion(1, 2)).toEqual({ column: 1, position: 10 })
  expect(view.position({ column: 100, row: 0 })).toBe(3)
})

test("switching between logical and visual movement resets the column coordinate space", () => {
  const { view } = setup("abcdefgh\n12345678", 4)
  const logical = view.logicalMotion(6, 1)
  expect(logical).toEqual({ column: 6, position: 15 })
  const visual = view.visualMotion(logical.position, -1, logical.column)
  expect(visual).toEqual({ column: 2, position: 11 })
  const nextLogical = view.logicalMotion(visual.position, -1, visual.column)
  expect(nextLogical).toEqual({ column: 2, position: 2 })
})

test("vertical movement retains a preferred column through short rows", () => {
  const { buffer, view } = setup("abcdef\nx\nabcdef", 20, 5)
  expect(view.moveVertical(1)).toBe(true)
  expect(buffer.cursor).toBe(8)
  expect(view.preferredColumn).toBe(5)
  expect(view.moveVertical(1)).toBe(true)
  expect(buffer.cursor).toBe(14)
  expect(view.moveVertical(1)).toBe(false)
  view.resetColumn()
  expect(view.preferredColumn).toBeUndefined()
})

test("views keep independent layout and viewport configuration", () => {
  const { buffer, view } = setup("abcdefgh\n12345678", 4)
  const other = new BufferView(buffer, { width: 20, wrap: "none" })
  expect(view.rows).toHaveLength(4)
  expect(other.rows).toHaveLength(2)
  expect(view.reveal(3, 4, 2)).toEqual({ above: 3, below: 0, height: 1, indicator: true, top: 3 })
  expect(other.viewportTop).toBe(0)
  view.configure({ wrap: "none" })
  expect(view.rows).toHaveLength(2)
  expect(view.render()).toEqual(["abcdefgh", "12345678"])
})

test("selection projects onto wrapped rows and selected empty lines", () => {
  const { view } = setup("abcdefgh\n\nx", 4)
  expect(view.selection(2, 6)).toEqual([
    { empty: false, from: 2, row: 0, to: 4 },
    { empty: false, from: 0, row: 1, to: 2 },
  ])
  expect(view.selection(9, 10)).toEqual([{ empty: true, from: 0, row: 2, to: 1 }])
})

test("viewport reveals the caret and resets when content fits", () => {
  const { view } = setup("", 8)
  const rows = ["one", "two", "three", "four", "five"]
  expect(view.visible(rows, 4, 3)).toEqual({
    rows: ["four", "five"],
    viewport: { above: 3, below: 0, height: 2, indicator: true, top: 3 },
  })
  expect(view.visible(rows, 0, 3).rows).toEqual(["one", "two"])
  expect(view.visible(rows, 0, 1).viewport.indicator).toBe(false)
  expect(view.visible(["one"], 0, 3).viewport.top).toBe(0)
})

test("an absolute logical column is honored after visual movement", () => {
  const { buffer, view } = setup("abcdefgh\n12345678", 4)
  const visual = view.visualMotion(1, 1)
  expect(visual).toEqual({ column: 1, position: 5 })
  expect(view.logicalMotion(visual.position, 0, 2)).toEqual({ column: 2, position: 2 })
  expect(buffer.cursor).toBe(0)
})

test("live option getters update cached rows without configure and reset only geometry-dependent state", () => {
  const buffer = new TextBuffer("\txxxx")
  const source = { autoIndent: true, tabWidth: 4, wrap: "char" as const }
  const view = new BufferView(buffer, {
    get autoIndent() {
      return source.autoIndent
    },
    get tabWidth() {
      return source.tabWidth
    },
    get wrap() {
      return source.wrap
    },
    width: 4,
  })
  const rows = view.rows
  view.preferredColumn = 3
  source.autoIndent = false
  expect(view.autoIndent).toBe(false)
  expect(view.rows).toBe(rows)
  expect(view.preferredColumn).toBe(3)
  source.tabWidth = 2
  expect(view.rows).not.toBe(rows)
  expect(view.preferredColumn).toBeUndefined()
  view.remove()
  buffer.remove()
})

test("configure overrides persist above live sources and undefined resumes inheritance", () => {
  const buffer = new TextBuffer("\ttext")
  let width = 4
  const view = new BufferView(buffer, {
    get tabWidth() {
      return width
    },
  })
  view.configure(Object.freeze({ tabWidth: 8, autoIndent: false }))
  width = 2
  view.configure({ width: 10 })
  expect(view.tabWidth).toBe(8)
  expect(view.autoIndent).toBe(false)
  view.configure({ tabWidth: undefined, autoIndent: undefined })
  expect(view.tabWidth).toBe(2)
  expect(view.autoIndent).toBe(true)
  view.remove()
  buffer.remove()
})

test("fallback defaults stay live, respect explicit options, and dispose by identity", () => {
  const buffer = new TextBuffer("\ttext")
  const view = new BufferView(buffer, { tabWidth: 3 })
  let expanded = false
  const first = view.setDefaults({
    get expandTab() {
      return expanded
    },
    tabWidth: 8,
  })
  expect(view.tabWidth).toBe(3)
  expect(view.expandTab).toBe(false)
  expanded = true
  expect(view.expandTab).toBe(true)
  const second = view.setDefaults({ expandTab: false })
  first()
  expect(view.expandTab).toBe(false)
  second()
  expect(view.expandTab).toBe(true)
  view.remove()
  buffer.remove()
})

test("normalized-equivalent geometry retains rows and preferred columns", () => {
  const buffer = new TextBuffer("\ttext")
  const view = new BufferView(buffer, { tabWidth: 4.2 })
  const rows = view.rows
  view.preferredColumn = 3
  view.configure({ tabWidth: 4.9 })
  expect(view.tabWidth).toBe(4)
  expect(view.rows).toBe(rows)
  expect(view.preferredColumn).toBe(3)
  view.configure({ tabWidth: 0, shiftWidth: 0 })
  expect(view.tabWidth).toBe(1)
  expect(view.shiftWidth).toBe(1)
  view.remove()
  buffer.remove()
})

test("configured getters remain live rather than being spread into snapshots", () => {
  const buffer = new TextBuffer("\tx")
  const view = new BufferView(buffer)
  let tabWidth = 2
  view.configure({
    get tabWidth() {
      return tabWidth
    },
  })
  const first = view.rows
  tabWidth = 8
  expect(view.tabWidth).toBe(8)
  expect(view.rows).not.toBe(first)
  view.remove()
  buffer.remove()
})
