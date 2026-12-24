import { sliceAnsi, stripAnsi, stripTextAnchors } from "@zaly/shared/ansi"
import { afterEach, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { defaultTheme } from "../../src/themes/registry.ts"
import { input } from "../../src/widgets/input.ts"

const range = { start: { line: 0, column: 1 }, end: { line: 0, column: 3 } }
const context = () => createCtx({ width: 40 })
afterEach(() => vi.useRealTimers())

test("highlight styles override syntax colors while preserving unrelated syntax attributes", async () => {
  const n = input({
    value: "abcdef",
    format: (value, { style }) => style.fg("#0000ff").italic(value),
  })
  n.view.highlight(range, { style: (style) => style.fg("#ff0000").bold })
  const rows = await n.render(context())
  const selected = sliceAnsi(rows[0]!, 1, 3)
  expect(stripAnsi(rows[0]!)).toBe("abcdef")
  expect(stripAnsi(selected)).toBe("bc")
  expect(selected).toContain("38;2;255;0;0")
  expect(selected).not.toContain("38;2;0;0;255")
  expect(sliceAnsi(rows[0]!, 0, 1)).toContain("38;2;0;0;255")
  expect(sliceAnsi(rows[0]!, 3)).toContain("38;2;0;0;255")
  expect(selected).toContain("\x1b[3m")
  expect(selected).toContain("\x1b[1m")
  n.view.remove()
})

test("Visual selection takes precedence over highlight styles", async () => {
  const n = input({ value: "abcdef" })
  await n.emit("focus")
  n.buffer.select(1, 3)
  const ctx = context()
  const before = await n.render(ctx)
  n.view.highlight(range, { style: (style) => style.fg("#ff0000").bg("#00ff00").bold })
  expect(await n.render(ctx)).toEqual(before)
  n.view.remove()
})

test("highlight signals repaint cached input when added, disposed, and expired", async () => {
  vi.useFakeTimers()
  const n = input({ value: "abcdef" })
  const ctx = context()
  const before = await n.render(ctx)
  const dispose = n.view.highlight(range, { duration: 200, style: (style) => style.bold })
  const highlighted = await n.render(ctx)
  expect(highlighted).not.toEqual(before)
  vi.advanceTimersByTime(200)
  expect(await n.render(ctx)).toEqual(before)
  dispose()
  const clear = n.view.highlight(range, { style: (style) => style.bold })
  expect(await n.render(ctx)).not.toEqual(before)
  clear()
  expect(await n.render(ctx)).toEqual(before)
  n.view.remove()
})

test("highlights project across wraps, tabs, graphemes, and complete object labels", async () => {
  const n = input({ value: "a\t😀b", tabWidth: 4, wrap: "char" })
  n.buffer.cursor = n.buffer.length
  n.attach({ text: "hidden payload", type: "paste" })
  n.buffer.cursor = 0
  n.view.highlight(
    { start: { line: 0, column: 1 }, end: { line: 0, column: n.buffer.length } },
    { style: (style) => style.bold }
  )
  const rendered = await n.render(createCtx({ width: 8 }))
  const rows = rendered.map(stripTextAnchors)
  expect(rows.length).toBeGreaterThan(1)
  expect(rows.map((row) => stripAnsi(row)).join("")).toContain("😀b")
  expect(rows.map((row) => stripAnsi(row)).join("")).toContain("[Pasted text #1")
  expect(rows.every((row) => row.includes("\x1b[1m"))).toBe(true)
  n.view.remove()
})

test("highlight callbacks resolve against each render theme", async () => {
  const n = input({ value: "abcdef" })
  const style = vi.fn((builder: ReturnType<typeof createCtx>["style"]) => builder.primary.bold)
  n.view.highlight(range, { style })
  const a = await n.render(
    createCtx({ theme: { ...defaultTheme, primary: "#ff0000" }, version: 1, width: 40 })
  )
  const b = await n.render(
    createCtx({ theme: { ...defaultTheme, primary: "#00ff00" }, version: 2, width: 40 })
  )
  expect(sliceAnsi(a[0]!, 1, 3)).toContain("38;2;255;0;0")
  expect(sliceAnsi(b[0]!, 1, 3)).toContain("38;2;0;255;0")
  expect(style).toHaveBeenCalledTimes(2)
  n.view.remove()
})

test("overlapping highlights compose and the later color wins", async () => {
  const n = input({ value: "abcdef" })
  n.view.highlight(range, { style: (style) => style.fg("#ff0000").italic })
  const clear = n.view.highlight(range, { style: (style) => style.fg("#00ff00").bold })
  const ctx = context()
  const rows = await n.render(ctx)
  const text = sliceAnsi(rows[0]!, 1, 3)
  expect(text).toContain("38;2;0;255;0")
  expect(text).not.toContain("38;2;255;0;0")
  expect(text).toContain("\x1b[3m")
  expect(text).toContain("\x1b[1m")
  clear()
  const after = await n.render(ctx)
  expect(sliceAnsi(after[0]!, 1, 3)).toContain("38;2;255;0;0")
  n.view.remove()
})

test("default highlights use accent.inverse rather than the message-background slot", async () => {
  const n = input({ value: "abcdef" })
  n.view.highlight(range)
  const rows = await n.render(
    createCtx({
      theme: { ...defaultTheme, accent: "#ff00ff", highlight: { bg: "#00ff00" } },
      width: 40,
    })
  )
  const text = sliceAnsi(rows[0]!, 1, 3)
  expect(text).toContain("38;2;255;0;255")
  expect(text).toMatch(/\x1b\[(?:\d+;)*7(?:;\d+)*m/)
  expect(text).not.toContain("48;2;0;255;0")
  n.view.remove()
})
