import type { InputRouter } from "../../src/input/router.ts"

import { afterEach, expect, test } from "vitest"
import { TextBuffer } from "../../src/input/buffer.ts"
import { defaultInputController } from "../../src/input/controller.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim } from "../../src/input/vim/index.ts"
import { input as createInput } from "../../src/widgets/input.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function setup() {
  const ctx = mockMountCtx()
  const router = ctx.input.events as InputRouter
  const field = createInput({ value: "abc", cursor: 0 })
  cleanups.push(() => {
    field.unmount()
    field.buffer.remove()
  })
  return { ctx, router, field }
}

test("open/close identify the input and follow surface lifetime, not temporary mounting", () => {
  const { ctx, router, field } = setup()
  const opened: unknown[] = [],
    closed: unknown[] = []
  router.on("input:open", ({ input }) => {
    opened.push(input)
  })
  router.on("input:close", ({ input }) => {
    expect(input.view.signal.aborted).toBe(true)
    closed.push(input)
  })
  expect(opened).toEqual([])
  field.mount(ctx)
  expect(opened).toEqual([field])
  field.unmount()
  expect(closed).toEqual([])
  field.mount(ctx)
  expect(opened).toEqual([field])
  field.view.remove()
  field.view.remove()
  field.buffer.remove()
  expect(closed).toEqual([field])
})

test("document changes emit once per outer transaction and include programmatic edits, undo/redo and load", () => {
  const { ctx, router, field } = setup()
  const changes: string[] = []
  router.on("input:change", ({ input }) => {
    expect(input).toBe(field)
    changes.push(input.buffer.text)
  })
  field.mount(ctx)
  field.buffer.transaction(() => {
    field.buffer.insert("X")
    field.buffer.transaction(() => field.buffer.insert("Y"))
  })
  field.buffer.undo()
  field.buffer.redo()
  field.buffer.load("loaded")
  expect(changes).toEqual(["XYabc", "abc", "XYabc", "loaded"])
  field.view.configure({ width: 2, wrap: "char" })
  field.view.reveal(2, 4, 2)
  expect(changes).toHaveLength(4)
})

test("cursor and selection events carry resulting values and do not duplicate unchanged state", () => {
  const { ctx, router, field } = setup()
  const cursors: unknown[] = [],
    selections: unknown[] = []
  let changes = 0
  router.on("input:cursor", ({ input, cursor }) => {
    expect(input).toBe(field)
    cursors.push(cursor)
  })
  router.on("input:selection", ({ input, selection }) => {
    expect(input).toBe(field)
    selections.push(selection)
  })
  router.on("input:change", () => {
    changes++
  })
  field.mount(ctx)
  field.buffer.cursor = 1
  field.buffer.cursor = 1
  field.buffer.select(0, 2)
  field.buffer.select(0, 2)
  field.buffer.cursor = 0
  expect(cursors).toEqual([
    { line: 0, column: 1 },
    { line: 0, column: 2 },
    { line: 0, column: 0 },
  ])
  expect(selections).toEqual([{ anchor: 0, head: 2 }, undefined])
  expect(changes).toBe(0)
})

test("one router bus observes ordinary and Vim inputs without reopening on controller changes", () => {
  const { ctx, router, field } = setup()
  const vim = new Vim()
  let opened = 0,
    closed = 0,
    changed = 0
  router.on("input:open", () => {
    opened++
  })
  router.on("input:close", () => {
    closed++
  })
  router.on("input:change", () => {
    changed++
  })
  field.mount(ctx)
  field.focus()
  field.buffer.insert("X")
  field.controller = vim.controller()
  field.buffer.insert("Y")
  field.controller = defaultInputController
  field.buffer.insert("Z")
  expect({ opened, closed, changed }).toEqual({ opened: 1, closed: 0, changed: 3 })
})

test("hidden inputs stay observable until disposal; removed views stop reporting edits", () => {
  const { ctx, router, field } = setup()
  const changes: string[] = []
  router.on("input:change", ({ input }) => {
    changes.push(input.buffer.text)
  })
  field.mount(ctx)
  field.unmount()
  field.buffer.insert("X")
  expect(changes).toEqual(["Xabc"])
  field.view.remove()
  field.buffer.insert("Y")
  expect(changes).toEqual(["Xabc"])
})

test("moving an input to another router retires the old bus and rebinds notifications", () => {
  const { ctx, router, field } = setup()
  const next = mockMountCtx()
  let closed = 0,
    oldChanges = 0,
    newChanges = 0,
    opened = 0
  router.on("input:close", () => {
    closed++
  })
  router.on("input:change", () => {
    oldChanges++
  })
  next.input.events.on("input:open", () => {
    opened++
  })
  next.input.events.on("input:change", () => {
    newChanges++
  })
  field.mount(ctx)
  field.unmount()
  field.mount(next)
  field.buffer.insert("X")
  expect({ closed, opened, oldChanges, newChanges }).toEqual({
    closed: 1,
    opened: 1,
    oldChanges: 0,
    newChanges: 1,
  })
})

test("buffer and view expose no event subscription or emission methods", () => {
  const buffer = new TextBuffer("text")
  const view = new BufferView(buffer)
  for (const object of [buffer, view]) {
    expect("on" in object).toBe(false)
    expect("onAny" in object).toBe(false)
    expect("emit" in object).toBe(false)
  }
  buffer.remove()
  expect(view.signal.aborted).toBe(true)
})
