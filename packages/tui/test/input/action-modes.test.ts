import type { InputRouter } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { defaultInputController } from "../../src/input/controller.ts"
import { defaultActions } from "../../src/input/defaults.ts"
import { Vim, registerExtras } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { select } from "../../src/widgets/select.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup()
})

function setup(extras = false) {
  const ctx = mockMountCtx()
  ctx.actions.register(defaultActions)
  const router = ctx.input.events as InputRouter
  const vim = new Vim({ opt: { leader: "," } })
  if (extras) registerExtras(vim)
  const field = input({
    value: "one j two\nthree\nfour",
    cursor: 0,
    controller: vim.controller(),
  }).mount(ctx)
  const list = select({ items: Array.from({ length: 10 }, (_, i) => ({ text: String(i) })) })
    .bind(field)
    .mount(ctx)
  field.focus()
  cleanups.push(() => {
    list.unmount()
    field.unmount()
    field.buffer.remove()
  })
  const send = (keys: string[]) => {
    for (const name of keys)
      router.dispatch({
        type: "key",
        event: {
          name,
          text: name.length === 1 ? name : undefined,
          alt: false,
          ctrl: false,
          meta: false,
          shift: false,
        },
      })
  }
  return { ctx, vim, field, list, send }
}

test("single j/k actions and counted actions use the Vim resolver with extras", () => {
  const { field, list, send } = setup(true)
  send(["j"])
  expect(list.active).toBe(1)
  expect(field.buffer.cursor).toBe(0)
  send(["3", "j"])
  expect(list.active).toBe(4)
  send(["2", "k"])
  expect(list.active).toBe(2)
})

test("action mappings cannot steal a key from a built-in sequence or literal input", async () => {
  const { field, list, vim, send } = setup()
  send(["g", "j"])
  expect(field.buffer.cursor).toBe(10)
  expect(list.active).toBe(0)
  field.buffer.cursor = 0
  send(["f", "j"])
  await vim.waitForIdle()
  expect(field.buffer.cursor).toBe(4)
  expect(list.active).toBe(0)
})

test("leader mappings share live leader expansion, counts, and cancellation", () => {
  const { ctx, vim, field, send } = setup()
  const run = vi.fn()
  ctx.actions.register({ "test.help": { normal: ["<leader>h"], fn: run } })
  send([",", "h"])
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({ count: 1, explicitCount: false, target: field, source: "key" })
  )
  send(["3", ",", "h"])
  expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ count: 3, explicitCount: true }))
  send([",", "esc", "h"])
  expect(run).toHaveBeenCalledTimes(2)
  vim.opt.leader = " "
  send([" ", "h"])
  expect(run).toHaveBeenCalledTimes(3)
})

test("Escape first exits Insert or cancels a prefix, then closes the bound select", () => {
  const { field, list, vim, send } = setup()
  const close = vi.fn()
  list.on("close", close)
  vim.api.setMode(field.view, "insert")
  send(["esc"])
  expect(vim.mode).toBe("normal")
  expect(close).not.toHaveBeenCalled()
  send(["g", "esc"])
  expect(close).not.toHaveBeenCalled()
  send(["esc"])
  expect(close).toHaveBeenCalledOnce()
})

test("ordinary bindings work without Vim and omitted Vim modes have no fallback", () => {
  const { ctx, field, send } = setup()
  const run = vi.fn()
  field.withActions({ "test.action": run })
  ctx.actions.register({ "test.action": { keys: ["x"], normal: [] } })
  send(["x"])
  expect(run).not.toHaveBeenCalled()
  field.controller = defaultInputController
  send(["x"])
  expect(run).toHaveBeenCalledOnce()
})

test("which-key uses the queried target's controller and deduplicates active mode bindings", () => {
  const { ctx, field, list, vim } = setup()
  const next = () =>
    ctx.actions.whichKey({ node: list }).find((action) => action.id === "select.next")
  expect(next()?.keys).toEqual(["j", "<Down>"])
  vim.api.setMode(field.view, "insert")
  expect(next()?.keys).toEqual(["<Down>"])
  field.controller = defaultInputController
  expect(next()?.keys).toEqual(["down"])
})

test("which-key deduplicates canonical Vim sequences across aliases and actions", () => {
  const { ctx } = setup()
  ctx.actions.register({
    "hint.high": { priority: 1, normal: ["<Down>", "<down>"] },
    "hint.low": { normal: ["<down>", "j"] },
  })
  expect(
    ctx.actions.whichKey({ filter: { id: /^hint\./ } }).map((action) => [action.id, action.keys])
  ).toEqual([
    ["hint.high", ["<Down>"]],
    ["hint.low", ["j"]],
  ])
})

test("user mappings override global actions; node actions win and nonrecursive RHSs use builtins", () => {
  const { ctx, field, list, vim, send } = setup(true)
  const global = vi.fn()
  ctx.actions.register({ global: { normal: ["l"], fn: global } })
  vim.map("Q", "j")
  vim.map("l", () => ({ position: { line: 1, column: 0 } }))
  send(["Q"])
  expect(field.buffer.cursor).toBe(10)
  expect(list.active).toBe(0)
  field.buffer.cursor = 0
  send(["l"])
  expect(field.buffer.cursor).toBe(10)
  expect(global).not.toHaveBeenCalled()
  send(["j"])
  expect(list.active).toBe(1)
  expect(field.buffer.cursor).toBe(10)
})

test.each(["j", "k", "down", "up"])("%s navigates the bound select with extras enabled", (key) => {
  const { field, list, send } = setup(true)
  list.active = 4
  send([key])
  expect(list.active).toBe(key === "j" || key === "down" ? 5 : 3)
  expect(field.buffer.cursor).toBe(0)
})

test("mapping layers prefer node actions, user maps, globals, defaults, then builtins", () => {
  const { ctx, field, list, vim, send } = setup()
  const global = vi.fn()
  const user = vi.fn()
  ctx.actions.register({ "input.cursorDown": { insert: [] } })
  const offDefault = vim.map("j", "l", { default: true })
  const offGlobal = ctx.actions.register({ global: { normal: ["j"], fn: global } })
  const offUser = vim.map("j", user)
  send(["j"])
  expect(list.active).toBe(1)
  expect(user).not.toHaveBeenCalled()
  list.hide()
  send(["j"])
  expect(user).toHaveBeenCalledOnce()
  expect(global).not.toHaveBeenCalled()
  offUser()
  send(["j"])
  expect(global).toHaveBeenCalledOnce()
  expect(field.buffer.cursor).toBe(0)
  offGlobal()
  send(["j"])
  expect(field.buffer.cursor).toBe(1)
  offDefault()
  send(["j"])
  expect(field.buffer.cursor).toBe(11)
})

test("toggling extras does not replace existing user overrides", () => {
  const { ctx, list, vim, send } = setup()
  list.hide()
  ctx.actions.register({ "input.cursorDown": { insert: [] } })
  const user = vi.fn()
  vim.map("j", user)
  const off = registerExtras(vim)
  send(["j"])
  off()
  send(["j"])
  registerExtras(vim)
  send(["j"])
  expect(user).toHaveBeenCalledTimes(3)
})

test.each(["right", "end"])("Insert %s reaches the position after the final grapheme", (key) => {
  const { field, list, vim, send } = setup(true)
  list.hide()
  for (const text of ["abc", "abc\ndef", "a😀"]) {
    field.buffer.load(text, text.startsWith("a😀") ? 1 : 2)
    vim.api.setMode(field.view, "insert")
    send([key, "X"])
    expect(field.text).toBe(text === "abc\ndef" ? "abcX\ndef" : `${text}X`)
  }
})

test("Insert vertical motion preserves the desired column past a short line", () => {
  const { field, list, vim, send } = setup(true)
  list.hide()
  field.buffer.load("ab\nx\nabcd", 2)
  vim.api.setMode(field.view, "insert")
  send(["down"])
  expect(field.buffer.cursor).toBe(4)
  send(["down"])
  expect(field.buffer.cursor).toBe(7)
  send(["X"])
  expect(field.text).toBe("ab\nx\nabXcd")
})

test("Insert horizontal motion uses Vim while vertical actions retain history navigation", () => {
  const { field, list, vim, send } = setup(true)
  list.hide()
  const right = vi.spyOn(field.actions, "input.cursorRight")
  const down = vi.spyOn(field.actions, "input.cursorDown")
  vim.api.setMode(field.view, "insert")
  send(["right", "down"])
  expect(field.buffer.cursor).toBe(11)
  expect(right).not.toHaveBeenCalled()
  expect(down).toHaveBeenCalledOnce()
})

test("explicit editing opt-outs keep cursor actions out of every Vim mode", () => {
  const { ctx } = setup()
  for (const id of [
    "input.cursorLeft",
    "input.cursorRight",
    "input.cursorLineStart",
    "input.cursorLineEnd",
  ]) {
    const action = ctx.actions.get(id)!
    expect(action.keys?.length).toBeGreaterThan(0)
    expect(action.vim).toEqual({ insert: [] })
  }
})

test.each([
  ["normal", "up", "down"],
  ["normal", "k", "j"],
  ["insert", "up", "down"],
] as const)(
  "%s %s/%s retains submitted-history navigation with extras enabled",
  (mode, previous, next) => {
    const { field, list, vim, send } = setup(true)
    list.hide()
    field.historyAdd("previous prompt")
    field.buffer.load("draft", 0)
    vim.api.setMode(field.view, mode)
    send([previous])
    expect(field.text).toBe("previous prompt")
    send([next])
    expect(field.text).toBe("draft")
  }
)

test("Insert Ctrl-E copies from below rather than invoking ordinary End", () => {
  const { ctx, field, list, vim } = setup()
  list.hide()
  field.buffer.load("abc\nXYZ", 1)
  vim.api.setMode(field.view, "insert")
  ;(ctx.input.events as InputRouter).dispatch({
    type: "key",
    event: {
      name: "e",
      ctrl: true,
      alt: false,
      meta: false,
      shift: false,
    },
  })
  expect(field.text).toBe("aYbc\nXYZ")
  expect(field.buffer.cursor).toBe(2)
})

test("ordinary modified-angle bindings become single Vim chords", () => {
  const { ctx } = setup()
  const run = vi.fn()
  ctx.actions.register({ bracket: { keys: ["ctrl->"], fn: run } })
  ;(ctx.input.events as InputRouter).dispatch({
    type: "key",
    event: {
      name: ">",
      ctrl: true,
      alt: false,
      meta: false,
      shift: false,
    },
  })
  expect(run).toHaveBeenCalledOnce()
})

test("unregistering a Vim action restores builtins without stale mappings", () => {
  const { ctx, field, send } = setup()
  const run = vi.fn()
  const off = ctx.actions.register({ test: { normal: ["l"], fn: run } })
  send(["l"])
  expect(run).toHaveBeenCalledOnce()
  expect(field.buffer.cursor).toBe(0)
  off()
  send(["l"])
  expect(field.buffer.cursor).toBe(1)
})
