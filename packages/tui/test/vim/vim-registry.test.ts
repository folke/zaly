import { afterEach, expect, test, vi } from "vitest"
import { effect } from "../../src/core/reactive.ts"
import { TextBuffer, graphemes } from "../../src/input/buffer.ts"
import { BufferView } from "../../src/input/view.ts"
import { nextWord } from "../../src/vim/index.ts"
import { Vim, vimKeys } from "../../src/vim/vim.ts"

afterEach(() => vi.useRealTimers())
function setup(
  value = "one two three",
  mode: "normal" | "insert" = "normal",
  vim = new Vim({ opt: { initialmode: mode } })
) {
  const buf = new TextBuffer({ cursor: 0, text: value })
  const view = new BufferView(buf, { width: 8 })
  const controller = vim.controller()
  controller.focus!(view)
  const press = (key: string) => {
    const event = {
      alt: key.startsWith("alt-"),
      ctrl: key.startsWith("ctrl-"),
      meta: false,
      name: key,
      pattern: key,
      shift: false,
      stopped: false,
      text: [...graphemes.segment(key)].length === 1 ? key : undefined,
      stop() {
        this.stopped = true
      },
    }
    controller.capture!(event, view)
    if (!event.stopped) controller.key(event, view)
    return event
  }
  const send = (keys: string) => {
    for (const key of vimKeys(keys)) press(key)
  }
  return { buf, controller, press, send, view, vim }
}

test("key notation supports literal sequences, modifiers, leader and graphemes", () => {
  expect(vimKeys("<leader>v<C-c><cr><lt>😀")).toEqual([
    "<leader>",
    "v",
    "ctrl-c",
    "enter",
    "<",
    "😀",
  ])
  expect(vimKeys("👩‍💻")).toEqual(["👩‍💻"])
  expect(() => vimKeys("<broken")).toThrow()
})

test("functions receive the originating buffer/view and logical positions", () => {
  const h = setup("first\nsecond")
  h.vim.map("q", (ctx) => {
    expect(ctx.buf).toBe(h.buf)
    expect(ctx.view).toBe(h.view)
    expect(ctx.cursor).toEqual({ column: 0, line: 0 })
    return { position: { column: 2, line: 1 } }
  })
  h.send("q")
  expect(h.buf.cursor).toBe(8)
  h.vim.map("w", nextWord)
  expect(h.vim.maps.some((map) => map.mapping === nextWord)).toBe(true)
})

test("leader is symbolic and mapping removal reveals the previous registration", () => {
  const h = setup()
  const first = vi.fn()
  const second = vi.fn()
  h.vim.map("<leader>v", first)
  const remove = h.vim.map("<leader>v", second)
  h.send(String.raw`\v`)
  expect(second).toHaveBeenCalledOnce()
  h.vim.opt.leader = ","
  remove()
  remove()
  h.send(",v")
  expect(first).toHaveBeenCalledOnce()
})

test("RHS strings and callback strings are nonrecursive unless remap is requested", () => {
  const h = setup()
  h.vim.map("w", "h")
  h.vim.map("q", () => "w")
  h.send("2q")
  expect(h.buf.cursor).toBe(8)
  h.vim.map("q", "w", { remap: true })
  h.send("q")
  expect(h.buf.cursor).toBe(7)
})

test("recursive remappings fail with a bounded error", () => {
  const h = setup()
  h.vim.map("q", "q", { remap: true })
  expect(() => h.send("q")).toThrow("Recursive Vim mapping limit")
})

test("a fresh operator closure repeats by originating mapping, without an o-mode registration", () => {
  const h = setup("first\nsecond")
  h.vim.map("Q", () => ({
    operator: (range, ctx) =>
      ctx.buf.deleteRange(ctx.buf.offsetAt(range.start), ctx.buf.offsetAt(range.end)),
  }))
  h.send("QQ")
  expect(h.buf.text).toBe("second")
  h.buf.undo()
  expect(h.buf.text).toBe("first\nsecond")
})

test("range results compose with operators and select directly in Normal mode", async () => {
  const h = setup()
  h.vim.map(
    "ic",
    () => ({ range: { start: { line: 0, column: 4 }, end: { line: 0, column: 7 } } }),
    { mode: ["n", "o", "v"] }
  )
  h.send("yic")
  await expect(h.vim.getRegister()).resolves.toMatchObject({ text: "two" })
  h.send("ic")
  expect(h.vim.mode).toBe("visual")
  h.send("d")
  expect(h.buf.text).toBe("one  three")
})

test("an ambiguous exact prefix waits, longer mappings win, and a mismatch retries the suffix", () => {
  vi.useFakeTimers()
  const h = setup()
  const fallback = vi.fn()
  h.vim.opt.timeoutlen = 20
  h.vim.map("Q", fallback)
  h.vim.map("QQ", () => ({ position: { line: 0, column: 0 } }))
  h.send("Q")
  expect(fallback).not.toHaveBeenCalled()
  vi.advanceTimersByTime(20)
  expect(fallback).toHaveBeenCalledOnce()
  h.buf.cursor = 8
  h.send("QQ")
  expect(h.buf.cursor).toBe(0)
  expect(fallback).toHaveBeenCalledOnce()
  h.send("Qe")
  expect(fallback).toHaveBeenCalledTimes(2)
  expect(h.buf.cursor).toBe(2)
})

test("operator itself does not time out", () => {
  vi.useFakeTimers()
  const h = setup()
  h.send("d")
  vi.advanceTimersByTime(10_000)
  expect(h.vim.mode).toBe("operator")
  h.send("i")
  vi.advanceTimersByTime(10_000)
  expect(h.vim.mode).toBe("operator")
  h.send("w")
  expect(h.buf.text).toBe(" two three")
})

test("Insert mappings replay held text on mismatch/timeout and resolve jj to Escape", () => {
  vi.useFakeTimers()
  const h = setup("", "insert")
  h.vim.opt.timeoutlen = 20
  h.vim.map("jj", "<esc>", { mode: "i" })
  h.send("jx")
  expect(h.buf.text).toBe("jx")
  h.send("j")
  vi.advanceTimersByTime(20)
  expect(h.buf.text).toBe("jxj")
  h.send("jj")
  expect(h.vim.mode).toBe("normal")
  expect(h.buf.text).toBe("jxj")
})

test("blur or changing maps/options preserves held Insert text and clears pending timers", () => {
  vi.useFakeTimers()
  const h = setup("", "insert")
  const remove = h.vim.map("jj", "<esc>", { mode: "i" })
  h.send("j")
  h.controller.blur!(h.view)
  expect(h.buf.text).toBe("j")
  h.send("j")
  remove()
  expect(h.buf.text).toBe("jj")
  vi.advanceTimersByTime(2000)
  expect(h.buf.text).toBe("jj")
  h.vim.map("jj", "<esc>", { mode: "i" })
  h.send("j")
  h.vim.opt.leader = ","
  expect(h.buf.text).toBe("jjj")
  vi.advanceTimersByTime(2000)
  expect(h.buf.text).toBe("jjj")
})

test("async mapping results do not edit a changed or blurred target", async () => {
  for (const change of ["edit", "blur"] as const) {
    const h = setup()
    const pending = Promise.withResolvers<string>()
    h.vim.map("q", () => pending.promise)
    h.send("q")
    if (change === "edit") h.buf.replace("other")
    else h.controller.blur!(h.view)
    pending.resolve("ciwBAD<esc>")
    await h.vim.waitForIdle()
    expect(h.buf.text).toBe(change === "edit" ? "other" : "one two three")
  }
})

test("ambiguous/malformed results fail instead of guessing", () => {
  const h = setup()
  h.vim.map("q", () => ({
    position: { line: 0, column: 0 },
    range: { start: { line: 0, column: 0 }, end: { line: 0, column: 1 } },
  }))
  expect(() => h.send("q")).toThrow("Ambiguous")
  expect(h.buf.text).toBe("one two three")
})

test("runtime initialization is idempotent and removal clears focus", () => {
  const vim = new Vim()
  const buf = new TextBuffer("abc")
  const view = new BufferView(buf)
  vim.attach(view)
  vim.attach(view)
  vim.focus = view
  view.remove()
  view.remove()
  expect(vim.focus).toBeUndefined()
  expect(buf.signal.aborted).toBe(false)
  expect(() => {
    vim.focus = view
  }).toThrow("not attached")
  buf.remove()
})

test("moving a controller to a replacement view ignores stale unmount callbacks", () => {
  const h = setup()
  h.controller.focus!(h.view)
  const replacement = new TextBuffer("new")
  const view = new BufferView(replacement)
  h.controller.attach!(view)
  h.controller.focus!(view)
  h.controller.unmount!(h.view)
  expect(h.vim.focus).toBe(view)

  h.view.remove()

  h.controller.unmount!(view)

  view.remove()
})

test("focus stores only a reactive view", () => {
  const vim = new Vim()
  const buf = new TextBuffer("abc")
  const view = new BufferView(buf)
  vim.attach(view)
  const seen: (BufferView | undefined)[] = []
  const off = effect(() => {
    seen.push(vim.focus)
  })
  try {
    vim.focus = view
    vim.focus = view
    expect(vim.focus).toBe(view)
    view.remove()
    expect(vim.focus).toBeUndefined()
    expect(seen).toEqual([undefined, view, undefined])
    expect(() => {
      vim.focus = view
    }).toThrow("not attached")
  } finally {
    off()
  }
})

test("removing a buffer closes its views and aborts their subscriptions", () => {
  const h = setup()
  const other = new BufferView(h.buf)
  h.vim.attach(other)
  h.controller.focus!(h.view)
  h.buf.remove()
  expect(h.buf.signal.aborted).toBe(true)
  expect(h.view.signal.aborted).toBe(true)
  expect(other.signal.aborted).toBe(true)
  expect(h.vim.focus).toBeUndefined()

  h.vim.opt.wrap = false
  expect(() => h.controller.attach!(h.view)).toThrow("removed")
})

test("removed views invalidate delayed puts without removing their buffer", async () => {
  const read = Promise.withResolvers<string>()
  const vim = new Vim({
    opt: { initialmode: "normal", clipboard: "unnamedplus" },
    clipboard: { read: () => read.promise, write() {} },
  })
  const buf = new TextBuffer({ cursor: 0, text: "safe" })
  const view = new BufferView(buf)
  const controller = vim.controller()
  controller.attach!(view)
  controller.capture!(
    {
      name: "p",
      pattern: "p",
      text: "p",
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
      stopped: false,
      stop() {
        this.stopped = true
      },
    },
    view
  )
  view.remove()
  read.resolve("LATE")
  await vim.waitForIdle()
  expect(buf.text).toBe("safe")
  expect(buf.signal.aborted).toBe(false)
})

test("operator is the full mapping mode name for o", () => {
  const h = setup()
  h.vim.map(
    "q",
    () => ({
      range: {
        start: { line: 0, column: 0 },
        end: { line: 0, column: 3 },
      },
    }),
    { mode: "operator" }
  )
  h.send("dq")
  expect(h.buf.text).toBe(" two three")
  expect(h.vim.mode).toBe("normal")
})

test("mapping signals remove all registered modes and reveal underlying mappings", () => {
  const vim = new Vim()
  const original = vim.resolve(["j"], "normal").exact
  const ac = new AbortController()
  const off = vim.map("j", () => "k", { mode: ["n", "v"], signal: ac.signal })
  expect(vim.resolve(["j"], "normal").exact).not.toEqual(original)
  ac.abort()
  expect(vim.resolve(["j"], "normal").exact).toEqual(original)
  off()
})

test("an already-aborted mapping signal does not register anything", () => {
  const vim = new Vim()
  const maps = vim.maps
  const ac = new AbortController()
  ac.abort()
  vim.map("q", () => undefined, { signal: ac.signal })()
  expect(vim.maps).toEqual(maps)
})

test("manual mapping disposal detaches its abort listener", () => {
  const vim = new Vim()
  const ac = new AbortController()
  const remove = vi.spyOn(ac.signal, "removeEventListener")
  const off = vim.map("q", () => undefined, { signal: ac.signal })
  off()
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function))
  ac.abort()
  expect(vim.maps.some((map) => map.keys === "q")).toBe(false)
})

test("aborting during mapping registration does not leave a stale mapping", () => {
  const vim = new Vim()
  const ac = new AbortController()
  vim.map("q", () => undefined, {
    get mode() {
      ac.abort()
      return "n" as const
    },
    signal: ac.signal,
  })
  expect(vim.maps.some((map) => map.keys === "q")).toBe(false)
})
