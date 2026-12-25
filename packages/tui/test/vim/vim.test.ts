import type { RoutedKey } from "../../src/input/router.ts"
import type { VimOptions } from "../../src/vim/types.ts"

import { expect, test, vi } from "vitest"
import { graphemes, TextBuffer } from "../../src/input/buffer.ts"
import { defaultInputController } from "../../src/input/controller.ts"
import { BufferView } from "../../src/input/view.ts"
import { yank } from "../../src/vim/index.ts"
import { Vim } from "../../src/vim/vim.ts"

function setup(value = "", cursor = 0, opts: VimOptions = {}, registry?: Vim) {
  const buffer = new TextBuffer({ cursor, text: value })
  const view = new BufferView(buffer)
  const vim = registry ?? new Vim({ ...opts, opt: { initialmode: "normal", ...opts.opt } })
  const controller = vim.controller()
  controller.focus!(view)
  const press = (...keys: string[]) => {
    let event: RoutedKey | undefined
    for (const token of keys) {
      event = {
        alt: token.startsWith("alt-"),
        ctrl: token.startsWith("ctrl-"),
        meta: false,
        name: token,
        pattern: token,
        shift: false,
        stopped: false,
        stop() {
          this.stopped = true
        },
        text: token.length === 1 || token === "😀" ? token : undefined,
      }
      controller.capture!(event, view)
      if (!event.stopped) controller.key(event, view)
    }
    return event!
  }
  const send = (text: string) =>
    press(...Array.from(graphemes.segment(text), (part) => part.segment))
  return { buffer, controller, press, send, view, vim }
}

test("Vim starts in Insert mode with a native bar cursor", () => {
  const { controller, vim } = setup("", 0, { opt: { initialmode: "insert" } })
  expect(vim.mode).toBe("insert")
  expect(controller.cursorStyle).toBe("bar")
})

test("normal mode consumes unbound text and editing keys but leaves application shortcuts", () => {
  const { buffer, press, vim } = setup("abc")
  expect(press("q").stopped).toBe(true)
  expect(press("delete").stopped).toBe(true)
  expect(press("ctrl-w").stopped).toBe(true)
  expect(press("ctrl-c").stopped).toBe(false)
  expect(press("enter").stopped).toBe(false)
  expect(press("esc").stopped).toBe(false)
  expect(buffer.text).toBe("abc")
  expect(vim.mode).toBe("normal")
})

test("insert sessions are a single undo step even across grouping timeouts", () => {
  const { buffer, press, send, vim } = setup("abc")
  send("iXY")
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10_000)
  try {
    send("Z")
  } finally {
    now.mockRestore()
  }
  press("esc")
  expect(buffer.text).toBe("XYZabc")
  expect(buffer.cursor).toBe(2)
  expect(vim.mode).toBe("normal")
  send("u")
  expect(buffer.text).toBe("abc")
  press("ctrl-r")
  expect(buffer.text).toBe("XYZabc")
})

test("initial insert mode and detach close the undo group without losing history", () => {
  const { buffer, controller, send, view } = setup("", 0, { opt: { initialmode: "insert" } })
  send("abc")
  controller.detach!(view)
  defaultInputController.key(
    { text: "!", stop() {}, ctrl: false, alt: false, meta: false } as RoutedKey,
    view
  )
  buffer.undo()
  expect(buffer.text).toBe("abc")
  buffer.undo()
  expect(buffer.text).toBe("")
})

test.each([
  ["dw", "one two three", 0, "two three"],
  ["de", "one two", 0, " two"],
  ["dh", "abc", 1, "bc"],
  ["dl", "abc", 1, "ac"],
  ["d$", "one two\nnext", 4, "one \nnext"],
  ["d0", "one two", 4, "two"],
  ["dd", "one\ntwo\nthree", 4, "one\nthree"],
  ["dd", "one\ntwo", 4, "one"],
  ["dj", "one\ntwo\nthree", 0, "three"],
  ["dk", "one\ntwo\nthree", 4, "three"],
  ["diw", "one two three", 5, "one  three"],
  ["daw", "one two three", 5, "one three"],
  ["di(", "call(a + b)", 7, "call()"],
  ["da(", "call(a + b)", 7, "call"],
  ['di"', 'say "hello" now', 7, 'say "" now'],
] as const)("%s resolves its range correctly", (command, value, cursor, expected) => {
  const { buffer, send, vim } = setup(value, cursor)
  send(command)
  expect(buffer.text).toBe(expected)
  expect(vim.mode).toBe("normal")
  buffer.undo()
  expect(buffer.text).toBe(value)
})

test("pending operators cancel without changes and external edits invalidate them", () => {
  const { buffer, press, send, vim } = setup("one two")
  send("2d")
  expect(vim.mode).toBe("operator")
  press("esc")
  expect(vim.mode).toBe("normal")
  expect(buffer.text).toBe("one two")
  send("dz")
  expect(vim.mode).toBe("normal")
  send("d")
  buffer.replace("new")
  send("w")
  expect(buffer.text).toBe("new")
  expect(vim.mode).toBe("normal")
})

test("counts before operators and motions multiply, and zero remains a motion", () => {
  const { buffer, send } = setup("one two three four five six seven")
  send("2d3w")
  expect(buffer.text).toBe("seven")
  buffer.undo()
  send("3w0")
  expect(buffer.cursor).toBe(0)
})

test.each(["cw", "ciw", "cc"])("%s and following inserted text undo together", (command) => {
  const { buffer, press, send, vim } = setup("one two")
  send(command)
  expect(vim.mode).toBe("insert")
  send("NEW")
  press("esc")
  expect(buffer.text).toBe(command === "cc" ? "NEW" : "NEW two")
  send("u")
  expect(buffer.text).toBe("one two")
})

test("yank writes the unnamed register and optional host clipboard hook", async () => {
  const onYank = vi.fn()
  const { buffer, send, vim } = setup("one two", 0, { onYank })
  send("yiw")
  expect(buffer.text).toBe("one two")
  await expect(vim.getRegister()).resolves.toMatchObject({ linewise: false, text: "one" })
  expect(onYank).toHaveBeenCalledWith(expect.objectContaining({ linewise: false, text: "one" }))
  send("$p")
  expect(buffer.text).toBe("one twoone")
  send("u")
  expect(buffer.text).toBe("one two")
})

test("linewise yank and paste work for an unterminated last line", () => {
  const { buffer, send } = setup("one\ntwo", 4)
  send("yyp")
  expect(buffer.text).toBe("one\ntwo\ntwo")
  send("uP")
  expect(buffer.text).toBe("one\ntwo\ntwo")
})

test("visual motions and text objects supply the existing selection to operators", async () => {
  const { buffer, press, send, vim } = setup("one two", 5)
  send("viw")
  expect(vim.mode).toBe("visual")
  expect(buffer.selection).toEqual({ anchor: 4, head: 7 })
  expect(buffer.cursor).toBe(6)
  send("y")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "two" })
  expect(buffer.selection).toBeUndefined()
  buffer.cursor = 0
  send("vld")
  expect(buffer.text).toBe("e two")
  send("u")
  buffer.cursor = 2
  send("vhd")
  expect(buffer.text).toBe("o two")
  press("esc")
})

test("visual line selection, change and repeated yank operate on whole lines", async () => {
  const { buffer, press, send, vim } = setup("one\ntwo\nthree")
  send("Vjy")
  await expect(vim.getRegister()).resolves.toMatchObject({ linewise: true, text: "one\ntwo\n" })
  send("VjcX")
  press("esc")
  expect(buffer.text).toBe("X\nthree")
  send("u")
  expect(buffer.text).toBe("one\ntwo\nthree")
})

test("logical vertical motions retain the preferred column across short lines", () => {
  const { buffer, send } = setup("abcdef\nx\nabcdef", 4)
  send("jj")
  expect(buffer.cursor).toBe(13)
  send("kk")
  expect(buffer.cursor).toBe(4)
})

test("motions and operators respect Unicode graphemes", () => {
  const { buffer, send } = setup("a😀e\u0301b", 1)
  send("lx")
  expect(buffer.text).toBe("a😀b")
  send("u")
  expect(buffer.text).toBe("a😀e\u0301b")
  send("dh")
  expect(buffer.text).toBe("ae\u0301b")
})

test("nested and empty delimiter text objects resolve safely", () => {
  const { buffer, press, send, vim } = setup("a(b(c)d)e", 4)
  send("d2i(")
  expect(buffer.text).toBe("a()e")
  buffer.replace("call()", 5)
  send("ci(X")
  expect(vim.mode).toBe("insert")
  press("esc")
  expect(buffer.text).toBe("call(X)")
})

test("function mappings compose custom objects, motions, and operators", async () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  registry.map(
    "ic",
    () => ({ range: { start: { line: 0, column: 6 }, end: { line: 0, column: 9 } } }),
    { mode: ["o", "v"] }
  )
  registry.map("q", () => ({ position: { line: 0, column: 0 } }))
  registry.map(
    "U",
    () => ({
      operator: (range, { buf }) => {
        const start = buf.offsetAt(range.start)
        const end = buf.offsetAt(range.end)
        buf.replaceRange(start, end, buf.text.slice(start, end).toUpperCase())
      },
    }),
    { mode: ["n", "o", "v"] }
  )
  const { buffer, send, vim } = setup("<code>abc</code>", 7, {}, registry)
  send("yic")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "abc" })
  send("Uic")
  expect(buffer.text).toBe("<code>ABC</code>")
  send("q")
  expect(buffer.cursor).toBe(0)
  send("dw")
  expect(buffer.text).not.toBe("<code>ABC</code>")
})

test("matching mappings override built-ins without changing other registries", async () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  registry.map("w", (ctx) => ({ position: ctx.buf.positionAt(6) }))
  registry.map(
    "y",
    () => ({
      operator: (range, ctx) => {
        ctx.yank({
          linewise: false,
          text: `custom:${ctx.buf.text.slice(ctx.buf.offsetAt(range.start), ctx.buf.offsetAt(range.end))}`,
        })
      },
    }),
    { mode: ["n", "v", "o"] }
  )
  const { buffer, send, vim } = setup("one two", 0, {}, registry)
  send("w")
  expect(buffer.cursor).toBe(6)
  send("yiw")
  expect(buffer.text).toBe("one two")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "custom:two" })
  const other = setup("one two")
  other.send("w")
  expect(other.buffer.cursor).toBe(4)
  expect(yank).toBeTypeOf("function")
})

test("change word on its final character does not consume the next word", () => {
  const { buffer, press, send } = setup("a two")
  send("cwX")
  press("esc")
  expect(buffer.text).toBe("X two")
})

test("Escape retains a Visual-line caret on text, not on the newline", () => {
  const { buffer, press, send } = setup("one\ntwo")
  send("V")
  expect(buffer.cursor).toBe(0)
  press("esc")
  expect(buffer.cursor).toBe(0)
})

test("named registers retain independent values and prefix selection is one command", async () => {
  const { buffer, send, vim } = setup("one two")
  send('"ayiw')
  await expect(vim.getRegister("a")).resolves.toMatchObject({ text: "one" })
  send("wyiw")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "two" })
  await expect(vim.getRegister("a")).resolves.toMatchObject({ text: "one" })
  buffer.replace("X", 0)
  send('"ap')
  expect(buffer.text).toBe("Xone")
  send("p")
  expect(buffer.text).toBe("Xonetwo")
})

test("black-hole cuts preserve every register and do not write the clipboard", async () => {
  const write = vi.fn()
  const { buffer, send, vim } = setup("one two", 0, {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read: () => "", write },
  })
  send('"ayiw')
  send('"_dw')
  await vim.waitForIdle()
  expect(buffer.text).toBe("two")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "one" })
  await expect(vim.getRegister("a")).resolves.toMatchObject({ text: "one" })
  expect(write).not.toHaveBeenCalled()
})

test("explicit clipboard reads and writes work when it is not the default register", async () => {
  const read = vi.fn(() => "external")
  const write = vi.fn()
  const { buffer, send, vim } = setup("one", 0, { clipboard: { read, write } })
  send('"+yiw')
  await vim.waitForIdle()
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ linewise: false, text: "one" }))
  buffer.replace("X", 0)
  send('"+p')
  await vim.waitForIdle()
  expect(buffer.text).toBe("Xexternal")
  expect(read).toHaveBeenCalledOnce()
})

test("unnamedplus uses current clipboard contents and named registers bypass it", async () => {
  let clipboard = ""
  const write = vi.fn((value: { text: string }) => {
    clipboard = value.text
  })
  const { buffer, send, vim } = setup("one two", 0, {
    clipboard: { read: () => clipboard, write },
    opt: { clipboard: "unnamedplus" },
  })
  send("yiw")
  await vim.waitForIdle()
  expect(clipboard).toBe("one")
  send('w"ayiw')
  await vim.waitForIdle()
  expect(clipboard).toBe("one")
  clipboard = "external"
  buffer.replace("X", 0)
  send("p")
  await vim.waitForIdle()
  expect(buffer.text).toBe("Xexternal")
  vim.opt.clipboard = ""
  buffer.replace("X", 0)
  send("p")
  expect(buffer.text).toBe("Xtwo")
})

test("clipboard puts honor counts, normalize newlines, and retain linewise metadata", async () => {
  let clipboard = "line"
  const { buffer, send, vim } = setup("line", 0, {
    opt: { clipboard: "unnamedplus" },
    clipboard: {
      read: () => clipboard,
      write: (reg) => {
        clipboard = reg.text
      },
    },
  })
  send("yy")
  await vim.waitForIdle()
  buffer.replace("X", 0)
  send("2p")
  await vim.waitForIdle()
  expect(buffer.text).toBe("X\nline\nline")
  buffer.undo()
  expect(buffer.text).toBe("X")
  clipboard = "external\r\n"
  send("P")
  await vim.waitForIdle()
  expect(buffer.text).toBe("external\nX")
})

test.each(["edit", "editUndo", "move", "mode", "blur", "detach"] as const)(
  "a late clipboard read is discarded after %s",
  async (change) => {
    const pending = Promise.withResolvers<string>()
    const { buffer, controller, press, send, view, vim } = setup("abc", 0, {
      opt: { clipboard: "unnamedplus" },
      clipboard: { read: () => pending.promise, write() {} },
    })
    send("p")
    if (change === "edit" || change === "editUndo") buffer.insert("X")
    if (change === "editUndo") buffer.undo()
    if (change === "move") buffer.moveRight()
    if (change === "mode") send("i")
    if (change === "blur") controller.blur!(view)
    if (change === "detach") controller.detach!(view)
    pending.resolve("late")
    await vim.waitForIdle()
    expect(buffer.text).toBe(change === "edit" ? "Xabc" : "abc")
    press("esc")
  }
)

test("repeated puts remain ordered while the clipboard provider is still reading", async () => {
  const pending = Promise.withResolvers<string>()
  const { buffer, send, vim } = setup("X", 0, {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read: () => pending.promise, write() {} },
  })
  send("pp")
  pending.resolve("word")
  await vim.waitForIdle()
  expect(buffer.text).toBe("Xwordword")
  buffer.undo()
  expect(buffer.text).toBe("Xword")
  buffer.undo()
  expect(buffer.text).toBe("X")
})

test("clipboard failures are reported without changing text or losing local registers", async () => {
  const onError = vi.fn()
  const { buffer, send, vim } = setup("one", 0, {
    opt: { clipboard: "unnamedplus" },
    clipboard: {
      read: () => {
        throw new Error("read failed")
      },
      write: () => {
        throw new Error("write failed")
      },
    },
    onError,
  })
  send("yiw")
  await vim.waitForIdle()
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "one" })
  send("p")
  await vim.waitForIdle()
  expect(buffer.text).toBe("one")
  expect(onError).toHaveBeenCalledTimes(2)
})

test("clipboard reads wait for preceding writes", async () => {
  const written = Promise.withResolvers<void>()
  const read = vi.fn(() => "fresh")
  const { buffer, send, vim } = setup("one", 0, {
    opt: { clipboard: "unnamedplus" },
    clipboard: { read, write: () => written.promise },
  })
  send("yiwp")
  await Promise.resolve()
  expect(read).not.toHaveBeenCalled()
  written.resolve()
  await vim.waitForIdle()
  expect(buffer.text).toBe("ofreshne")
})

test("register prefixes support counts and cancel cleanly", async () => {
  const { buffer, press, send, vim } = setup("one two three")
  send('2"ayw')
  await expect(vim.getRegister("a")).resolves.toMatchObject({ text: "one two " })
  send('"b')
  press("esc")
  send("yiw")
  await expect(vim.getRegister("b")).resolves.toBeUndefined()
  send('"_')
  press("esc")
  send("dw")
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "one " })
  expect(buffer.text).toBe("two three")
})

test("invalid custom ranges fail before editing and clear pending state", () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  registry.map(
    "iq",
    () => ({ range: { start: { line: -1, column: 0 }, end: { line: 100, column: 0 } } }),
    { mode: "o" }
  )
  const { buffer, send, vim } = setup("safe", 0, {}, registry)
  expect(() => send("diq")).toThrow()
  expect(buffer.text).toBe("safe")
  expect(vim.mode).toBe("normal")
})

test.each([
  ["o", "one\ntwo", 1, "one\n\ntwo", 4],
  ["O", "one\ntwo", 5, "one\n\ntwo", 4],
  ["o", "one", 1, "one\n", 4],
  ["O", "one", 1, "\none", 0],
  ["o", "", 0, "\n", 1],
  ["O", "", 0, "\n", 0],
  ["o", "one\n", 1, "one\n\n", 4],
  ["o", "one\n", 4, "one\n\n", 5],
  ["O", "one\n", 4, "one\n\n", 4],
  ["o", "  one\nnext", 3, "  one\n  \nnext", 8],
  ["O", "  one\nnext", 3, "  \n  one\nnext", 2],
  ["o", "\tone", 2, "\tone\n\t", 6],
] as const)("%s opens a line in %j at %i", (...args) => {
  const [keys, value, cursor, expected, target] = args
  const { buffer, press, send, vim } = setup(value, cursor)
  send(keys)
  expect(vim.mode).toBe("insert")
  expect(buffer.text).toBe(expected)
  expect(buffer.cursor).toBe(target)
  send("XY")
  press("esc")
  expect(vim.mode).toBe("normal")
  expect(buffer.text).toBe(`${expected.slice(0, target)}XY${expected.slice(target)}`)
  send("u")
  expect(buffer.text).toBe(value)
  expect(buffer.cursor).toBe(cursor)
  press("ctrl-r")
  expect(buffer.text).toBe(`${expected.slice(0, target)}XY${expected.slice(target)}`)
})

test.each(["o", "O"])("Escape after %s keeps the caret on the new empty line", (keys) => {
  const { buffer, press, send } = setup("one\ntwo", 1)
  send(keys)
  const cursor = buffer.cursor
  press("esc")
  expect(buffer.cursor).toBe(cursor)
  expect(buffer.positionAt(cursor).column).toBe(0)
  send("u")
  expect(buffer.text).toBe("one\ntwo")
})

test.each(["ciw", "caw", "ciW", "caW"])("%s on an empty buffer enters Insert mode", (keys) => {
  const { buffer, press, send, vim } = setup()
  send(keys)
  expect(vim.mode).toBe("insert")
  expect(vim.operator).toBeUndefined()
  expect(buffer.text).toBe("")
  expect(buffer.cursor).toBe(0)
  send("hello")
  press("esc")
  expect(buffer.text).toBe("hello")
  send("u")
  expect(buffer.text).toBe("")
})

test("invalid and ambiguous character-find results fail without editing", () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  registry.map("q", () => ({ find: "invalid" }) as never)
  registry.map("Q", () => ({ find: "f", position: { line: 0, column: 0 } }))
  const { buffer, send, vim } = setup("safe", 0, {}, registry)
  expect(() => send("q")).toThrow("Invalid Vim character find")
  expect(() => send("Q")).toThrow("Ambiguous Vim mapping result")
  expect(buffer.text).toBe("safe")
  expect(vim.mode).toBe("normal")
})

test("an awaited find target uses literal punctuation instead of physical chord mappings", async () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  registry.map("<S-4>", () => ({ position: { line: 0, column: 0 } }))
  const { buffer, controller, send, view } = setup("a$b$c", 0, {}, registry)
  send("f")
  const event: RoutedKey = {
    alt: false,
    ctrl: false,
    meta: false,
    shift: true,
    name: "4",
    pattern: "shift-4",
    text: "$",
    stopped: false,
    stop() {
      this.stopped = true
    },
  }
  controller.capture!(event, view)
  expect(event.stopped).toBe(true)
  await registry.waitForIdle()
  expect(buffer.cursor).toBe(1)
})

test.each([
  ["a\n", false, true],
  ["abc", true, true],
  ["a\nb", true, false],
] as const)(
  "invalid final-empty ranges fail before editing (%j, %s, %s)",
  (value, linewise, eof) => {
    const registry = new Vim({ opt: { initialmode: "normal" } })
    registry.map(
      "iq",
      (ctx) => ({
        range: {
          start: { line: 0, column: 0 },
          end: ctx.buf.positionAt(eof ? ctx.buf.length : 1),
          linewise,
          finalEmpty: true,
        },
      }),
      { mode: "o" }
    )
    const { buffer, send, vim } = setup(value, 0, {}, registry)
    expect(() => send("diq")).toThrow("Invalid Vim final empty line")
    expect(buffer.text).toBe(value)
    expect(vim.mode).toBe("normal")
  }
)

test("custom operators receive terminal empty-line metadata from paragraph objects", () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  const apply = vi.fn()
  registry.map("q", () => ({ operator: apply }))
  const { buffer, send } = setup("one\n", 0, {}, registry)
  send("qap")
  expect(apply).toHaveBeenCalledWith(
    {
      start: { line: 0, column: 0 },
      end: { line: 1, column: 0 },
      linewise: true,
      finalEmpty: true,
    },
    expect.anything()
  )
  expect(buffer.text).toBe("one\n")
})

test("invalid and ambiguous replacement results fail without editing", () => {
  const registry = new Vim({ opt: { initialmode: "normal" } })
  registry.map("q", () => ({ replace: "invalid" }) as never)
  registry.map("Q", () => ({ replace: "character", find: "f" }))
  const { buffer, send, vim } = setup("safe", 0, {}, registry)
  expect(() => send("q")).toThrow("Invalid Vim replacement")
  expect(() => send("Q")).toThrow("Ambiguous Vim mapping result")
  expect(buffer.text).toBe("safe")
  expect(vim.mode).toBe("normal")
})

test("invalid and ambiguous repeat requests fail before editing", () => {
  const { buffer, send, vim } = setup("one two")
  vim.map("Q", () => ({ repeat: "invalid" }) as never)
  expect(() => send("Q")).toThrow("Invalid Vim change repeat")
  expect(buffer.text).toBe("one two")
  vim.map("Q", () => ({ repeat: "change", mode: "normal" }))
  expect(() => send("Q")).toThrow("Ambiguous Vim mapping result")
  expect(buffer.text).toBe("one two")
})

test("invalid and ambiguous Visual actions fail before editing", () => {
  const { buffer, send, vim } = setup("one two")
  vim.map("Q", () => ({ visual: "invalid" }) as never)
  expect(() => send("Q")).toThrow("Invalid Vim Visual action")
  expect(buffer.text).toBe("one two")
  vim.map("Q", () => ({ visual: "restore", mode: "normal" }))
  expect(() => send("Q")).toThrow("Ambiguous Vim mapping result")
  expect(buffer.text).toBe("one two")
})
