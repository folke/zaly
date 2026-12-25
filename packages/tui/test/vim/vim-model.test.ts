import type { RoutedKey } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { effect } from "../../src/core/reactive.ts"
import { TextBuffer } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { Vim, vimKeys } from "../../src/vim/index.ts"

afterEach(() => vi.useRealTimers())

function surface(vim: Vim, text = "one two") {
  const buf = new TextBuffer({ text, cursor: 0 })
  const view = new BufferView(buf)
  const controller = vim.controller()
  controller.attach!(view)
  const send = (keys: string) => {
    for (const token of vimKeys(keys)) {
      const key: RoutedKey = {
        alt: false,
        ctrl: false,
        meta: false,
        shift: false,
        name: token,
        pattern: token,
        text: token.length === 1 ? token : undefined,
        stopped: false,
        stop() {
          this.stopped = true
        },
      }
      controller.capture!(key, view)
      if (!key.stopped) controller.key(key, view)
    }
  }
  return { buf, view, controller, send }
}

test("mode reacts to focused view changes and retains each view's independent mode", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim)
  const b = surface(vim)
  const seen: (typeof vim.mode)[] = []
  const off = effect(() => {
    seen.push(vim.mode)
  })
  try {
    vim.focus = a.view
    a.send("i")
    vim.focus = b.view
    expect(vim.mode).toBe("normal")
    vim.focus = a.view
    expect(vim.mode).toBe("insert")
    a.controller.unmount!(a.view)
    expect(vim.mode).toBeUndefined()
    expect(seen).toEqual([undefined, "normal", "insert", "normal", "insert", undefined])
    a.controller.focus!(a.view)
    expect(vim.mode).toBe("insert")
  } finally {
    off()
  }
})

test("registers are shared by views but isolated between Vim instances", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim)
  const b = surface(vim, "X")
  vim.focus = a.view
  a.send('"ayiw')
  vim.focus = b.view
  b.send('"ap')
  expect(b.buf.text).toBe("Xone")
  await expect(vim.getRegister("a")).resolves.toMatchObject({ text: "one" })
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "one" })
  await expect(new Vim().getRegister("a")).resolves.toBeUndefined()
})

test("getRegister reads local values without IO and refreshes the clipboard for +", async () => {
  const read = vi.fn().mockReturnValueOnce("external\r\n").mockReturnValueOnce("changed")
  const vim = new Vim({
    opt: { initialmode: "normal", clipboard: "unnamedplus" },
    clipboard: { read, write() {} },
  })
  const a = surface(vim)
  vim.focus = a.view
  a.send("yiw")
  await vim.waitForIdle()
  await expect(vim.getRegister()).resolves.toMatchObject({ text: "one" })
  expect(read).not.toHaveBeenCalled()
  await expect(vim.getRegister("+")).resolves.toMatchObject({ text: "external\n", linewise: true })
  await expect(vim.getRegister("+")).resolves.toMatchObject({ text: "changed", linewise: false })
  expect(read).toHaveBeenCalledTimes(2)
  await expect(vim.getRegister("_")).resolves.toBeUndefined()
})

test("getRegister always returns a promise, including absent registers and clipboard providers", async () => {
  const vim = new Vim()
  for (const name of ['"', "a", "+", "_"]) {
    const result = vim.getRegister(name)
    expect(result).toBeInstanceOf(Promise)
    await expect(result).resolves.toBeUndefined()
  }
})

test("clipboard IO is ordered across different views of the same Vim", async () => {
  const written = Promise.withResolvers<void>()
  const read = vi.fn(() => "fresh")
  const vim = new Vim({
    opt: { initialmode: "normal", clipboard: "unnamedplus" },
    clipboard: { read, write: () => written.promise },
  })
  const a = surface(vim)
  const b = surface(vim, "X")
  vim.focus = a.view
  a.send("yiw")
  vim.focus = b.view
  b.send("p")
  await Promise.resolve()
  expect(read).not.toHaveBeenCalled()
  written.resolve()
  await vim.waitForIdle()
  expect(b.buf.text).toBe("Xfresh")
})

test("direct focus changes flush held text and cancel its timer", () => {
  vi.useFakeTimers()
  const vim = new Vim({ opt: { initialmode: "insert" } })
  vim.map("jj", "<esc>", { mode: "i" })
  const a = surface(vim, "")
  const b = surface(vim, "")
  vim.focus = a.view
  a.send("j")
  expect(a.buf.text).toBe("")
  vim.focus = b.view
  expect(a.buf.text).toBe("j")
  vi.advanceTimersByTime(2000)
  expect(a.buf.text).toBe("j")
  expect(vim.mode).toBe("insert")
})

test.each(["clipboard", "mapping"] as const)(
  "direct focus changes invalidate delayed %s results",
  async (kind) => {
    const pending = Promise.withResolvers<string>()
    const vim = new Vim({
      opt: { initialmode: "normal", clipboard: "unnamedplus" },
      clipboard: { read: () => pending.promise, write() {} },
    })
    vim.map("q", () => pending.promise)
    const a = surface(vim)
    const b = surface(vim)
    vim.focus = a.view
    a.send(kind === "clipboard" ? "p" : "q")
    vim.focus = b.view
    pending.resolve(kind === "clipboard" ? "late" : "dw")
    await vim.waitForIdle()
    expect(a.buf.text).toBe("one two")
    expect(b.buf.text).toBe("one two")
  }
)

test.each(["blur", "unmount", "detach"] as const)(
  "%s preserves Visual line state with its anchor",
  (hook) => {
    const vim = new Vim({ opt: { initialmode: "normal" } })
    const a = surface(vim, "one\ntwo\nthree")
    vim.focus = a.view
    a.send("Vj")
    expect(a.buf.selection).toEqual({ anchor: 0, head: 8 })
    a.controller[hook]!(a.view)
    expect(vim.mode).toBeUndefined()
    const replacement = vim.controller()
    replacement.focus!(a.view)
    expect(vim.mode).toBe("visual")
    a.send("j")
    expect(a.buf.selection).toEqual({ anchor: 0, head: 13 })
  }
)

test("focus loss cancels a pending operator without changing the retained view", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim)
  vim.focus = a.view
  a.send("2d")
  expect(vim.mode).toBe("operator")
  vim.focus = undefined
  a.controller.focus!(a.view)
  expect(vim.mode).toBe("normal")
  a.send("w")
  expect(a.buf.text).toBe("one two")
  expect(a.buf.cursor).toBe(4)
})

test.each([
  ["d", "Delete"],
  ["c", "Change"],
  ["y", "Yank"],
] as const)("%s exposes a reactive pending operator description", (keys, desc) => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim)
  vim.focus = a.view
  const seen: (typeof vim.operator)[] = []
  const off = effect(() => {
    seen.push(vim.operator)
  })
  try {
    a.send(`2${keys}3`)
    expect(vim.operator).toEqual({ keys, desc })
    a.send("w")
    expect(vim.operator).toBeUndefined()
    expect(seen).toEqual([undefined, { keys, desc }, undefined])
  } finally {
    off()
  }
})

test("operator metadata uses the originating mapping notation and optional description", () => {
  const vim = new Vim({ opt: { initialmode: "normal", leader: "," } })
  vim.map("<leader>U", () => ({ operator() {} }), { desc: "Uppercase" })
  vim.map("q", () => ({ operator() {} }))
  const a = surface(vim)
  const b = surface(vim)
  vim.focus = a.view
  a.send("2,U")
  expect(vim.operator).toEqual({ keys: "<leader>U", desc: "Uppercase" })
  a.send("g")
  expect(vim.operator).toEqual({ keys: "<leader>U", desc: "Uppercase" })
  a.send("<esc>q")
  expect(vim.operator).toEqual({ keys: "q", desc: undefined })
  vim.focus = b.view
  expect(vim.operator).toBeUndefined()
  vim.focus = a.view
  expect(vim.operator).toBeUndefined()
})

test("character-find memory is shared across views and isolated between Vim instances", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "a,b,c")
  const b = surface(vim, "a,b,c")
  vim.focus = a.view
  a.send("f,")
  await vim.waitForIdle()
  expect(a.buf.cursor).toBe(1)
  vim.focus = b.view
  b.send(";")
  expect(b.buf.cursor).toBe(1)
  const other = new Vim({ opt: { initialmode: "normal" } })
  const c = surface(other, "a,b,c")
  other.focus = c.view
  c.send(";")
  expect(c.buf.cursor).toBe(0)
  for (const s of [a, b, c]) s.buf.remove()
})

test("focus loss cancels a character target and its pending operator", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc,def")
  const b = surface(vim, "other")
  vim.focus = a.view
  a.send("df")
  expect(vim.mode).toBe("operator")
  vim.focus = b.view
  vim.focus = a.view
  expect(vim.mode).toBe("normal")
  a.send("x")
  expect(a.buf.text).toBe("bc,def")
  a.buf.remove()
  b.buf.remove()
})

test("external edits invalidate an awaited find target without touching the edited draft", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc,def")
  vim.focus = a.view
  a.send("f")
  a.buf.replace("new, draft", 0)
  a.send(",")
  expect(a.buf.text).toBe("new, draft")
  expect(a.buf.cursor).toBe(0)
  a.buf.remove()
})

test("option changes cancel a pending operator find", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc,def")
  vim.focus = a.view
  a.send("df")
  vim.opt.tabwidth = 4
  expect(vim.mode).toBe("normal")
  expect(vim.operator).toBeUndefined()
  a.send("x")
  expect(a.buf.text).toBe("bc,def")
  a.buf.remove()
})

test("function mappings can request a find and nonrecursive RHSs use built-in finds", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc,def")
  vim.focus = a.view
  vim.map("q", () => ({ find: "t" }))
  a.send("q,")
  await vim.waitForIdle()
  expect(a.buf.cursor).toBe(2)
  a.buf.cursor = 0
  vim.map("f", () => ({ position: { line: 0, column: 0 } }))
  vim.map("Q", "df,")
  a.send("Q")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("def")
  a.buf.remove()
})

test("replacement targets cancel on focus loss without overwriting the next input", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc")
  const b = surface(vim, "other")
  vim.focus = a.view
  a.send("r")
  vim.focus = b.view
  b.send("l")
  expect(b.buf.text).toBe("other")
  expect(b.buf.cursor).toBe(1)
  vim.focus = a.view
  a.send("l")
  expect(a.buf.text).toBe("abc")
  expect(a.buf.cursor).toBe(1)
  a.buf.remove()
  b.buf.remove()
})

test("external edits invalidate a replacement target", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc")
  vim.focus = a.view
  a.send("r")
  a.buf.replace("new draft", 0)
  a.send("X")
  expect(a.buf.text).toBe("new draft")
  a.buf.remove()
})

test("function mappings can request counted replacements", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abcdef")
  vim.focus = a.view
  vim.map("Q", () => ({ replace: "character" }))
  a.send("3QX")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("XXXdef")
  a.buf.remove()
})

test("dot changes are shared by views but isolated between Vim instances", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one two")
  const b = surface(vim, "longer ending")
  vim.focus = a.view
  a.send("dw")
  vim.focus = b.view
  b.send(".")
  expect(b.buf.text).toBe("ending")
  expect(a.buf.text).toBe("two")
  const other = new Vim({ opt: { initialmode: "normal" } })
  const c = surface(other, "untouched value")
  other.focus = c.view
  c.send(".")
  expect(c.buf.text).toBe("untouched value")
})

test("dot uses resolved semantic motions rather than remapping original keys", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one two three")
  vim.focus = a.view
  a.send("dw")
  vim.map("w", () => ({ position: a.buf.positionAt(a.buf.length) }))
  a.send(".")
  expect(a.buf.text).toBe("three")
})

test("unrecorded custom edits invalidate dot rather than repeating an older change", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one two three")
  vim.focus = a.view
  a.send("dw")
  vim.map("Q", (ctx) => {
    ctx.buf.insert("Q")
  })
  a.send("Q")
  const text = a.buf.text
  a.send(".")
  expect(a.buf.text).toBe(text)
})

test("a net-zero Insert edit replaces stale dot data", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one two")
  vim.focus = a.view
  a.send("dwiX")
  a.buf.deleteRange(a.buf.before(a.buf.cursor), a.buf.cursor)
  a.send("<Esc>")
  const text = a.buf.text
  a.send(".")
  expect(a.buf.text).toBe(text)
})

test("focus loss finishes Insert capture without retaining the source view", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one")
  const b = surface(vim, "two")
  vim.focus = a.view
  a.send("iXY")
  vim.focus = b.view
  b.send(".")
  expect(b.buf.text).toBe("XYtwo")
  expect(a.buf.text).toBe("XYone")
})

test("Visual selection history is local to each view and survives focus changes", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abcdef")
  const b = surface(vim, "one two")
  vim.focus = a.view
  a.send("lvll<Esc>")
  vim.focus = b.view
  b.send("gv")
  expect(vim.mode).toBe("normal")
  expect(b.buf.selection).toBeUndefined()
  b.send("vll<Esc>")
  vim.focus = a.view
  a.send("gv")
  expect(a.buf.selection).toEqual({ anchor: 1, head: 4 })
  expect(a.buf.cursor).toBe(3)
  vim.focus = b.view
  b.send("gv")
  expect(b.buf.selection).toEqual({ anchor: 0, head: 3 })
})

test("yank flashes its document range for 200ms without changing history", () => {
  vi.useFakeTimers()
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one two")
  vim.focus = a.view
  const undo = a.buf.saveHistory().undo.length
  a.send("yiw")
  expect(a.view.highlights.map(({ range }) => range)).toEqual([
    { start: { line: 0, column: 0 }, end: { line: 0, column: 3 } },
  ])
  expect(a.buf.saveHistory().undo).toHaveLength(undo)
  vi.advanceTimersByTime(199)
  expect(a.view.highlights).toHaveLength(1)
  vi.advanceTimersByTime(1)
  expect(a.view.highlights).toHaveLength(0)
  a.view.remove()
  vi.useRealTimers()
})

test("large sentence-object counts terminate at EOF without replaying identical scans", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "One. Two.")
  vim.focus = a.view
  a.send("1000000yis")
  expect(await vim.getRegister('"')).toMatchObject({ text: "One. Two.", linewise: false })
  a.view.remove()
})

test("side-effect cursor motions compose with operators, counts, and semantic dot", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abcdefghij")
  vim.map(
    "q",
    (ctx) => {
      ctx.buf.cursor += ctx.count
    },
    { mode: ["n", "o"] }
  )
  vim.focus = a.view
  a.send("d2q")
  expect(a.buf.text).toBe("cdefghij")
  a.send(".")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("efghij")
  a.send("u")
  expect(a.buf.text).toBe("cdefghij")
  a.buf.remove()
})

test("API selections supply a pending operator without entering Visual mode", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "one two three")
  vim.map(
    "q",
    (ctx) =>
      ctx.api.select(ctx.view, {
        start: ctx.cursor,
        end: ctx.buf.positionAt(ctx.offset + 4),
      }),
    { mode: ["n", "o"] }
  )
  vim.focus = a.view
  a.send("dq")
  expect(a.buf.text).toBe("two three")
  expect(vim.mode).toBe("normal")
  a.send(".")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("three")
  a.buf.remove()
})

test("custom getchar callbacks replay their recorded literal input on another view", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "a,b,c")
  const b = surface(vim, "long,tail")
  vim.map(
    "q",
    async (ctx) => {
      const character = await ctx.api.getchar(ctx.view)
      if (character === undefined) return
      const at = ctx.buf.text.indexOf(character, ctx.offset + 1)
      if (at !== -1) ctx.api.move(ctx.view, ctx.buf.positionAt(at), { inclusive: true })
    },
    { mode: ["n", "o"] }
  )
  vim.focus = a.view
  a.send("dq,")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("b,c")
  vim.focus = b.view
  b.send(".")
  await vim.waitForIdle()
  expect(b.buf.text).toBe("tail")
  expect(a.buf.text).toBe("b,c")
  a.buf.remove()
  b.buf.remove()
})

test("getchar queues following input until its callback finishes", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "a,b")
  vim.map("q", async (ctx) => {
    const character = await ctx.api.getchar(ctx.view)
    if (character === undefined) return
    const at = ctx.buf.text.indexOf(character)
    ctx.api.move(ctx.view, ctx.buf.positionAt(at))
  })
  vim.focus = a.view
  a.send("q,ix<esc>")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("ax,b")
  expect(vim.mode).toBe("normal")
  a.buf.remove()
})

test("cancelled command APIs cannot modify a newly focused view", async () => {
  const onError = vi.fn()
  const vim = new Vim({ opt: { initialmode: "normal" }, onError })
  const a = surface(vim, "first")
  const b = surface(vim, "second")
  vim.map("q", async (ctx) => {
    await ctx.api.getchar(ctx.view)
    ctx.api.insert(ctx.buf, "wrong")
  })
  vim.focus = a.view
  a.send("q")
  await vim.waitForIdle()
  vim.focus = b.view
  await vim.waitForIdle()
  expect(a.buf.text).toBe("first")
  expect(b.buf.text).toBe("second")
  expect(onError).not.toHaveBeenCalled()
  a.buf.remove()
  b.buf.remove()
})

test("plugin variables have global, buffer, and view scopes separate from editor state", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const other = new Vim()
  const a = surface(vim)
  const b = new BufferView(a.buf)
  vim.g.example = { enabled: true }
  vim.b(a.buf).example = 42
  vim.w(a.view).example = "first view"
  expect(vim.b(b.buffer).example).toBe(42)
  expect(vim.w(b).example).toBeUndefined()
  expect(other.g.example).toBeUndefined()
  expect(other.b(a.buf).example).toBeUndefined()
  expect(vim.opt.initialmode).toBe("normal")
  a.buf.remove()
})

test("interactive Insert entries replay their setup once before the recorded typed edit", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abc def")
  vim.map("q", async (ctx) => {
    const character = await ctx.api.getchar(ctx.view)
    if (character === undefined) return
    ctx.api.setMode(ctx.view, "insert")
    ctx.api.insert(ctx.buf, character)
  })
  vim.focus = a.view
  a.send("qXY<esc>w.")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("XYabc XYdef")
  expect(vim.mode).toBe("normal")
  a.send("u")
  expect(a.buf.text).toBe("XYabc def")
  a.buf.remove()
})

test("async API motions compose with operators and dot without a returned motion", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim, "abcd")
  vim.map(
    "q",
    async (ctx) => {
      await Promise.resolve()
      ctx.api.move(ctx.view, ctx.buf.positionAt(ctx.offset + ctx.count))
    },
    { mode: ["n", "o"] }
  )
  vim.focus = a.view
  a.send("dq")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("bcd")
  a.send(".")
  await vim.waitForIdle()
  expect(a.buf.text).toBe("cd")
  a.buf.remove()
})

test("async API operations do not overwrite externally edited drafts", async () => {
  const onError = vi.fn()
  const vim = new Vim({ opt: { initialmode: "normal" }, onError })
  const a = surface(vim, "original")
  let resume!: () => void
  vim.map("q", async (ctx) => {
    await new Promise<void>((resolve) => {
      resume = resolve
    })
    ctx.api.insert(ctx.buf, "wrong")
  })
  vim.focus = a.view
  a.send("q")
  a.buf.replace("edited", 0)
  resume()
  await vim.waitForIdle()
  expect(a.buf.text).toBe("edited")
  expect(onError).not.toHaveBeenCalled()
  a.buf.remove()
})

test("keyboard adapters retain a safe cursor-style fallback after view disposal", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const a = surface(vim)
  vim.focus = a.view
  a.send("i")
  expect(a.controller.cursorStyle).toBe("bar")
  a.buf.remove()
  expect(a.controller.cursorStyle).toBe("block")
})
