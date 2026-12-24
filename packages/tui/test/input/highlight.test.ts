import { afterEach, expect, test, vi } from "vitest"
import { createRoot, effect } from "../../src/core/reactive.ts"
import { TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"

const range = { start: { line: 0, column: 1 }, end: { line: 0, column: 3 } }
afterEach(() => vi.useRealTimers())

test("highlights are reactive, view-local, copied, and idempotently disposable", () => {
  const buffer = new TextBuffer("abcdef")
  const a = new BufferView(buffer)
  const b = new BufferView(buffer)
  const sizes: number[] = []
  const stop = effect(() => {
    sizes.push(a.highlights.length)
  })
  const mutable = { start: { ...range.start }, end: { ...range.end } }
  const clear = a.highlight(mutable, { style: (style) => style.primary.bold })
  mutable.end.column = 5
  expect(a.highlights[0]!.range.end.column).toBe(3)
  expect(b.highlights).toHaveLength(0)
  clear()
  clear()
  expect(sizes).toEqual([0, 1, 0])
  stop()
  a.remove()
  b.remove()
})

test("expiry is independent of cursor movement and does not edit history", () => {
  vi.useFakeTimers()
  const buffer = new TextBuffer("abcdef")
  const view = new BufferView(buffer)
  const before = buffer.saveHistory()
  view.highlight(range, { duration: 200 })
  buffer.cursor = 4
  buffer.select(0, 1)
  vi.advanceTimersByTime(199)
  expect(view.highlights).toHaveLength(1)
  vi.advanceTimersByTime(1)
  expect(view.highlights).toHaveLength(0)
  expect(buffer.text).toBe("abcdef")
  expect(buffer.saveHistory().undo).toEqual(before.undo)
  expect(buffer.saveHistory().redo).toEqual(before.redo)
  view.remove()
})

test("document edits, undo/load changes, and removal clear highlights and timers", () => {
  vi.useFakeTimers()
  const buffer = new TextBuffer("abcdef")
  const view = new BufferView(buffer)
  const add = () => view.highlight(range, { duration: 200 })
  add()
  buffer.insert("X")
  expect(view.highlights).toHaveLength(0)
  add()
  buffer.undo()
  expect(view.highlights).toHaveLength(0)
  add()
  buffer.load("abcdefg")
  expect(view.highlights).toHaveLength(0)
  add()
  view.remove()
  expect(view.highlights).toHaveLength(0)
  vi.advanceTimersByTime(500)
  expect(view.highlights).toHaveLength(0)
  expect(() => add()).toThrow("View has been removed")
})

test("view lifetime owns highlight tracking rather than the calling reactive owner", () => {
  const buffer = new TextBuffer("abcdef")
  const view = new BufferView(buffer)
  const dispose = createRoot((cleanup) => {
    view.highlight(range)
    return cleanup
  })
  dispose()
  buffer.cursor = 2
  expect(view.highlights).toHaveLength(1)
  buffer.insert("X")
  expect(view.highlights).toHaveLength(0)
  view.remove()
})

test("highlight ranges reject reversed, out-of-bounds, and partial-grapheme positions", () => {
  const view = new BufferView(new TextBuffer("a😀bc"))
  expect(() =>
    view.highlight({ start: { line: 0, column: 3 }, end: { line: 0, column: 1 } })
  ).toThrow("Invalid highlight range")
  expect(() =>
    view.highlight({ start: { line: 0, column: 2 }, end: { line: 0, column: 4 } })
  ).toThrow("Invalid highlight range")
  expect(() =>
    view.highlight({ start: { line: 0, column: 1 }, end: { line: 0, column: 99 } })
  ).toThrow()
  expect(() => view.highlight(range, { duration: -1 })).toThrow("Invalid highlight duration")
  expect(() => view.highlight(range, { duration: NaN })).toThrow("Invalid highlight duration")
  view.remove()
})

test("empty ranges and zero-duration highlights are no-ops", () => {
  const view = new BufferView(new TextBuffer("abcdef"))
  view.highlight({ start: range.start, end: range.start })()
  view.highlight(range, { duration: 0 })()
  expect(view.highlights).toHaveLength(0)
  view.remove()
})
