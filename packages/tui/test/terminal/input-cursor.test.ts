import type { Harness } from "./harness.ts"

import { stringWidth, textAnchors } from "@zaly/shared/ansi"
import { afterEach, expect, test, vi } from "vitest"
import { Decoder } from "../../src/input/decoder.ts"
import { Vim } from "../../src/vim/vim.ts"
import { box } from "../../src/widgets/box.ts"
import { input } from "../../src/widgets/input.ts"
import { overlay } from "../../src/widgets/overlay.ts"
import { text } from "../../src/widgets/text.ts"
import { makeHarness } from "./harness.ts"

const harnesses: Harness[] = []
afterEach(() => {
  for (const h of harnesses.splice(0)) h.dispose()
})

async function setup(cols = 40, rows = 12, altScreen = true) {
  const h = await makeHarness({ altScreen, cols, rows })
  harnesses.push(h)
  return h
}

function cursor(h: Harness) {
  const c = h.term.getCursor()
  expect(c.visible).toBeTruthy()
  return { x: c.viewportX, y: c.viewportY }
}

function point(h: Harness, content: string, offset = 0) {
  const y = h.viewport().findIndex((row) => row.includes(content))
  expect(y).toBeGreaterThanOrEqual(0)
  const row = h.row(y)
  return { x: stringWidth(row.slice(0, row.indexOf(content))) + offset, y }
}

test("Insert caret retains the IME anchor after an exactly full row", async () => {
  const h = await setup(6)
  const field = input({
    controller: new Vim({ opt: { initialmode: "insert" } }).controller(),
    value: "abcdef",
  })
  h.renderer.ui.add(() => field)
  field.focus()
  await h.renderer.render()
  const start = point(h, "abcdef")
  expect(cursor(h)).toEqual({ x: start.x, y: start.y + 1 })
  expect(field.cursorStyle).toBe("bar")
  expect(h.viewport().join("\n")).not.toContain("▏")
})

test.each([false, true])(
  "native caret follows a nested UI input with Unicode (fullscreen=%s)",
  async (altScreen) => {
    const h = await setup(50, 12, altScreen)
    const field = input({ cursor: 4, value: "A中🙂Z" })
    h.renderer.ui.add(() =>
      box(
        { border: "rounded", padding: [1, 2] },
        box({ flexDirection: "row", gap: 2 }, text("label", { width: 7 }), field)
      )
    )
    field.focus()
    await h.renderer.render()
    expect(cursor(h)).toEqual(point(h, "A中🙂Z", 5))

    field.buffer.cursor = 1
    await h.renderer.render()
    expect(cursor(h)).toEqual(point(h, "A中🙂Z", 1))

    h.renderer.stream.append(() =>
      text(Array.from({ length: 30 }, (_, i) => `stream ${i}`).join("\n"))
    )
    await h.renderer.render()
    expect(cursor(h)).toEqual(point(h, "A中🙂Z", 1))
  }
)

test("overlay input takes the anchor and closing restores the composer", async () => {
  const h = await setup()
  const composer = input({ cursor: 2, value: "composer" })
  h.renderer.ui.add(() => box({ border: "rounded", padding: [0, 1] }, composer))
  composer.focus()
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "composer", 2))

  const search = input({ cursor: 3, value: "search" })
  const panel = overlay(
    { border: "rounded", padding: [1, 2], width: 22, x: 5, y: 2 },
    text("picker"),
    search
  )
  h.renderer.overlay.open(() => panel)
  search.focus()
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "search", 3))

  panel.state.x = () => 10
  panel.state.y = () => 3
  h.renderer.overlay.invalidate()
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "search", 3))

  h.renderer.overlay.close(panel)
  await h.renderer.render()
  expect(h.renderer.input.focused).toBe(composer)
  expect(cursor(h)).toEqual(point(h, "composer", 2))
})

test("input wrapping and its scrolling viewport update the native caret", async () => {
  const h = await setup(18, 12)
  const field = input({ maxHeight: 3, value: "first\nsecond\nthird\nfourth\nfifth" })
  h.renderer.ui.add(() => box({ border: "rounded", padding: [0, 1] }, field))
  field.focus()
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "fifth", 5))

  field.buffer.cursor = 0
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "first"))

  field.state.maxHeight = undefined
  field.buffer.load("abcdefghijklmnOPQRST")
  field.buffer.cursor = 17
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "OPQRST", 3))
})

test("an exact-width input end puts the native caret on the added cursor row", async () => {
  const h = await setup(16, 8)
  const field = input({ value: "abcdef", width: 6 })
  h.renderer.ui.add(() => box({ border: "rounded" }, field))
  field.focus()
  await h.renderer.render()
  const start = point(h, "abcdef")
  expect(cursor(h)).toEqual({ x: start.x, y: start.y + 1 })
})

test("resize reflows the caret while maintaining its input position", async () => {
  const h = await setup(30, 12)
  const field = input({ value: "abcdefghijklmnOPQRST", cursor: 17 })
  h.renderer.ui.add(() => box({ border: "rounded", padding: [0, 1] }, field))
  field.focus()
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "abcdefghijklmnOPQRST", 17))
  await h.resize(18, 12)
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "OPQRST", 3))
})

test("terminal focus gates the anchor using the existing input focus condition", async () => {
  const h = await setup()
  const field = input({ value: "focused" })
  h.renderer.ui.add(() => field)
  field.focus()
  await h.renderer.render()
  expect(h.renderer.ui.rows.flatMap(textAnchors)).toEqual([{ column: 7, id: field.id }])
  h.renderer.input.dispatch({ gained: false, type: "focus" })
  await h.renderer.render()
  expect(h.renderer.ui.rows.flatMap(textAnchors)).toEqual([])
  expect(h.term.getCursor().visible).toBeFalsy()
  h.renderer.input.dispatch({ gained: true, type: "focus" })
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "focused", 7))
})

test("parent height clipping drops an input caret outside its visible rows", async () => {
  const h = await setup()
  const field = input({ value: "first\nsecond" })
  h.renderer.ui.add(() => box({ height: 1 }, field))
  field.focus()
  await h.renderer.render()
  expect(h.renderer.ui.rows.flatMap(textAnchors)).toEqual([])
  expect(h.term.getCursor().visible).toBeFalsy()
  field.buffer.cursor = 1
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "first", 1))
})

test("hardware cursor changes shape with mode and survives background painting", async () => {
  const h = await setup()
  const vim = new Vim({ opt: { initialmode: "insert" } })
  const controller = vim.controller()
  // ghostty-web currently reports a hardcoded block style; check shape bytes as well.
  const output = vi.spyOn(h.renderer.terminal, "write")
  const field = input({ controller, cursor: 1, value: "abc" })
  h.renderer.ui.add(() => field)
  field.focus()
  await h.renderer.render()
  expect(field.cursorStyle).toBe("bar")
  expect(cursor(h)).toEqual(point(h, "abc", 1))
  expect(output.mock.calls.map(([bytes]) => bytes).join("")).toContain("\x1b[6 q")
  output.mockClear()
  const decoder = new Decoder()
  for (const event of [...decoder.feed("\x1b"), ...decoder.flush()])
    h.renderer.input.dispatch(event)
  await h.renderer.render()
  expect(field.cursorStyle).toBe("block")
  expect(output.mock.calls.map(([bytes]) => bytes).join("")).toContain("\x1b[2 q")
  expect(cursor(h)).toEqual(point(h, "abc"))
  for (const event of decoder.feed("i")) h.renderer.input.dispatch(event)
  h.renderer.stream.append(() => text("background response"))
  await h.renderer.render()
  expect(field.cursorStyle).toBe("bar")
  expect(cursor(h)).toEqual(point(h, "abc"))
  expect(field.buffer.text).toBe("abc")
  await h.renderer.withTerminal(async () => {
    expect(h.term.getCursor().visible).toBeTruthy()
  })
  await h.renderer.render()
  expect(field.cursorStyle).toBe("bar")
  expect(cursor(h)).toEqual(point(h, "abc"))
})

test("an overlay covering the input hides its native cursor without changing focus", async () => {
  const h = await setup()
  const field = input({ cursor: 0, value: "composer" })
  h.renderer.ui.add(() => field)
  field.focus()
  await h.renderer.render()
  const at = point(h, "composer")
  const panel = overlay({ x: at.x + 1, y: at.y + 1, width: 15 }, text("covered"))
  h.renderer.overlay.open(() => panel)
  await h.renderer.render()
  expect(h.renderer.input.focused).toBe(field)
  expect(h.term.getCursor().visible).toBeFalsy()
  h.renderer.overlay.close(panel)
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "composer"))
})

test("an empty input anchors the caret before its placeholder", async () => {
  const h = await setup()
  const field = input({ placeholder: "Type here" })
  h.renderer.ui.add(() => box({ border: "rounded", padding: [0, 2] }, field))
  field.focus()
  await h.renderer.render()
  expect(cursor(h)).toEqual(point(h, "Type here", -1))
})
