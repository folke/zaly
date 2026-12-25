import type { VimOptions, VimRegister } from "../../src/vim/index.ts"

import { afterEach, expect, test, vi } from "vitest"
import { graphemes, TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, registerExtras, vimKeys } from "../../src/vim/index.ts"

const buffers: TextBuffer[] = []
afterEach(() => {
  for (const buffer of buffers.splice(0)) buffer.remove()
})

function setup(text: string, opts: VimOptions = {}, extras = true) {
  const buffer = new TextBuffer({ text, cursor: 0 })
  buffers.push(buffer)
  const vim = new Vim({
    ...opts,
    opt: { initialmode: "normal", expandtab: true, shiftwidth: 2, ...opts.opt },
  })
  if (extras) registerExtras(vim)
  const view = new BufferView(buffer, { tabWidth: opts.opt?.tabwidth ?? 4 })
  const controller = vim.controller()
  controller.focus!(view)
  const send = (keys: string) => {
    for (const token of vimKeys(keys)) {
      const key = {
        alt: token.startsWith("alt-"),
        ctrl: token.startsWith("ctrl-"),
        meta: token.startsWith("meta-"),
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
  const seed = (register: VimRegister, name = '"') => {
    const off = vim.map("q", (ctx) => ctx.yank(register))
    send(`"${name}q`)
    off()
  }
  return { buffer, vim, view, send, seed }
}

test("clean Vim has no extras and registration is opt-in", () => {
  const { vim, buffer, send } = setup("one", {}, false)
  const keys = [
    "]p",
    "[p",
    ">p",
    ">P",
    "<lt>p",
    "<lt>P",
    "]<space>",
    "[<space>",
    "zo",
    "zO",
    "<A-j>",
    "<A-k>",
  ]
  for (const key of keys) expect(vim.maps.some((map) => map.keys === key)).toBe(false)
  registerExtras(vim)
  for (const key of keys) expect(vim.maps.some((map) => map.keys === key)).toBe(true)
  send(">>")
  expect(buffer.text).toBe("  one")
})

test.each([
  ["]p", "    first\n      nested\n    last"],
  ["[p", "    first\n      nested\n    last"],
  [">p", "      first\n        nested\n      last"],
  [">P", "      first\n        nested\n      last"],
  ["<lt>p", "  first\n    nested\n  last"],
  ["<lt>P", "  first\n    nested\n  last"],
] as const)(
  "%s puts linewise at the selected indentation without changing the register",
  async (keys, pasted) => {
    const onYank = vi.fn()
    const { buffer, vim, seed, send } = setup("    target\nend", { onYank })
    const register = { text: "  first\n    nested\n  last", linewise: false }
    seed(register, "a")
    const stored = await vim.getRegister("a")
    onYank.mockClear()
    send(`"a${keys}`)
    const above = keys === "[p" || keys.endsWith("P")
    expect(buffer.text).toBe(above ? `${pasted}\n    target\nend` : `    target\n${pasted}\nend`)
    expect(vim.mode).toBe("normal")
    expect(await vim.getRegister("a")).toEqual(stored)
    expect(onYank).not.toHaveBeenCalled()
    send("u")
    expect(buffer.text).toBe("    target\nend")
    send("<ctrl-r>")
    expect(buffer.text).toContain(pasted)
  }
)

test("counts copy the complete aligned payload and keep blank lines unindented", () => {
  const { buffer, seed, send } = setup("  target")
  seed({ text: "x\n\n  y\n", linewise: true })
  send("2]p")
  expect(buffer.text).toBe("  target\n  x\n\n    y\n  x\n\n    y")
})

test("less-indented puts clamp each line at zero", () => {
  const { buffer, seed, send } = setup("target")
  seed({ text: "  x\ny", linewise: false })
  send("<lt>p")
  expect(buffer.text).toBe("target\nx\ny")
})

test("puts use the target view's tab width and current shift options", () => {
  const { buffer, view, vim, seed, send } = setup("\t target", {
    opt: { expandtab: false, shiftwidth: 0 },
  })
  view.configure({ tabWidth: 8 })
  seed({ text: "x\n  y\n", linewise: true })
  send(">p")
  expect(buffer.text).toBe("\t target\n\t\t x\n\t\t   y")
  vim.opt.expandtab = true
  vim.opt.shiftround = true
  buffer.replace("   target", 0)
  send(">p")
  expect(buffer.text).toBe("   target\n        x\n        y")
})

test("dot realigns the original register at the new target", async () => {
  const { buffer, vim, seed, send } = setup("  one\n    two")
  seed({ text: "x", linewise: false })
  send(">p")
  expect(buffer.text).toBe("  one\n    x\n    two")
  send("j.")
  await vim.waitForIdle()
  expect(buffer.text).toBe("  one\n    x\n    two\n      x")
})

test.each(["]<space>", "[<space>"])(
  "%s adds counted blank lines without moving off the current character",
  async (keys) => {
    const { buffer, vim, send } = setup("  abc\nnext")
    buffer.cursor = 3
    send(`2${keys}`)
    const above = keys.startsWith("[")
    expect(buffer.text).toBe(above ? "\n\n  abc\nnext" : "  abc\n\n\nnext")
    expect(buffer.cursor).toBe(above ? 5 : 3)
    expect(buffer.text[buffer.cursor]).toBe("b")
    expect(vim.mode).toBe("normal")
    send(".")
    await vim.waitForIdle()
    expect(buffer.cursor).toBe(above ? 7 : 3)
    expect(buffer.text[buffer.cursor]).toBe("b")
    send("u")
    expect(buffer.cursor).toBe(above ? 5 : 3)
  }
)

test.each(["]<space>", "[<space>"])("%s handles empty and unterminated last lines", (keys) => {
  const { buffer, send } = setup("")
  send(keys)
  expect(buffer.text).toBe("\n")
  buffer.replace("one", 1)
  send(keys)
  expect(buffer.text).toBe(keys.startsWith("[") ? "\none" : "one\n")
  expect(buffer.text[buffer.cursor]).toBe("n")
})

test("extras preserve normal shift operators and uppercase P behavior", () => {
  const { buffer, seed, send } = setup("one\ntwo")
  seed({ text: "X", linewise: false })
  send(">j")
  expect(buffer.text).toBe("  one\n  two")
  send("u2>>")
  expect(buffer.text).toBe("  one\n  two")
  send("<lt><lt>")
  expect(buffer.text).toBe("one\n  two")
  send("P")
  expect(buffer.text).toBe("Xone\n  two")
})

test("rich clipboard puts reuse prepared fragments and preserve attachment payloads", async () => {
  const source = new TextBuffer()
  const image = { type: "image", path: "/tmp/image.png", data: new Uint8Array([1, 2]) }
  source.insertObject(image)
  const fragment = source.extract()
  source.remove()
  const read = vi.fn(() => fragment)
  const write = vi.fn()
  const { buffer, vim, send } = setup("  target", {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read, write },
  })
  send("]p")
  await vim.waitForIdle()
  expect(buffer.objects).toHaveLength(1)
  expect(buffer.objects[0].object.data).toBe(image)
  expect(buffer.text).toBe("  target\n  \ufffc")
  send(".")
  await vim.waitForIdle()
  expect(buffer.objects).toHaveLength(2)
  expect(buffer.objects[1].object.data).toBe(image)
  expect(buffer.objects[1].object.id).not.toBe(buffer.objects[0].object.id)
  expect(read).toHaveBeenCalledTimes(2)
  expect(write).not.toHaveBeenCalled()
  send("u")
  expect(buffer.objects).toHaveLength(1)
})

test("blank lines and expansion leave registers and clipboard untouched", async () => {
  const read = vi.fn(() => "clipboard")
  const write = vi.fn()
  const { buffer, vim, send } = setup("a", {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read, write },
  })
  buffer.cursor = buffer.length
  buffer.insertObject({ type: "paste", text: "one\ntwo" })
  buffer.cursor = 0
  send("]<space>zO")
  await vim.waitForIdle()
  expect(buffer.text).toBe("aone\ntwo\n")
  expect(buffer.cursor).toBe(0)
  expect(read).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

test("empty registers do not insert blank lines", () => {
  const { buffer, seed, send } = setup("one")
  seed({ text: "", linewise: false })
  send("]p")
  expect(buffer.text).toBe("one")
})

test("blank-line extras retain a caret on an atomic attachment", () => {
  const { buffer, send } = setup("")
  const image = buffer.insertObject({ type: "image", path: "/tmp/image.png" })
  buffer.cursor = 0
  send("[<space>]<space>")
  expect(buffer.text).toBe("\n\ufffc\n")
  expect(buffer.cursor).toBe(1)
  expect(buffer.objectAt(buffer.cursor)?.id).toBe(image.id)
})

test("delayed aligned puts do not edit an externally changed draft", async () => {
  let finish!: (value: string) => void
  const content = new Promise<string>((resolve) => {
    finish = resolve
  })
  const read = vi.fn(() => content)
  const { buffer, vim, send } = setup("  target", {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read, write() {} },
  })
  send(">p")
  buffer.replace("changed", 0)
  finish("old clipboard")
  await vim.waitForIdle()
  expect(buffer.text).toBe("changed")
})

test("Alt-J/K move a whole logical line without changing indentation or its caret column", () => {
  const { buffer, vim, send } = setup("  one\n\ttwo\nthree")
  buffer.cursor = 3
  send("<A-j>")
  expect(buffer.text).toBe("\ttwo\n  one\nthree")
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 3, line: 1 })
  expect(vim.mode).toBe("normal")
  send("<A-k>")
  expect(buffer.text).toBe("  one\n\ttwo\nthree")
  expect(buffer.cursor).toBe(3)
})

test("counted line moves are one undo step and redo restores the moved caret", () => {
  const { buffer, send } = setup("one\ntwo\nthree\nfour")
  buffer.cursor = 1
  send("3<A-j>")
  expect(buffer.text).toBe("two\nthree\nfour\none")
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 1, line: 3 })
  send("u")
  expect(buffer.text).toBe("one\ntwo\nthree\nfour")
  expect(buffer.cursor).toBe(1)
  send("<ctrl-r>")
  expect(buffer.text).toBe("two\nthree\nfour\none")
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 1, line: 3 })
})

test("linewise Visual movement retains the whole selected block, columns, and mode", () => {
  const { buffer, vim, send } = setup("one\ntwo\nthree\nfour\nfive")
  buffer.cursor = 1
  send("Vj<A-j>")
  expect(buffer.text).toBe("three\none\ntwo\nfour\nfive")
  expect(buffer.selection).toEqual({ anchor: 6, head: 14 })
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 1, line: 2 })
  expect(vim.mode).toBe("visual")
  send("<A-j>")
  expect(buffer.text).toBe("three\nfour\none\ntwo\nfive")
  expect(buffer.selection).toEqual({ anchor: 11, head: 19 })
  send("<A-k><A-k>")
  expect(buffer.text).toBe("one\ntwo\nthree\nfour\nfive")
  expect(buffer.selection).toEqual({ anchor: 0, head: 8 })
  expect(vim.mode).toBe("visual")
})

test("backward characterwise selection follows its lines without becoming linewise", () => {
  const { buffer, vim, send } = setup("one\ntwo\nthree\nfour")
  buffer.cursor = 5
  send("vk<A-j>")
  expect(buffer.text).toBe("three\none\ntwo\nfour")
  expect(buffer.selection).toEqual({ anchor: 12, head: 7 })
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 1, line: 1 })
  expect(vim.mode).toBe("visual")
  send("<A-k>")
  expect(buffer.text).toBe("one\ntwo\nthree\nfour")
  expect(buffer.selection).toEqual({ anchor: 6, head: 1 })
})

test("out-of-range moves do not partly move a line/block or add undo entries", () => {
  const { buffer, send } = setup("one\ntwo\nthree")
  send("<A-k>3<A-j>")
  expect(buffer.text).toBe("one\ntwo\nthree")
  expect(buffer.cursor).toBe(0)
  expect(buffer.saveHistory().undo).toHaveLength(0)
  send("Vj2<A-j>")
  const before = buffer.snapshot()
  send("<A-k>")
  expect(buffer.snapshot()).toEqual(before)
  expect(buffer.saveHistory().undo).toHaveLength(0)
})

test("line moving preserves attachment identities and payloads, and never accesses registers", async () => {
  const read = vi.fn(() => "clipboard")
  const write = vi.fn()
  const { buffer, vim, send } = setup("", {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read, write },
  })
  const data = { type: "image", path: "/tmp/image.png", bytes: new Uint8Array([1, 2]) }
  const object = buffer.insertObject(data)
  buffer.insert("tail\nnext\nlast")
  buffer.cursor = 0
  send("<A-j>")
  expect(buffer.text).toBe("next\n\ufffctail\nlast")
  expect(buffer.objectAt(buffer.cursor)?.id).toBe(object.id)
  expect(buffer.objectAt(buffer.cursor)?.data).toBe(data)
  send("u")
  expect(buffer.text).toBe("\ufffctail\nnext\nlast")
  expect(buffer.objects[0].object.id).toBe(object.id)
  expect(buffer.objects[0].object.data).toBe(data)
  await vim.waitForIdle()
  expect(read).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

test("line moving carries literal empty lines and a final empty row", () => {
  const { buffer, send } = setup("one\n\ntwo\n")
  buffer.cursor = 4
  send("<A-j>")
  expect(buffer.text).toBe("one\ntwo\n\n")
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 0, line: 2 })
  send("<A-j>")
  expect(buffer.text).toBe("one\ntwo\n\n")
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 0, line: 3 })
  send("u")
  expect(buffer.text).toBe("one\n\ntwo\n")
})

test("Alt movement is not registered in Insert mode", () => {
  const { buffer, vim, send } = setup("one\ntwo")
  send("i<A-j><A-k>")
  expect(buffer.text).toBe("one\ntwo")
  expect(vim.mode).toBe("insert")
})

test("moveLines API validates deltas and does not edit an Insert-mode view", () => {
  const { buffer, vim, view } = setup("one\ntwo")
  expect(() => vim.api.moveLines(view, 1.5)).toThrow("Invalid Vim line move")
  expect(vim.api.moveLines(view, 0)).toBe(false)
  vim.api.setMode(view, "insert")
  expect(vim.api.moveLines(view, 1)).toBe(false)
  expect(buffer.text).toBe("one\ntwo")
})

test("wrapped display rows and Unicode do not change logical line move boundaries", () => {
  const { buffer, view, send } = setup("first\n😀élong line\nlast")
  view.configure({ width: 4, wrap: "char" })
  buffer.cursor = buffer.offsetAt({ line: 1, column: 2 })
  send("<A-k>")
  expect(buffer.text).toBe("😀élong line\nfirst\nlast")
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 2, line: 0 })
  expect(buffer.text.slice(buffer.cursor, buffer.after(buffer.cursor))).toBe("é")
})

test("gv tracks a moved Visual block and restores its original position after undo", () => {
  const { buffer, vim, send } = setup("one\ntwo\nthree\nfour")
  send("Vj<A-j><esc>gv")
  expect(buffer.text).toBe("three\none\ntwo\nfour")
  expect(buffer.selection).toEqual({ anchor: 6, head: 14 })
  expect(vim.mode).toBe("visual")
  send("<esc>ugv")
  expect(buffer.text).toBe("one\ntwo\nthree\nfour")
  expect(buffer.selection).toEqual({ anchor: 0, head: 8 })
  expect(vim.mode).toBe("visual")
})

test("a count moves the selected block upward as one unit", () => {
  const { buffer, vim, send } = setup("zero\none\ntwo\nthree\nfour")
  buffer.cursor = buffer.offsetAt({ line: 2, column: 1 })
  send("Vj2<A-k>")
  expect(buffer.text).toBe("two\nthree\nzero\none\nfour")
  expect(buffer.selection).toEqual({ anchor: 0, head: 10 })
  expect(buffer.positionAt(buffer.cursor)).toEqual({ column: 1, line: 1 })
  expect(vim.mode).toBe("visual")
})

test.each([
  ["]p", 4],
  ["[p", 4],
  [">p", 6],
  [">P", 6],
  ["<lt>p", 2],
  ["<lt>P", 2],
] as const)("%s normalizes whitespace-only pasted rows to empty rows", async (keys, width) => {
  for (const expandTab of [true, false]) {
    const { buffer, vim, seed, send } = setup("    target", { opt: { expandtab: expandTab } })
    const text = "first\n   \n\t \t\n\nlast\n"
    seed({ text, linewise: true }, "a")
    send(`"a${keys}`)
    const indent = expandTab
      ? " ".repeat(width)
      : "\t".repeat(Math.floor(width / 4)) + " ".repeat(width % 4)
    const pasted = `${indent}first\n\n\n\n${indent}last`
    expect(buffer.text).toBe(
      keys === "[p" || keys.endsWith("P") ? `${pasted}\n    target` : `    target\n${pasted}`
    )
    expect(await vim.getRegister("a")).toMatchObject({ text, linewise: true })
    send("u")
    expect(buffer.text).toBe("    target")
  }
})

test("whitespace before a pasted attachment is indentation, not an empty row", () => {
  const { buffer, seed, send } = setup("    target")
  const data = { type: "image", path: "/tmp/image.png" }
  seed({
    text: " \ufffc\n",
    linewise: true,
    fragment: {
      lines: [
        [
          { text: " ", type: "text" },
          { data, id: 1, type: "object" },
        ],
        [],
      ],
    },
  })
  send("]p")
  expect(buffer.text).toBe("    target\n    \ufffc")
  expect(buffer.objects).toHaveLength(1)
  expect(buffer.objects[0].object.data).toBe(data)
})

test.each(["]p", "[p", ">p", ">P", "<lt>p", "<lt>P"])(
  "%s treats a leading whitespace-only row exactly like a leading empty row",
  (keys) => {
    const whitespace = setup("    target")
    whitespace.seed({ text: " \t \n  content\n", linewise: true })
    whitespace.send(keys)
    const empty = setup("    target")
    empty.seed({ text: "\n  content\n", linewise: true })
    empty.send(keys)
    expect(whitespace.buffer.text).toBe(empty.buffer.text)
  }
)

test.each(
  (
    [
      ["y0", "one two", 5, "one t", false],
      ["yiw", "one two", 5, "two", false],
      ["yy", "one\ntwo", 2, "one\n", true],
      ["2yy", "one\ntwo\nthree", 2, "one\ntwo\n", true],
      ["yip", "one\ntwo\n\nlast", 5, "one\ntwo\n", true],
      ["2y2w", "one two three four five six", 2, "e two three four ", false],
    ] as const
  ).map(([keys, text, cursor, value, linewise]) => ({ cursor, keys, linewise, text, value }))
)(
  "extras $keys preserves the pre-yank caret and captures the correct range",
  async ({ keys, text, cursor, value, linewise }) => {
    const { buffer, vim, send } = setup(text)
    buffer.cursor = cursor
    send(keys)
    expect(buffer.text).toBe(text)
    expect(buffer.cursor).toBe(cursor)
    expect(vim.mode).toBe("normal")
    expect(await vim.getRegister()).toMatchObject({ text: value, linewise })
    expect(buffer.saveHistory().undo).toHaveLength(0)
  }
)

test.each(
  (
    [
      ["vll", "abcdef", 2, 4, "cde", false],
      ["vhh", "abcdef", 4, 2, "cde", false],
      ["Vj", "one\ntwo\nthree", 1, 5, "one\ntwo\n", true],
      ["Vk", "one\ntwo\nthree", 5, 1, "one\ntwo\n", true],
    ] as const
  ).map(([select, text, start, cursor, value, linewise]) => ({
    cursor,
    linewise,
    select,
    start,
    text,
    value,
  }))
)(
  "extras Visual $select keeps the active endpoint on yank",
  async ({ select, text, start, cursor, value, linewise }) => {
    const { buffer, vim, send } = setup(text)
    buffer.cursor = start
    send(select)
    expect(buffer.cursor).toBe(cursor)
    send("y")
    expect(buffer.text).toBe(text)
    expect(buffer.cursor).toBe(cursor)
    expect(buffer.selection).toBeUndefined()
    expect(vim.mode).toBe("normal")
    expect(await vim.getRegister()).toMatchObject({ text: value, linewise })
  }
)

test("extras yank retains rich register fragments, clipboard IO, and the range highlight", async () => {
  const write = vi.fn()
  const { buffer, vim, view, send } = setup("one ", {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read: () => undefined, write },
  })
  const data = { type: "image", path: "/tmp/image.png" }
  buffer.cursor = buffer.length
  const object = buffer.insertObject(data)
  buffer.cursor = 4
  send('"ay0')
  expect(buffer.cursor).toBe(4)
  expect(await vim.getRegister("a")).toMatchObject({ text: "one ", linewise: false })
  expect(write).not.toHaveBeenCalled()
  send("yy")
  await vim.waitForIdle()
  expect(buffer.cursor).toBe(4)
  expect(buffer.objects[0].object.id).toBe(object.id)
  expect(buffer.objects[0].object.data).toBe(data)
  expect(write).toHaveBeenCalledOnce()
  const register = await vim.getRegister()
  expect(
    register?.fragment?.lines.flat().some((part) => part.type === "object" && part.data === data)
  ).toBe(true)
  expect(view.highlights.length).toBeGreaterThan(0)
})

test("removing extras restores the clean yank operator's cursor behavior", async () => {
  const { buffer, vim, send } = setup("one two", {}, false)
  const off = registerExtras(vim)
  buffer.cursor = 5
  send("yiw")
  expect(buffer.cursor).toBe(5)
  off()
  send("yiw")
  expect(buffer.cursor).toBe(4)
  expect(await vim.getRegister()).toMatchObject({ text: "two" })
})

test("extras leave the already cursor-preserving Y builtin unchanged", async () => {
  const { buffer, vim, send } = setup("one two", {}, false)
  const original = vim.resolve(["Y"], "normal").exact
  registerExtras(vim)
  expect(vim.resolve(["Y"], "normal").exact).toEqual(original)
  buffer.cursor = 1
  send("Y")
  expect(buffer.cursor).toBe(1)
  expect(await vim.getRegister()).toMatchObject({ text: "ne two", linewise: false })
})

test("indentation operators and aligned puts share explicit view policy above Vim defaults", async () => {
  const h = setup("   one")
  h.vim.opt.expandtab = false
  h.vim.opt.shiftwidth = 8
  h.vim.opt.shiftround = false
  h.view.configure({ expandTab: true, shiftRound: true, shiftWidth: 2, tabWidth: 4 })
  h.send(">>")
  expect(h.buffer.text).toBe("    one")
  h.send("yy")
  h.buffer.replace("  target", 0)
  h.send(">p")
  await h.vim.waitForIdle()
  expect(h.buffer.text).toBe("  target\n    one")
  h.view.configure({ expandTab: undefined, shiftRound: undefined, shiftWidth: undefined })
  h.buffer.replace("   one", 0)
  h.send(">>")
  expect(h.buffer.text).toBe("\t\t   one")
})
