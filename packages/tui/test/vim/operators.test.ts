import type { VimOptions, VimOperator } from "../../src/vim/types.ts"

import { afterEach, expect, test, vi } from "vitest"
import { graphemes, TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, vimKeys } from "../../src/vim/index.ts"

const buffers: TextBuffer[] = []
afterEach(() => {
  for (const buffer of buffers.splice(0)) buffer.remove()
})

function setup(text: string, opts: VimOptions = {}) {
  const buffer = new TextBuffer({ text, cursor: 0 })
  buffers.push(buffer)
  const vim = new Vim({ ...opts, opt: { initialMode: "normal", ...opts.opt } })
  const view = new BufferView(buffer, { tabWidth: opts.opt?.tabWidth ?? 4 })
  const controller = vim.controller()
  controller.focus!(view)
  const send = (keys: string) => {
    for (const token of vimKeys(keys)) {
      const key = {
        alt: false,
        ctrl: token.startsWith("ctrl-"),
        meta: false,
        shift: false,
        name: token,
        pattern: token,
        text: [...graphemes.segment(token)].length === 1 ? token : undefined,
        stopped: false,
        stop() {
          this.stopped = true
        },
      }
      controller.capture!(key, view)
      if (!key.stopped) controller.key(key, view)
    }
  }
  return { buffer, vim, view, send }
}

test.each(["2>>", "gUG", "g~G", "3J", "3gJ"])(
  "%s preserves marker identities, payloads, and registers",
  async (keys) => {
    const onYank = vi.fn()
    const { buffer, vim, send } = setup("one\n", { onYank })
    buffer.cursor = buffer.length
    const image = buffer.insertObject({
      type: "image",
      path: "/tmp/image.png",
      data: new Uint8Array([1, 2]),
    })
    buffer.insert("two\nthree")
    buffer.cursor = 0
    send('"ayiw')
    const before = buffer.text
    const object = buffer.objects[0].object
    const register = await vim.getRegister()
    onYank.mockClear()
    send(keys)
    expect(buffer.objects).toHaveLength(1)
    expect(buffer.objects[0].object.id).toBe(image.id)
    expect(buffer.objects[0].object.data).toBe(object.data)
    expect(await vim.getRegister()).toEqual(register)
    expect(await vim.getRegister("a")).toEqual(register)
    expect(onYank).not.toHaveBeenCalled()
    send("u")
    expect(buffer.text).toBe(before)
    expect(buffer.objects[0].object.id).toBe(image.id)
    expect(buffer.objects[0].object.data).toBe(object.data)
  }
)

test("indentation uses target-view tab width and supports spaces and shift rounding", () => {
  const { buffer, vim, view, send } = setup("   one\ntwo", { opt: { tabWidth: 8, shiftWidth: 2 } })
  view.configure({ tabWidth: 4 })
  send(">>")
  expect(buffer.text).toBe("\t one\ntwo")
  vim.opt.expandTab = true
  vim.opt.shiftRound = true
  send(">>")
  expect(buffer.text).toBe("      one\ntwo")
  send("<lt><lt>")
  expect(buffer.text).toBe("    one\ntwo")
  vim.opt.shiftWidth = 0
  send("j>>")
  expect(buffer.text).toBe("    one\n    two")
})

test("indentation and case operations leave system clipboard providers untouched", async () => {
  const read = vi.fn(() => "clipboard")
  const write = vi.fn()
  const { buffer, vim, send } = setup("one two", {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read, write },
  })
  send(">>gUU<lt><lt>")
  await vim.waitForIdle()
  expect(buffer.text).toBe("ONE TWO")
  expect(read).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

test("generic operators can consume an explicit semantic target and repeat", async () => {
  const { buffer, vim, send } = setup("abcdef")
  const operator = vi.fn<VimOperator>((range, ctx) => {
    ctx.buf.setRange(ctx.buf.offsetAt(range.start), ctx.buf.offsetAt(range.end), "X")
    return { position: range.start }
  })
  vim.map("q", (ctx) =>
    ctx.api.operator(ctx.view, operator, (motion) => ({
      range: { start: motion.cursor, end: motion.buf.positionAt(motion.offset + motion.count) },
    }))
  )
  send("2q")
  expect(buffer.text).toBe("Xcdef")
  send(".")
  await vim.waitForIdle()
  expect(buffer.text).toBe("Xdef")
  expect(operator).toHaveBeenCalledTimes(2)
})

test("failed transform prefixes leave the draft and register unchanged", async () => {
  const { buffer, vim, send } = setup("One two")
  send("yiw>qgUqg~q<lt><esc>")
  expect(buffer.text).toBe("One two")
  expect(vim.mode).toBe("normal")
  expect(vim.operator).toBeUndefined()
  expect(await vim.getRegister()).toMatchObject({ text: "One" })
})

test("valid no-op transforms become the repeat recipe", async () => {
  const { buffer, vim, send } = setup("ONE two")
  send("xugUiw")
  expect(buffer.text).toBe("ONE two")
  send("w.")
  await vim.waitForIdle()
  expect(buffer.text).toBe("ONE TWO")
})

test.each(["shiftWidth", "expandTab", "shiftRound", "joinSpaces"] as const)(
  "invalid %s options are rejected",
  (key) => {
    const { vim } = setup("one")
    expect(() => Reflect.set(vim.opt, key, key === "shiftWidth" ? -1 : "yes")).toThrow(
      `Invalid Vim ${key}`
    )
  }
)

test("redo without an available history entry does not restore an old line-operation cursor", () => {
  const { buffer, send } = setup("one")
  send(">>u<ctrl-r>ll")
  const cursor = buffer.cursor
  send("<ctrl-r>")
  expect(buffer.cursor).toBe(cursor)
})
