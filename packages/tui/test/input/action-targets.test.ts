import type { InputRouter } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { defaultActions } from "../../src/input/defaults.ts"
import { Vim } from "../../src/vim/index.ts"
import { box } from "../../src/widgets/box.ts"
import { input } from "../../src/widgets/input.ts"
import { select } from "../../src/widgets/select.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function setup(initialMode: "normal" | "insert" = "normal") {
  const ctx = mockMountCtx()
  ctx.actions.register(defaultActions)
  const router = ctx.input.events as InputRouter
  const vim = new Vim({ opt: { initialmode: initialMode } })
  router.controllerFactory = () => vim.controller()
  const field = input({ value: "one\ntwo\nthree", cursor: 0 }).mount(ctx)
  const list = select({ items: [{ text: "a" }, { text: "b" }, { text: "c" }] }).bind(field)
  const parent = box({}, list).mount(ctx)
  field.focus()
  const capture = vi.spyOn(field.controller, "capture")
  cleanups.push(() => {
    parent.unmount()
    field.unmount()
    field.buffer.remove()
  })
  const send = (name: string) =>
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
  return { ctx, router, vim, field, list, parent, capture, send }
}

test.each(["normal", "insert"] as const)(
  "bound selects handle arrows through Vim capture in %s mode",
  (mode) => {
    const { field, list, capture, send } = setup(mode)
    expect(send("down")).toBe(true)
    expect(list.active).toBe(1)
    expect(field.buffer.cursor).toBe(0)
    expect(send("up")).toBe(true)
    expect(list.active).toBe(0)
    expect(capture).toHaveBeenCalledTimes(2)
  }
)

test("j/k navigate a bound select through Vim mappings", () => {
  const { field, list, capture, send } = setup()
  send("down")
  expect(list.active).toBe(1)
  send("j")
  expect(field.buffer.cursor).toBe(0)
  expect(list.active).toBe(2)
  send("k")
  expect(field.buffer.cursor).toBe(0)
  expect(list.active).toBe(1)
  expect(capture).toHaveBeenCalledTimes(3)
})

test("hidden and unmounted targets leave arrow handling to the input controller", () => {
  const { field, list, parent, capture, send } = setup()
  parent.hide()
  send("down")
  expect(field.buffer.cursor).toBe(4)
  expect(list.active).toBe(0)
  parent.show()
  list.unmount()
  send("down")
  expect(field.buffer.cursor).toBe(8)
  expect(list.active).toBe(0)
  expect(capture).toHaveBeenCalledTimes(2)
})

test("unhandled target bindings do not bubble through their parent ahead of controller capture", () => {
  const { ctx, field, list, parent, capture, send } = setup()
  const ordinary = vi.fn()
  parent.withActions({ "test.ordinary": ordinary })
  ctx.actions.register({ "test.ordinary": { keys: ["down"] } })
  // The target does not handle down; a target-only pass must not call its parent.
  Reflect.deleteProperty(list.actions, "select.next")
  send("down")
  expect(ordinary).not.toHaveBeenCalled()
  expect(capture).toHaveBeenCalledOnce()
  expect(field.buffer.cursor).toBe(4)
})

test("Escape leaves Insert mode before the bound picker can close", () => {
  const { field, list, capture, send } = setup("insert")
  const closed = vi.fn()
  list.on("close", closed)
  send("esc")
  expect(field.mode).toBe("normal")
  expect(closed).not.toHaveBeenCalled()
  expect(capture).toHaveBeenCalledOnce()
  send("esc")
  expect(closed).toHaveBeenCalledOnce()
  expect(capture).toHaveBeenCalledTimes(2)
})

test.each(["v", "d"])("Escape cancels %s before the bound picker can close", (prefix) => {
  const { field, list, send } = setup()
  const closed = vi.fn()
  list.on("close", closed)
  send(prefix)
  expect(field.mode).not.toBe("normal")
  send("esc")
  expect(field.mode).toBe("normal")
  expect(closed).not.toHaveBeenCalled()
  send("esc")
  expect(closed).toHaveBeenCalledOnce()
})

test("bound Normal-only j navigation leaves Insert typing untouched", () => {
  const { ctx, field, list, send } = setup("insert")
  ctx.actions.register({ "select.next": { keys: ["down"], normal: ["j"], insert: ["<Down>"] } })
  send("j")
  expect(field.text).toBe("jone\ntwo\nthree")
  expect(list.active).toBe(0)
  send("esc")
  const before = field.buffer.cursor
  send("j")
  expect(field.buffer.cursor).toBe(before)
  expect(list.active).toBe(1)
})
