import type { InputRouter } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { Decoder } from "../../src/input/decoder.ts"
import { Vim, vimKeys } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function setup(initialMode: "normal" | "insert" = "normal") {
  const vim = new Vim({ opt: { initialmode: initialMode } })
  const field = input({ controller: vim.controller(), value: "one two" })
  const ctx = mockMountCtx()
  const router = ctx.input.events as InputRouter
  field.mount(ctx)
  field.focus()
  cleanups.push(() => {
    field.unmount()
    field.buffer.remove()
  })
  const send = (bytes: string) => {
    const decoder = new Decoder()
    for (const event of [...decoder.feed(bytes), ...decoder.flush()]) router.dispatch(event)
  }
  return { vim, field, send }
}

test("Vim notation shares modifiers and aliases without lowercasing letters", () => {
  expect(vimKeys("<c-h><Ctrl-h><C-H><C-S-h><H><S-h>H")).toEqual([
    "ctrl-h",
    "ctrl-h",
    "ctrl-shift-h",
    "ctrl-shift-h",
    "H",
    "H",
    "H",
  ])
  expect(vimKeys("<M-h><A-h><D-h><Meta-h><Super-h>")).toEqual([
    "meta-h",
    "alt-h",
    "meta-h",
    "meta-h",
    "meta-h",
  ])
  expect(
    vimKeys("<C-Escape><S-CR><BS><BackSpace><Ins><NL><Bar><Bslash><lt><Space><LEADER>")
  ).toEqual([
    "ctrl-esc",
    "shift-enter",
    "backspace",
    "backspace",
    "insert",
    "ctrl-j",
    "|",
    "\\",
    "<",
    " ",
    "<leader>",
  ])
  expect(() => vimKeys("<C-Ctrl-h>")).toThrow(/duplicate modifier/)
})

test("ASCII fast path preserves Unicode and control-character grapheme boundaries", () => {
  expect(vimKeys("abc gj<C-x>")).toEqual(["a", "b", "c", " ", "g", "j", "ctrl-x"])
  expect(vimKeys("ae\u0301b")).toEqual(["a", "e\u0301", "b"])
  expect(vimKeys("a\u200d👩🏽‍💻z")).toEqual(["a\u200d", "👩🏽‍💻", "z"])
  expect(vimKeys("\r\n\t")).toEqual(["\r\n", "\t"])
})

test("Ctrl, Ctrl+Shift, Alt, and Meta dispatch distinctly; Super maps to Meta", () => {
  const { vim, send } = setup()
  const ctrl = vi.fn(),
    shifted = vi.fn(),
    alt = vi.fn(),
    meta = vi.fn()
  vim.map("<C-h>", ctrl)
  vim.map("<Ctrl-H>", shifted)
  vim.map("<A-h>", alt)
  vim.map("<M-h>", meta)
  send("\x1b[104;5u\x1b[104;6u\x1b[104;3u\x1b[104;33u\x1b[104;9u")
  for (const fn of [ctrl, shifted, alt]) expect(fn).toHaveBeenCalledOnce()
  expect(meta).toHaveBeenCalledTimes(2)
})

test("bare shifted ASCII letters map to uppercase even without an alternate text codepoint", () => {
  const { vim, send } = setup()
  const upper = vi.fn(),
    lower = vi.fn()
  vim.map("H", upper)
  vim.map("h", lower)
  send("\x1b[104;2u")
  expect(upper).toHaveBeenCalledOnce()
  expect(lower).not.toHaveBeenCalled()
})

test("explicit Shift punctuation mappings take precedence over their literal text", () => {
  const { vim, field, send } = setup()
  const shifted = vi.fn()
  const remove = vim.map("<S-4>", shifted)
  field.buffer.cursor = 0
  send("\x1b[52:36;2u")
  expect(shifted).toHaveBeenCalledOnce()
  expect(field.buffer.cursor).toBe(0)
  remove()
  send("\x1b[52:36;2u")
  expect(field.buffer.cursor).toBe(6) // Built-in $ still receives the literal character.
})

test("unbound Meta and Super chords never insert text", () => {
  const { field, send } = setup("insert")
  send("\x1b[104;33u\x1b[104;9u")
  expect(field.text).toBe("one two")
})

test("Super and Meta mapping aliases override the same key and reveal earlier mappings", () => {
  const { vim, send } = setup()
  const meta = vi.fn()
  const command = vi.fn()
  vim.map("<M-h>", meta)
  const remove = vim.map("<D-h>", command)
  send("\x1b[104;9u\x1b[104;33u")
  expect(command).toHaveBeenCalledTimes(2)
  expect(meta).not.toHaveBeenCalled()
  remove()
  send("\x1b[104;9u\x1b[104;33u")
  expect(meta).toHaveBeenCalledTimes(2)
})
