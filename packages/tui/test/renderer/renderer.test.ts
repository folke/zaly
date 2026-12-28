import { EventEmitter } from "node:events"
import { describe, expect, test, vi } from "vitest"
import { Node } from "../../src/core/node.ts"
import { defaultInputController } from "../../src/edit/controller.ts"
import { createRenderer } from "../../src/renderer/index.ts"
import { Vim } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { MockReader, MockWriter } from "./mock.ts"

async function renderer() {
  return createRenderer({
    hookSignals: false,
    stdin: new MockReader(),
    stdout: new MockWriter(40, 20),
  })
}

test("waiting for a scheduled paint does not request another frame", async () => {
  const r = await renderer()
  r.start()
  try {
    await r.render()
    const before = r.stats.get().render
    const pending = r.waitForPaint()
    expect(pending).toBeUndefined()
    await pending
    expect(r.stats.get().render).toBe(before)

    r.stream.invalidate()
    const paint = r.waitForPaint()
    expect(paint).toBeDefined()
    await paint
    expect(r.stats.get().render).toBe(before + 1)
  } finally {
    r.stop()
  }
})

test("an async render finishing after stop cannot repaint or hide the shell cursor", async () => {
  const stdout = new MockWriter(40, 20)
  const r = await createRenderer({ hookSignals: false, stdin: new MockReader(), stdout })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  class DeferredNode extends Node {
    protected override async _render(): Promise<string[]> {
      entered.resolve()
      await release.promise
      return ["late render"]
    }
  }
  r.ui.add(() => new DeferredNode({}))
  r.start()
  await entered.promise
  r.stop()
  stdout.clear()
  release.resolve()
  await r.waitForPaint()
  expect(stdout.all).toBe("")
})

test.each([false, true])(
  "renderer does not register process error handlers (hookSignals=%s)",
  async (hookSignals) => {
    const r = await createRenderer({
      hookSignals,
      stdin: new MockReader(),
      stdout: new MockWriter(),
    })
    const rejectionListeners = process.listeners("unhandledRejection")
    const exceptionListeners = process.listeners("uncaughtException")
    for (let i = 0; i < 2; i++) {
      r.start()
      r.start()
      try {
        expect(process.listeners("unhandledRejection")).toEqual(rejectionListeners)
        expect(process.listeners("uncaughtException")).toEqual(exceptionListeners)
      } finally {
        r.stop()
      }
      expect(process.listeners("unhandledRejection")).toEqual(rejectionListeners)
      expect(process.listeners("uncaughtException")).toEqual(exceptionListeners)
    }
  }
)

test("negotiates Kitty Shift+Enter and restores keyboard mode during terminal handoff", async () => {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true })
  const stdout = new MockWriter()
  const r = await createRenderer({ altScreen: true, hookSignals: false, stdin, stdout })
  const composer = input({ cursor: 2, value: "hi" })
  const submitted: string[] = []
  composer.on("submit", ({ value }) => submitted.push(value))
  r.ui.root.add(composer)
  r.start()
  try {
    expect(stdout.all).toContain("\x1b[?u")
    expect(stdout.all).not.toContain("\x1b[>1u")
    stdin.emit("data", "\x1b[?0u")
    await r.render()
    expect(stdout.all).toContain("\x1b[>1u")
    r.input.focus(composer)
    stdin.emit("data", "\x1b[13;2u")
    expect(composer.text).toBe("hi\n")
    stdin.emit("data", "\r")
    expect(submitted).toEqual(["hi\n"])

    stdout.clear()
    await r.withTerminal(async () => {
      expect(stdout.all).toMatch(/\x1b\[<1u[\s\S]*\x1b\[\?1049l/)
      stdout.clear()
    })
    expect(stdout.all).toMatch(/\x1b\[\?1049h[\s\S]*\x1b\[\?u/)
    stdin.emit("data", "\x1b[?0u")
    await r.render()
    expect(stdout.all).toContain("\x1b[>1u")
  } finally {
    r.stop()
  }
  expect(stdout.all).toMatch(/\x1b\[<1u[\s\S]*\x1b\[\?1049l/)
})

test("requests tmux extended keys when Kitty negotiation gets no reply", async () => {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true })
  const stdout = new MockWriter()
  const r = await createRenderer({ hookSignals: false, stdin, stdout })
  Object.defineProperty(r.queries, "isTmux", { value: true })
  const keyboard = vi.spyOn(r.queries, "keyboardFlags").mockResolvedValue(undefined)
  const composer = input({ cursor: 2, value: "hi" })
  r.ui.root.add(composer)
  r.start()
  try {
    await r.render()
    expect(stdout.all).toContain("\x1b[>4;2m")
    expect(stdout.all).not.toContain("\x1b[>1u")
    r.input.focus(composer)
    stdin.emit("data", "\x1b[27;2;13~")
    expect(composer.text).toBe("hi\n")
  } finally {
    r.stop()
    keyboard.mockRestore()
  }
  expect(stdout.all).toContain("\x1b[>4;0m")
})

test("does not enable Kitty keyboard mode after the renderer stops", async () => {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true })
  const stdout = new MockWriter()
  const r = await createRenderer({ hookSignals: false, stdin, stdout })
  r.start()
  stdin.emit("data", "\x1b[?0u")
  r.stop()
  await Promise.resolve()
  expect(stdout.all).not.toContain("\x1b[>1u")
  expect(stdout.all).not.toContain("\x1b[<1u")
})

test("withTerminal pauses painting and restores the mounted UI after failure", async () => {
  const stdout = new MockWriter(40, 20)
  const r = await createRenderer({ hookSignals: false, stdin: new MockReader(), stdout })
  const n = input({ value: "before" })
  r.ui.root.add(n)
  r.start()
  try {
    await r.render()
    await expect(
      r.withTerminal(async () => {
        expect(n.mounted).toBe(true)
        expect(stdout.all).toContain("\x1b_Ga=d,d=a,q=2\x1b\\")
        expect(stdout.all).not.toContain("\x1b_Ga=d,d=A,q=2\x1b\\")
        stdout.clear()
        n.buffer.load("after")
        await r.render()
        expect(stdout.all).toBe("")
        throw new Error("editor failed")
      })
    ).rejects.toThrow("editor failed")
    await r.render()
    expect(n.mounted).toBe(true)
    expect(stdout.all).toContain("after")
    expect(stdout.all).not.toContain("\x1b_Ga=d,d=A,q=2\x1b\\")
  } finally {
    r.stop()
  }
  expect(stdout.all).toContain("\x1b_Ga=d,d=A,q=2\x1b\\")
})

test("stdin inactivity ends an unfinished paste without cutting off active chunks", async () => {
  const stdin = new EventEmitter()
  const r = await createRenderer({ hookSignals: false, stdin, stdout: new MockWriter() })
  r.start()
  const dispatch = vi.spyOn(r.input, "dispatch")
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  try {
    stdin.emit("data", "\x1b[200~hello")
    vi.advanceTimersByTime(750)
    stdin.emit("data", " world")
    vi.advanceTimersByTime(750)
    expect(dispatch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(250)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith({ text: "hello world", type: "paste" })
    stdin.emit("data", "x")
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "key" }))
  } finally {
    r.stop()
    vi.useRealTimers()
  }
})

describe("renderer mouse routing", () => {
  test("routes scroll to stream scrolling and left drag to selection", async () => {
    const r = await renderer()
    const scroll = vi.spyOn(r.stream, "scroll").mockResolvedValue(undefined)

    r.input.dispatch({
      alt: false,
      ctrl: false,
      deltaY: 1,
      kind: "scroll",
      meta: false,
      shift: false,
      type: "mouse",
      x: 1,
      y: 1,
    })
    expect(scroll).toHaveBeenCalledWith(1)
    expect(r.selection.selection).toBeUndefined()

    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "down",
      meta: false,
      shift: false,
      type: "mouse",
      x: 2,
      y: 3,
    })
    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "drag",
      meta: false,
      shift: false,
      type: "mouse",
      x: 5,
      y: 6,
    })

    expect(r.selection.selection).toMatchObject({
      from: { col: 2, row: 3 },
      surface: "screen",
      to: { col: 5, row: 6 },
    })
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  test("esc clears active selection", async () => {
    const r = await renderer()
    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "down",
      meta: false,
      shift: false,
      type: "mouse",
      x: 2,
      y: 3,
    })
    r.input.dispatch({
      alt: false,
      button: "left",
      ctrl: false,
      kind: "drag",
      meta: false,
      shift: false,
      type: "mouse",
      x: 5,
      y: 6,
    })
    expect(r.selection.selection).toBeDefined()

    r.input.dispatch({
      event: { alt: false, ctrl: false, meta: false, name: "esc", shift: false },
      type: "key",
    })

    expect(r.selection.selection).toBeUndefined()
  })
})

test("mount contexts share a live controller factory across renderer surfaces", async () => {
  const r = await renderer()
  const a = input().mount(r.mountCtx("ui"))
  const b = input().mount(r.mountCtx("overlay"))
  try {
    const vim = new Vim()
    r.input.controllerFactory = () => vim.controller()
    expect(a.controller).not.toBe(defaultInputController)
    expect(b.controller).not.toBe(defaultInputController)
    expect(a.controller).not.toBe(b.controller)
    a.focus()
    expect(vim.focus).toBe(a.view)
    r.input.controllerFactory = undefined
    expect(a.controller).toBe(defaultInputController)
    expect(b.controller).toBe(defaultInputController)
    expect(vim.focus).toBeUndefined()
  } finally {
    a.unmount()
    b.unmount()
    a.buffer.remove()
    b.buffer.remove()
    r.stop()
  }
})
