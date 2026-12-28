import type { ResolvedConfig } from "@zaly/config"
import type { InputRouter, RoutedKey } from "@zaly/tui"
import type { ClipboardContent, ClipboardText } from "@zaly/tui/clipboard"
import type { Input } from "@zaly/tui/widgets/input"
import type { App } from "../src/app/app.ts"

import { defaultSettings } from "@zaly/config"
import { Emitter } from "@zaly/shared"
import { clipboard } from "@zaly/tui/clipboard"
import { defaultInputController } from "@zaly/tui/edit"
import { input } from "@zaly/tui/widgets/input"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { mockMountCtx } from "../../tui/test/renderer/mock.ts"
import { appActions } from "../src/app/actions.ts"
import { createComposer } from "../src/app/composer.ts"
import { createAppInput } from "../src/app/input.ts"

const textClipboard: { read: () => Promise<ClipboardContent | undefined> } = clipboard

async function fixture(
  opts: { enabled?: boolean; extras?: boolean; opt?: Partial<ResolvedConfig["vim"]["opt"]> } = {}
) {
  const settings: ResolvedConfig["vim"] = {
    ...defaultSettings.vim,
    ...opts,
    opt: { ...defaultSettings.vim.opt, ...opts.opt },
  }
  const events = new Emitter<{ refresh: {}; update: {} }>()
  const yank = vi.fn(async () => {})
  const ctx = mockMountCtx("ui")
  const router = ctx.input.events as InputRouter
  const app = {
    $: { vim: settings },
    config: Object.assign(events, { state: { $: {} } }),
    renderer: { input: router, mountCtx: () => ctx, terminal: { rows: 24 } },
    state: {},
    yank,
  } as unknown as App
  const inputs = await createAppInput(app)
  Object.defineProperty(app, "vim", { get: () => inputs.vim })
  return { app, events, inputs, settings, yank }
}

function press(field: Input, ...keys: string[]) {
  field.focus()
  for (const token of keys) {
    const event: RoutedKey = {
      alt: false,
      ctrl: false,
      meta: false,
      name: token,
      pattern: token,
      shift: false,
      stopped: false,
      stop() {
        this.stopped = true
      },
      text: token.length === 1 ? token : undefined,
    }
    field.controller.capture?.(event, field.view)
    if (!event.stopped) field.controller.key(event, field.view)
  }
}

test("Vim is disabled by default and config updates enable it in Insert mode", async () => {
  const { app, events, settings } = await fixture()
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  expect(field.controller).toBe(defaultInputController)
  settings.enabled = true
  await events.emit("update")
  field.controller.focus?.(field.view)
  expect(app.vim).toBeDefined()
  expect(app.vim!.mode).toBe("insert")
  expect(field.cursorStyle).toBe("bar")
})

test("unrelated refreshes retain mode, register, draft and undo history", async () => {
  const { app, events } = await fixture({ enabled: true })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  const controller = field.controller
  const vim = app.vim!
  field.replace("word", 0)
  press(field, "esc", "y", "i", "w")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "word" })
  await events.emit("refresh")
  expect(field.controller).toBe(controller)
  expect(vim.mode).toBe("normal")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "word" })
  expect(field.buffer.text).toBe("word")
  field.undo()
  expect(field.buffer.text).toBe("")
})

test("disabling and re-enabling starts a fresh Insert controller without losing edits", async () => {
  const { app, events, settings } = await fixture({ enabled: true })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  const controller = field.controller
  press(field, "a", "b", "c", "esc")
  settings.enabled = false
  await events.emit("update")
  expect(field.controller).toBe(defaultInputController)
  expect(field.buffer.text).toBe("abc")
  settings.enabled = true
  await events.emit("refresh")
  expect(field.controller).not.toBe(controller)
  field.controller.focus?.(field.view)
  expect(app.vim!.mode).toBe("insert")
  expect(field.buffer.text).toBe("abc")
  field.undo()
  expect(field.buffer.text).toBe("")
})

test("a disabled setting wins over an in-flight lazy import", async () => {
  const { app, inputs, settings } = await fixture()
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  settings.enabled = true
  const enabling = inputs.update()
  settings.enabled = false
  const disabling = inputs.update()
  await Promise.all([enabling, disabling])
  expect(field.controller).toBe(defaultInputController)
  settings.enabled = true
  await inputs.update()
  field.controller.focus?.(field.view)
  expect(app.vim!.mode).toBe("insert")
})

test("concurrent enable refreshes reuse one controller", async () => {
  const { app, inputs, settings } = await fixture()
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  settings.enabled = true
  const first = inputs.update()
  const second = inputs.update()
  await first
  const controller = field.controller
  const factory = app.renderer.input.controllerFactory
  press(field, "esc")
  await second
  expect(field.controller).toBe(controller)
  expect(app.vim!.mode).toBe("normal")
  expect(app.renderer.input.controllerFactory).toBe(factory)
})

test("clipboard forwarding is quiet, follows live settings, and includes cuts", async () => {
  const { app, events, settings, yank } = await fixture({ enabled: true })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  field.replace("one two", 0)
  press(field, "esc", "y", "i", "w")
  await app.vim!.waitForIdle()
  expect(yank).toHaveBeenCalledWith("one", { notify: false })
  yank.mockClear()
  settings.opt.clipboard = ""
  await events.emit("update")
  press(field, "y", "i", "w")
  await app.vim!.waitForIdle()
  expect(yank).not.toHaveBeenCalled()
  await expect(app.vim!.getRegister()).resolves.toMatchObject({ text: "one" })
  settings.opt.clipboard = "unnamedplus"
  await events.emit("update")
  press(field, "d", "w")
  await app.vim!.waitForIdle()
  expect(yank).toHaveBeenCalledWith("one ", { notify: false })
  expect(field.buffer.text).toBe("two")
})

test("clipboard setting routes puts, while explicit plus bypasses a disabled setting", async () => {
  const read = vi.spyOn(textClipboard, "read").mockResolvedValue({ kind: "text", text: "external" })
  try {
    const { app, events, settings } = await fixture({ enabled: true })
    const composer = await createComposer(app)
    const field = composer.ui.mount(app.renderer.mountCtx("ui"))
    const vim = app.vim!
    field.replace("one", 0)
    press(field, "esc", "y", "i", "w")
    await vim.waitForIdle()
    field.replace("X", 0)
    press(field, "p")
    await vim.waitForIdle()
    expect(read).toHaveBeenCalledWith()
    expect(field.buffer.text).toBe("Xexternal")
    settings.opt.clipboard = ""
    await events.emit("update")
    read.mockClear()
    field.replace("X", 0)
    press(field, "p")
    expect(field.buffer.text).toBe("Xone")
    expect(read).not.toHaveBeenCalled()
    field.replace("X", 0)
    press(field, '"', "+", "p")
    await vim.waitForIdle()
    expect(read).toHaveBeenCalledOnce()
    expect(field.buffer.text).toBe("Xexternal")
  } finally {
    read.mockRestore()
  }
})

test("changing drafts during a system clipboard read discards the delayed put", async () => {
  const pending = Promise.withResolvers<ClipboardText>()
  const read = vi.spyOn(textClipboard, "read").mockReturnValue(pending.promise)
  try {
    const { app } = await fixture({ enabled: true })
    const composer = await createComposer(app)
    const field = composer.ui.mount(app.renderer.mountCtx("ui"))
    field.replace("old", 0)
    press(field, "esc", "p")
    field.replace("new draft")
    pending.resolve({ kind: "text", text: "late" })
    await app.vim!.waitForIdle()
    expect(field.buffer.text).toBe("new draft")
  } finally {
    pending.resolve({ kind: "text", text: "late" })
    read.mockRestore()
  }
})

test("app Vim configuration reaches composer and other mounted inputs", async () => {
  const { app, events, settings } = await fixture({ enabled: true })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  const other = input({ value: "word", cursor: 0 }).mount(app.renderer.mountCtx("ui"))
  try {
    expect(other.controller).not.toBe(field.controller)
    press(field, "esc")
    expect(app.vim!.mode).toBe("normal")
    other.focus()
    expect(app.vim!.mode).toBe("insert")
    press(other, "esc", '"', "a", "y", "i", "w")
    await expect(app.vim!.getRegister("a")).resolves.toMatchObject({ text: "word" })
    field.focus()
    expect(app.vim!.mode).toBe("normal")
    settings.enabled = false
    await events.emit("update")
    expect(field.controller).toBe(defaultInputController)
    expect(other.controller).toBe(defaultInputController)
    settings.enabled = true
    await events.emit("update")
    expect(field.controller).not.toBe(defaultInputController)
    expect(other.controller).not.toBe(defaultInputController)
    expect(field.controller).not.toBe(other.controller)
  } finally {
    other.unmount()
    other.buffer.remove()
    field.unmount()
    field.buffer.remove()
  }
})

test.each(["p", "P"])("Vim %s pastes clipboard images as attachment fragments", async (key) => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-vim-image-"))
  const path = join(dir, "image.png")
  writeFileSync(
    path,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0u8AAAAASUVORK5CYII=",
      "base64"
    )
  )
  const read = vi
    .spyOn(textClipboard, "read")
    .mockResolvedValue({ kind: "image", path, type: "image/png" })
  const { app } = await fixture({ enabled: true })
  const field = input({ value: "X", cursor: 0 }).mount(app.renderer.mountCtx("ui"))
  try {
    press(field, "esc", "2", key)
    await app.vim!.waitForIdle()
    expect(read).toHaveBeenCalledWith()
    expect(field.buffer.text).toBe(key === "p" ? "X\uFFFC\uFFFC" : "\uFFFC\uFFFCX")
    expect(field.text).toContain("[Image #1]")
    expect(field.text).toContain("[Image #2]")
    expect(field.buffer.objects.map(({ object }) => object.data)).toEqual([
      expect.objectContaining({ type: "image", path }),
      expect.objectContaining({ type: "image", path }),
    ])
    field.undo()
    expect(field.buffer.text).toBe("X")
    field.redo()
    expect(field.consume().attachments).toHaveLength(2)
  } finally {
    field.unmount()
    field.buffer.remove()
    read.mockRestore()
    rmSync(dir, { force: true, recursive: true })
  }
})

test("Vim image puts use the focused input's attachment policy like Ctrl-V", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-vim-image-"))
  const path = join(dir, "image.png")
  writeFileSync(
    path,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0u8AAAAASUVORK5CYII=",
      "base64"
    )
  )
  const read = vi
    .spyOn(textClipboard, "read")
    .mockResolvedValue({ kind: "image", path, type: "image/png" })
  const { app } = await fixture({ enabled: true })
  const field = input({ value: "X", cursor: 0, canAttach: () => false }).mount(
    app.renderer.mountCtx("ui")
  )
  try {
    press(field, "esc", "p")
    await app.vim!.waitForIdle()
    expect(field.buffer.text).toBe(`X${path}`)
    expect(field.buffer.objects).toHaveLength(0)
  } finally {
    field.unmount()
    field.buffer.remove()
    read.mockRestore()
    rmSync(dir, { force: true, recursive: true })
  }
})

test.each(["p", "P"])(
  "Vim %s collapses large clipboard text and repeats puts without expanding",
  async (key) => {
    const text = "first\r\nsecond"
    const normalized = "first\nsecond"
    const read = vi.spyOn(textClipboard, "read").mockResolvedValue({ kind: "text", text })
    const { app } = await fixture({ enabled: true })
    const field = input({ value: "X", cursor: 0, pasteMaxLines: 1 }).mount(
      app.renderer.mountCtx("ui")
    )
    try {
      press(field, "esc", key)
      await app.vim!.waitForIdle()
      expect(field.text).toContain("[Pasted text #1 +2 lines]")
      press(field, key)
      await app.vim!.waitForIdle()
      expect(field.buffer.objects).toHaveLength(2)
      expect(field.buffer.objects.map(({ object }) => object.data)).toEqual([
        { type: "paste", text: normalized },
        { type: "paste", text: normalized },
      ])
      press(field, "z", "o")
      expect(field.buffer.objects).toHaveLength(1)
      expect(field.text).toContain(normalized)
      field.undo()
      expect(field.buffer.objects).toHaveLength(2)
      expect(field.consume()).toEqual({
        value: key === "p" ? `X${normalized}${normalized}` : `${normalized}${normalized}X`,
        attachments: [],
      })
    } finally {
      field.unmount()
      field.buffer.remove()
      read.mockRestore()
    }
  }
)

test("queued Vim clipboard reads keep their target policy without calling Input.readClipboard", async () => {
  const { app } = await fixture({ enabled: true, opt: { clipboard: "unnamedplus" } })
  const a = input({ pasteMaxLines: 1 }).mount(app.renderer.mountCtx("ui"))
  const b = input({ pasteMaxLines: 10 }).mount(app.renderer.mountCtx("ui"))
  const widgetRead = vi.fn(async () => {
    throw new Error("widget clipboard path must not be used")
  })
  a.readClipboard = widgetRead
  b.readClipboard = widgetRead
  const pending = Promise.withResolvers<ClipboardText>()
  const text = "One line\nTwo lines"
  const spy = vi
    .spyOn(textClipboard, "read")
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ kind: "text", text })
  try {
    a.focus()
    const first = app.vim!.getRegister("+")
    b.focus()
    const second = app.vim!.getRegister("+")
    pending.resolve({ kind: "text", text })
    expect(await first).toMatchObject({
      fragment: { lines: [[{ type: "object", data: { type: "paste", text } }]] },
    })
    const value = await second
    expect(value?.text).toBe(text)
    expect(value?.fragment).toBeUndefined()
    expect(widgetRead).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
    a.view.remove()
    b.view.remove()
  }
})

test("the CLI enables extras for aligned puts, blank lines, and paste expansion", async () => {
  const { app } = await fixture({ enabled: true, opt: { clipboard: "" } })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  const vim = app.vim!
  vim.opt.expandtab = true
  vim.opt.shiftwidth = 2
  field.replace("word", 0)
  press(field, "esc", "y", "i", "w")
  field.replace("  target", 2)
  press(field, ">", "p")
  await vim.waitForIdle()
  expect(field.text).toBe("  target\n    word")
  const cursor = field.buffer.cursor
  press(field, "[", " ")
  expect(field.text).toBe("  target\n\n    word")
  expect(field.buffer.cursor).toBe(cursor + 1)
  field.replace("", 0)
  field.paste("one\ntwo\nthree\nfour\nfive\nsix")
  field.buffer.cursor = 0
  expect(field.text).toContain("[Pasted text")
  press(field, "z", "o")
  expect(field.text).toBe("one\ntwo\nthree\nfour\nfive\nsix")
  expect(await vim.getRegister()).toMatchObject({ text: "word" })
  field.unmount()
  field.buffer.remove()
})

test("config opt diffs update the existing Vim without overwriting runtime-only changes", async () => {
  const { app, events, settings } = await fixture({ enabled: true, extras: false })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  const vim = app.vim!
  const controller = field.controller
  field.replace("word", 0)
  press(field, "esc", '"', "a", "y", "i", "w", "i", "X", "esc")
  vim.opt.leader = ","
  settings.opt.shiftwidth = 3
  settings.opt.wrap = false
  await events.emit("update")
  expect(app.vim).toBe(vim)
  expect(field.controller).toBe(controller)
  expect(vim.opt.shiftwidth).toBe(3)
  expect(vim.opt.wrap).toBe(false)
  expect(vim.opt.leader).toBe(",")
  expect(vim.mode).toBe("normal")
  expect(await vim.getRegister("a")).toMatchObject({ text: "word" })
  press(field, "u")
  expect(field.text).toBe("word")
  await events.emit("refresh")
  expect(vim.opt.leader).toBe(",")
  settings.opt.leader = ";"
  await events.emit("update")
  expect(vim.opt.leader).toBe(";")
  field.unmount()
  field.buffer.remove()
})

test("initialmode config changes affect new inputs without changing existing input modes", async () => {
  const { app, events, settings } = await fixture({ enabled: true, opt: { initialmode: "insert" } })
  const firstComposer = await createComposer(app)
  const first = firstComposer.ui.mount(app.renderer.mountCtx("ui"))
  first.focus()
  expect(app.vim!.mode).toBe("insert")
  settings.opt.initialmode = "normal"
  await events.emit("update")
  expect(app.vim!.mode).toBe("insert")
  const secondComposer = await createComposer(app)
  const second = secondComposer.ui.mount(app.renderer.mountCtx("ui"))
  second.focus()
  expect(app.vim!.mode).toBe("normal")
  first.focus()
  expect(app.vim!.mode).toBe("insert")
  first.unmount()
  second.unmount()
  first.buffer.remove()
  second.buffer.remove()
})

test("extras toggle live without recreating Vim, duplicating maps, or deleting plugin overrides", async () => {
  const { app, events, settings } = await fixture({ enabled: true, extras: false })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  const vim = app.vim!
  expect(vim.maps.some((map) => map.keys === "zo")).toBe(false)
  settings.extras = true
  await events.emit("update")
  const count = vim.maps.length
  expect(vim.maps.some((map) => map.keys === "zo")).toBe(true)
  await events.emit("refresh")
  expect(vim.maps).toHaveLength(count)
  const custom = () => undefined
  const off = vim.map("j", custom)
  settings.extras = false
  await events.emit("update")
  expect(app.vim).toBe(vim)
  expect(vim.maps.some((map) => map.keys === "zo")).toBe(false)
  expect(vim.resolve(["j"], "normal").exact?.mapping).toBe(custom)
  off()
  field.unmount()
  field.buffer.remove()
})

test("application controls do not override native Vim editing keys", async () => {
  const { app } = await fixture({ enabled: true })
  const composer = await createComposer(app)
  const ctx = app.renderer.mountCtx("ui")
  ctx.actions.register(appActions({ app }))
  const copy = vi.fn()
  ctx.actions.register({ "app.copy": { fn: copy } })
  const field = composer.ui.mount(ctx)
  field.replace("XYZ\nabc", 5)
  field.focus()
  const send = (name: string) =>
    app.renderer.input.dispatch({
      type: "key",
      event: {
        name,
        ctrl: true,
        alt: false,
        meta: false,
        shift: false,
      },
    })
  send("y")
  expect(field.text).toBe("XYZ\naYbc")
  expect(copy).not.toHaveBeenCalled()
  field.replace("abc\nXYZ", 1)
  send("e")
  expect(field.text).toBe("aYbc\nXYZ")
  field.unmount()
  field.buffer.remove()
})

test.each(["insert", "normal"] as const)(
  "composer Ctrl-U/Ctrl-D scroll the stream in Vim %s mode",
  async (mode) => {
    const { app } = await fixture({ enabled: true, opt: { initialmode: mode } })
    const stream = { scrollUp: vi.fn(), scrollDown: vi.fn() }
    Object.assign(app.renderer, { stream })
    const composer = await createComposer(app)
    const ctx = app.renderer.mountCtx("ui")
    ctx.actions.register(appActions({ app }))
    const field = composer.ui.mount(ctx)
    field.replace("draft", 2)
    field.focus()
    for (const name of ["u", "d"])
      app.renderer.input.dispatch({
        type: "key",
        event: {
          name,
          ctrl: true,
          alt: false,
          meta: false,
          shift: false,
        },
      })
    expect(stream.scrollUp).toHaveBeenCalledOnce()
    expect(stream.scrollDown).toHaveBeenCalledOnce()
    expect(field.text).toBe("draft")
    expect(field.buffer.cursor).toBe(2)
    expect(field.mode).toBe(mode)
    field.unmount()
    field.buffer.remove()
  }
)

test("composer Tab and newline actions use live configured Vim editing policy", async () => {
  const { app, events, settings } = await fixture({
    enabled: true,
    opt: { autoindent: true, expandtab: true, tabwidth: 2 },
  })
  const composer = await createComposer(app)
  const field = composer.ui.mount(app.renderer.mountCtx("ui"))
  field.replace("x", 1)
  field.actions["input.insertTab"]()
  expect(field.text).toBe("x ")
  field.replace("  one", 5)
  field.actions["input.insertNewline"]()
  expect(field.text).toBe("  one\n  ")
  settings.opt.autoindent = false
  settings.opt.expandtab = false
  settings.opt.tabwidth = 4
  await events.emit("update")
  field.replace("x", 1)
  field.actions["input.insertTab"]()
  expect(field.text).toBe("x\t")
  field.actions["input.insertNewline"]()
  expect(field.text).toBe("x\t\n")
  field.unmount()
  field.buffer.remove()
})
