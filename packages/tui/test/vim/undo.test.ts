import type { VimOptions } from "../../src/vim/types.ts"

import { afterEach, expect, test } from "vitest"
import { graphemes, TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, vimKeys } from "../../src/vim/index.ts"

const buffers: TextBuffer[] = []
afterEach(() => {
  for (const buffer of buffers.splice(0)) buffer.remove()
})

function setup(text = "", opts: VimOptions = {}) {
  const buffer = new TextBuffer({ text, cursor: 0 })
  buffers.push(buffer)
  const vim = new Vim({ ...opts, opt: { initialMode: "normal", ...opts.opt } })
  const view = new BufferView(buffer)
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

test("breakUndo splits Insert edits without moving the caret or leaving Insert", () => {
  const { buffer, vim, view, send } = setup()
  send("iabc")
  const before = buffer.snapshot()
  vim.api.breakUndo(view)
  expect(buffer.snapshot()).toEqual(before)
  expect(vim.mode).toBe("insert")
  send("def<esc>u")
  expect(buffer.text).toBe("abc")
  expect(buffer.cursor).toBe(2)
  send("u")
  expect(buffer.text).toBe("")
  send("<ctrl-r>")
  expect(buffer.text).toBe("abc")
  expect(buffer.cursor).toBe(0)
  send("<ctrl-r>")
  expect(buffer.text).toBe("abcdef")
  expect(buffer.cursor).toBe(3)
})

test("punctuation mappings can insert and break undo using only API primitives", () => {
  const { buffer, vim, send } = setup()
  for (const key of [",", ".", ";"])
    vim.map(
      key,
      (ctx) => {
        ctx.api.insert(ctx.buf, key)
        ctx.api.breakUndo(ctx.view)
      },
      { mode: "i" }
    )
  send("ione,two.three;four<esc>")
  expect(buffer.text).toBe("one,two.three;four")
  send("u")
  expect(buffer.text).toBe("one,two.three;")
  send("u")
  expect(buffer.text).toBe("one,two.")
  send("u")
  expect(buffer.text).toBe("one,")
  send("u")
  expect(buffer.text).toBe("")
})

test("undo breaks preserve the complete semantic insertion for dot", async () => {
  const { buffer, vim, view, send } = setup("word next")
  send("iabc")
  vim.api.breakUndo(view)
  send("def<esc>w.")
  await vim.waitForIdle()
  expect(buffer.text).toBe("abcdefword abcdefnext")
  send("u")
  expect(buffer.text).toBe("abcdefword next")
  send("u")
  expect(buffer.text).toBe("abcword next")
})

test("counted insertion repeats the entire edit, not just its final undo block", () => {
  const { buffer, vim, view, send } = setup("end")
  send("3ia")
  vim.api.breakUndo(view)
  send("b<esc>")
  expect(buffer.text).toBe("abababend")
  send("u")
  expect(buffer.text).toBe("aend")
  send("u")
  expect(buffer.text).toBe("end")
})

test("a change command and pre-break typing remain one undo block", () => {
  const { buffer, vim, view, send } = setup("word next")
  buffer.cursor = 1
  send("ciwabc")
  vim.api.breakUndo(view)
  send("def<esc>u")
  expect(buffer.text).toBe("abc next")
  send("u")
  expect(buffer.text).toBe("word next")
  expect(buffer.cursor).toBe(1)
})

test("empty and repeated boundaries do not create empty undo entries", () => {
  const { buffer, vim, view, send } = setup("word")
  send("i")
  vim.api.breakUndo(view)
  vim.api.breakUndo(view)
  expect(buffer.saveHistory().undo).toHaveLength(0)
  send("a")
  vim.api.breakUndo(view)
  vim.api.breakUndo(view)
  send("<esc>")
  expect(buffer.saveHistory().undo).toHaveLength(1)
  send("u")
  expect(buffer.text).toBe("word")
})

test("undo breaks work before the first key in an initially Insert-mode view", () => {
  const { buffer, vim, view, send } = setup("", { opt: { initialMode: "insert" } })
  vim.api.breakUndo(view)
  send("abc<esc>u")
  expect(buffer.text).toBe("")
})

test("split blocks restore attachments and object identities", () => {
  const { buffer, vim, view, send } = setup()
  send("iA")
  vim.api.breakUndo(view)
  const data = { type: "image", path: "/tmp/image.png" }
  const object = buffer.insertObject(data)
  send("<esc>u")
  expect(buffer.text).toBe("A")
  expect(buffer.objects).toHaveLength(0)
  send("<ctrl-r>")
  expect(buffer.objects[0].object.id).toBe(object.id)
  expect(buffer.objects[0].object.data).toBe(data)
})

test("undo-break cursor metadata remains valid after the history limit is reached", () => {
  const { buffer, vim, view, send } = setup()
  for (let n = 0; n < 105; n++) buffer.insert("x")
  buffer.cursor = 1
  send("aA")
  vim.api.breakUndo(view)
  send("B<esc>uu")
  expect(buffer.text).toBe("x".repeat(105))
  expect(buffer.cursor).toBe(1)
  send("<ctrl-r>")
  expect(buffer.text).toBe(`xxA${"x".repeat(103)}`)
  expect(buffer.cursor).toBe(1)
})

test("outside Insert mode breakUndo only closes ordinary automatic typing groups", () => {
  const { buffer, vim, view } = setup()
  buffer.insert("a", "typing")
  vim.api.breakUndo(view)
  buffer.insert("b", "typing")
  expect(vim.mode).toBe("normal")
  buffer.undo()
  expect(buffer.text).toBe("a")
})

test("an API break in an insertion entry does not split a dot replay into multiple undo steps", async () => {
  const { buffer, vim, send } = setup("word next")
  vim.map("q", (ctx) => {
    ctx.api.setMode(ctx.view, "insert")
    ctx.api.insert(ctx.buf, "X")
    ctx.api.breakUndo(ctx.view)
  })
  send("qY<esc>w.")
  await vim.waitForIdle()
  expect(buffer.text).toBe("XYword XYnext")
  send("u")
  expect(buffer.text).toBe("XYword next")
})

test("punctuation RHS mappings can use the thin Ctrl-G u builtin", () => {
  const { buffer, vim, send } = setup()
  for (const key of [",", ".", ";"]) vim.map(key, `${key}<C-g>u`, { mode: "i" })
  send("ione,two.three;four<esc>u")
  expect(buffer.text).toBe("one,two.three;")
  send("u")
  expect(buffer.text).toBe("one,two.")
})
