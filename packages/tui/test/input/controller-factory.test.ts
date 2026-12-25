import type { InputController } from "../../src/input/controller.ts"
import type { InputRouter } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { defaultInputController } from "../../src/input/controller.ts"
import { Decoder } from "../../src/input/decoder.ts"
import { Vim } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function setup() {
  const ctx = mockMountCtx()
  const router = ctx.input.events as InputRouter
  const mount = (controller?: InputController) => {
    const field = input({ controller, value: "one two", cursor: 0 }).mount(ctx)
    cleanups.push(() => {
      field.unmount()
      field.buffer.remove()
    })
    return field
  }
  const send = (bytes: string) => {
    const decoder = new Decoder()
    for (const event of [...decoder.feed(bytes), ...decoder.flush()]) router.dispatch(event)
  }
  return { ctx, router, mount, send }
}

test("each inherited input gets its own cached adapter from the router factory", () => {
  const { router, mount } = setup()
  const vim = new Vim({ opt: { initialmode: "insert" } })
  const factory = vi.fn(() => vim.controller())
  router.controllerFactory = factory
  const a = mount(),
    b = mount()
  expect(factory).toHaveBeenCalledTimes(2)
  expect(a.controller).not.toBe(b.controller)
  expect(a.controller).toBe(a.controller)
  expect(a.cursorStyle).toBe("bar")
  expect(factory).toHaveBeenCalledTimes(2)
})

test("focus restores per-view Vim modes and named registers are shared", async () => {
  const { router, mount, send } = setup()
  const vim = new Vim({ opt: { initialmode: "insert" } })
  router.controllerFactory = () => vim.controller()
  const a = mount(),
    b = mount()
  a.focus()
  send("\x1b")
  expect(vim.mode).toBe("normal")
  send('"ayiw')
  b.focus()
  expect(vim.mode).toBe("insert")
  expect(b.cursorStyle).toBe("bar")
  b.buffer.replace("X", 0)
  send("\x1b")
  send('"ap')
  expect(b.buffer.text).toBe("Xone")
  await expect(vim.getRegister("a")).resolves.toMatchObject({ text: "one" })
  a.focus()
  expect(vim.mode).toBe("normal")
  expect(a.cursorStyle).toBe("block")
})

test("live factory changes switch existing inputs and preserve focus, text, and undo", () => {
  const { router, mount, send } = setup()
  const field = mount()
  field.focus()
  const vim = new Vim({ opt: { initialmode: "insert" } })
  const factory = () => vim.controller()
  router.controllerFactory = factory
  expect(vim.focus).toBe(field.view)
  send("abc\x1b")
  expect(field.buffer.text).toBe("abcone two")
  const adapter = field.controller
  router.controllerFactory = factory
  expect(field.controller).toBe(adapter)
  expect(vim.mode).toBe("normal")
  router.controllerFactory = undefined
  expect(field.controller).toBe(defaultInputController)
  expect(vim.focus).toBeUndefined()
  send("!")
  field.undo()
  expect(field.buffer.text).toBe("abcone two")
  field.undo()
  expect(field.buffer.text).toBe("one two")
})

test("explicit overrides opt out of global changes; clearing them resumes inheritance", () => {
  const { router, mount } = setup()
  const vim = new Vim({ opt: { initialmode: "insert" } })
  router.controllerFactory = () => vim.controller()
  const custom: InputController = { key() {}, attach: vi.fn(), detach: vi.fn() }
  const field = mount(custom)
  expect(custom.attach).toHaveBeenCalledTimes(1)
  const factory = vi.fn(() => vim.controller())
  router.controllerFactory = factory
  expect(field.controller).toBe(custom)
  expect(factory).not.toHaveBeenCalled()
  field.controller = undefined
  expect(custom.detach).toHaveBeenCalledOnce()
  expect(factory).toHaveBeenCalledOnce()
  const inherited = field.controller
  field.controller = defaultInputController
  expect(field.controller).toBe(defaultInputController)
  field.controller = undefined
  expect(field.controller).toBe(inherited)
  expect(factory).toHaveBeenCalledOnce()
})

test("unmounted inputs stop tracking global changes and resolve the latest factory on remount", () => {
  const { ctx, router, mount } = setup()
  const field = mount()
  field.unmount()
  const first = vi.fn(() => new Vim({ opt: { initialmode: "insert" } }).controller())
  router.controllerFactory = first
  expect(first).not.toHaveBeenCalled()
  field.mount(ctx)
  expect(first).toHaveBeenCalledOnce()
  const adapter = field.controller
  field.unmount()
  field.mount(ctx)
  expect(field.controller).toBe(adapter)
  expect(first).toHaveBeenCalledOnce()
})

test("changing a default cancels pending Vim work before replacing the adapter", async () => {
  const { router, mount, send } = setup()
  const pending = Promise.withResolvers<string>()
  const vim = new Vim({
    opt: { clipboard: "unnamedplus" },
    clipboard: { read: () => pending.promise, write() {} },
  })
  router.controllerFactory = () => vim.controller()
  const field = mount()
  field.focus()
  send("\x1bp")
  router.controllerFactory = undefined
  pending.resolve("late")
  await vim.waitForIdle()
  expect(field.buffer.text).toBe("one two")
})

test("disposed views no longer react to default factory changes", () => {
  const { router, mount } = setup()
  const field = mount()
  field.view.remove()
  const factory = vi.fn(() => new Vim({ opt: { initialmode: "insert" } }).controller())
  router.controllerFactory = factory
  expect(factory).not.toHaveBeenCalled()
})
