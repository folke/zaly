import type { InputRouter } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { defaultActions } from "../../src/input/defaults.ts"
import { Vim } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { select } from "../../src/widgets/select.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function setup() {
  const ctx = mockMountCtx()
  const router = ctx.input.events as InputRouter
  ctx.actions.register(defaultActions)
  const vim = new Vim({ opt: { initialmode: "normal" } })
  router.controllerFactory = () => vim.controller()
  const field = input({ value: "one\ntwo\nthree", cursor: 4 }).mount(ctx)
  const list = select({ items: [{ text: "a" }, { text: "b" }, { text: "c" }] })
    .bind(field)
    .mount(ctx)
  field.focus()
  cleanups.push(() => {
    list.unmount()
    field.unmount()
    field.buffer.remove()
  })
  const send = (name: string) =>
    router.dispatch({
      type: "key",
      event: {
        alt: false,
        ctrl: false,
        meta: false,
        shift: false,
        name,
        text: name.length === 1 ? name : undefined,
      },
    })
  return { ctx, router, vim, field, list, send }
}

test("bound select mappings resolve Up/Down inside Normal-mode Vim capture", () => {
  const { field, list, send } = setup()
  const capture = vi.fn()
  field.on("key-capture", capture)
  expect(send("down")).toBe(true)
  expect(list.active).toBe(1)
  expect(field.buffer.cursor).toBe(4)
  expect(send("up")).toBe(true)
  expect(list.active).toBe(0)
  expect(field.buffer.cursor).toBe(4)
  expect(capture).toHaveBeenCalledTimes(2)
})

test("j/k navigate the bound select without moving the input", () => {
  const { field, list, send } = setup()
  send("j")
  expect(field.buffer.cursor).toBe(4)
  expect(list.active).toBe(1)
  send("k")
  expect(field.buffer.cursor).toBe(4)
  expect(list.active).toBe(0)
})

test.each(["hidden", "unmounted"] as const)("%s targets yield arrows back to Vim", (state) => {
  const { field, list, send } = setup()
  if (state === "hidden") list.hide()
  else list.unmount()
  send("down")
  expect(field.buffer.cursor).toBe(8)
  expect(list.active).toBe(0)
})

test("bound action mappings outrank unrelated global action mappings", () => {
  const { ctx, field, list, send } = setup()
  const global = vi.fn()
  ctx.actions.register({ "test.global": { fn: global, keys: ["j"] } })
  list.withActions({ "test.unrelated": { fn() {}, keys: ["x"] } })
  send("j")
  expect(field.buffer.cursor).toBe(4)
  expect(list.active).toBe(1)
  expect(global).not.toHaveBeenCalled()
})

test("an explicit action target never bubbles into the focused input before capture", () => {
  const { ctx, field, list, send } = setup()
  // A bound target may also be a descendant; its parent handlers must not run early.
  list.unmount()
  field.add(list)
  const ordinary = vi.fn()
  field.withActions({ "test.motion": ordinary })
  ctx.actions.register({ "test.motion": { keys: ["j"] } })
  send("j")
  expect(field.buffer.cursor).toBe(4)
  expect(list.active).toBe(1)
  expect(ordinary).not.toHaveBeenCalled()
})
