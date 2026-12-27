import type { RoutedKey, RoutedPaste } from "../../src/input/router.ts"
import type { InputHistoryEntry } from "../../src/widgets/input.ts"

import { stripAnsi, stripTextAnchors, textAnchor, textAnchors } from "@zaly/shared/ansi"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { Actions } from "../../src/input/actions.ts"
import { clipboard } from "../../src/input/clipboard.ts"
import { defaultInputController } from "../../src/input/controller.ts"
import { Decoder } from "../../src/input/decoder.ts"
import { defaultActions } from "../../src/input/defaults.ts"
import { InputRouter } from "../../src/input/router.ts"
import { Vim, registerExtras } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { mockMountCtx } from "../renderer/mock.ts"

function key(name: string, more: Partial<RoutedKey> = {}): RoutedKey {
  const ev: RoutedKey = {
    alt: false,
    ctrl: false,
    meta: false,
    name,
    pattern: name,
    shift: false,
    stop: () => {
      ev.stopped = true
    },
    stopped: false,
    ...more,
  }
  return ev
}

function paste(text: string): RoutedPaste {
  const ev: RoutedPaste = {
    stop: () => {
      ev.stopped = true
    },
    stopped: false,
    text,
  }
  return ev
}

const ctx = (width = 40) => createCtx({ width })

const clusters = [
  { name: "surrogate pair", text: "😀", width: 2 },
  { name: "ZWJ emoji", text: "👩‍💻", width: 2 },
  { name: "variation-selector emoji", text: "❤️", width: 2 },
  { name: "skin-tone emoji", text: "👍🏽", width: 2 },
  { name: "flag", text: "🇰🇷", width: 2 },
  { name: "combining mark", text: "e\u0301", width: 1 },
]

describe("Input — grapheme editing", () => {
  test.each(clusters)("moves over a complete $name", ({ text }) => {
    const n = input({ value: `a${text}b`, cursor: 1 })
    n.actions["input.cursorRight"]()
    expect(n.buffer.cursor).toBe(1 + text.length)
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(1)
  })

  test.each(clusters)("deletes a complete $name in either direction", ({ text }) => {
    const back = input({ value: `a${text}b`, cursor: 1 + text.length })
    back.actions["input.deleteCharBack"]()
    expect(back.text).toBe("ab")
    expect(back.buffer.cursor).toBe(1)
    const forward = input({ value: `a${text}b`, cursor: 1 })
    forward.actions["input.deleteCharForward"]()
    expect(forward.text).toBe("ab")
    expect(forward.buffer.cursor).toBe(1)
  })

  test.each(clusters)("snaps an interior $name cursor before inserting", ({ text }) => {
    const n = input({ value: `a${text}b`, cursor: 2 })
    n.insert("x")
    expect(n.text).toBe(`ax${text}b`)
    expect(n.buffer.cursor).toBe(2)
  })

  test.each(clusters)("word deletion keeps $name intact at its boundary", ({ text }) => {
    const n = input({ value: `${text} word`, cursor: text.length + 5 })
    n.actions["input.deleteWordBack"]()
    expect(n.text).toBe(`${text} `)
    expect(n.buffer.cursor).toBe(text.length + 1)
    n.actions["input.deleteWordBack"]()
    expect(n.text).toBe("")
  })

  test("insertion that joins the next combining mark leaves the cursor at a boundary", () => {
    const n = input({ value: "\u0301x", cursor: 0 })
    n.insert("e")
    expect(n.text).toBe("e\u0301x")
    expect(n.buffer.cursor).toBe(2)
  })
})

describe("Input — initial state", () => {
  test("defaults to empty value and cursor=0", () => {
    const n = input()
    expect(n.text).toBe("")
    expect(n.buffer.cursor).toBe(0)
  })

  test("accepts initial value and puts cursor at the end", () => {
    const n = input({ value: "hello" })
    expect(n.text).toBe("hello")
    expect(n.buffer.cursor).toBe(5)
  })

  test("class-level `type` tag is `input`", () => {
    expect(input().type).toBe("input")
  })

  test("each node gets a stable incremental ID", () => {
    const n = input()
    const id = n.id
    expect(input().id).toBeGreaterThan(id)
    expect(n.id).toBe(id)
  })
})

// ---------- action-method unit tests ----------
// The router dispatches named keymap bindings by calling these methods
// directly; testing them without a router keeps the surface minimal.

describe("Input.actions — character editing", () => {
  test("deleteCharBack removes the char before the cursor", () => {
    const n = input({ cursor: 5, value: "hello" })
    n.actions["input.deleteCharBack"]()
    expect(n.text).toBe("hell")
    expect(n.buffer.cursor).toBe(4)
  })

  test("deleteCharBack at cursor=0 is a no-op", () => {
    const n = input({ cursor: 0, value: "x" })
    n.actions["input.deleteCharBack"]()
    expect(n.text).toBe("x")
    expect(n.buffer.cursor).toBe(0)
  })

  test("deleteCharForward removes the char at the cursor", () => {
    const n = input({ cursor: 1, value: "abc" })
    n.actions["input.deleteCharForward"]()
    expect(n.text).toBe("ac")
    expect(n.buffer.cursor).toBe(1)
  })
})

describe("Input.actions — cursor motion", () => {
  test("cursorLeft / cursorRight move and clamp", () => {
    const n = input({ cursor: 1, value: "abc" })
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(0)
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(0)
    n.actions["input.cursorRight"]()
    n.actions["input.cursorRight"]()
    n.actions["input.cursorRight"]()
    n.actions["input.cursorRight"]()
    expect(n.buffer.cursor).toBe(3)
  })

  test("cursorLineStart / cursorLineEnd jump within the logical line", () => {
    const n = input({ cursor: 6, value: "abc\ndefg" }) // on 'f'
    n.actions["input.cursorLineStart"]()
    expect(n.buffer.cursor).toBe(4) // start of "defg"
    n.actions["input.cursorLineEnd"]()
    expect(n.buffer.cursor).toBe(8) // end of "defg"
  })

  test("cursorUp moves up one line at the same column", () => {
    const n = input({ cursor: 6, value: "abc\ndefg" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(2)
  })

  test("cursorUp preserves the visual column across a double-width character", () => {
    const n = input({ cursor: 5, value: "가x\nabc" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(1)
  })

  test.each(clusters)("cursorUp lands after a complete $name", ({ text, width }) => {
    const value = `${text}x\nabc`
    const n = input({ cursor: text.length + 2 + width, value })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(text.length)
  })

  test.each(clusters)("cursorDown lands after a complete $name", ({ text, width }) => {
    const n = input({ cursor: width, value: `abc\n${text}x` })
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(4 + text.length)
  })

  test.each(clusters.filter(({ width }) => width === 2))(
    "vertical movement never lands inside a $name",
    ({ text }) => {
      const n = input({ cursor: 1, value: `abc\n${text}x` })
      n.actions["input.cursorDown"]()
      expect(n.buffer.cursor).toBe(4)
      n.actions["input.cursorUp"]()
      expect(n.buffer.cursor).toBe(1)
    }
  )

  test.each(clusters)(
    "preserves the preferred column from a $name across a short line",
    ({ text, width }) => {
      const n = input({ cursor: text.length, value: `${text}x\nq\nabc` })
      n.actions["input.cursorDown"]()
      expect(n.buffer.cursor).toBe(text.length + 3)
      n.actions["input.cursorDown"]()
      expect(n.buffer.cursor).toBe(text.length + 4 + width)
    }
  )

  test("cursorUp clamps to end of prev line when col exceeds it", () => {
    const n = input({ cursor: 9, value: "ab\nlonger" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(2)
  })

  test("cursorUp on the first line is a no-op", () => {
    const n = input({ cursor: 2, value: "ab\ncd" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(2)
  })

  test("cursorDown moves down one line, same col", () => {
    const n = input({ cursor: 1, value: "abcd\nefgh" })
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(6)
  })

  test("cursorDown preserves the visual column across a double-width character", () => {
    const n = input({ cursor: 2, value: "abc\n가x" })
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(5)
  })

  test("cursorDown on the last line is a no-op", () => {
    const n = input({ cursor: 1, value: "ab\ncd" })
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(4)
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(4)
  })

  test("cursorRight moves across a newline into the next line", () => {
    const n = input({ cursor: 2, value: "ab\ncd" })
    n.actions["input.cursorRight"]()
    expect(n.buffer.cursor).toBe(3)
    n.actions["input.cursorRight"]()
    expect(n.buffer.cursor).toBe(4)
  })

  test("cursorLeft moves across a newline into the previous line", () => {
    const n = input({ cursor: 4, value: "ab\ncd" })
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(3)
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(2)
  })

  test("cursorDown restores the preferred column after moving through a short line", () => {
    const n = input({ cursor: 3, value: "abcd\nx\nabcd" })
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(6)
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(10)
  })

  test("cursorUp restores the preferred column after moving through a short line", () => {
    const n = input({ cursor: 10, value: "abcd\nx\nabcd" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(6)
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(3)
  })

  test("cursorRight on the last line clamps at the end after repeated presses", () => {
    const n = input({ cursor: 13, value: "one\ntwo\nthree\nfour" })
    for (let i = 0; i < 5; i++) n.actions["input.cursorRight"]()
    expect(n.buffer.cursor).toBe(18)
    n.actions["input.cursorRight"]()
    expect(n.buffer.cursor).toBe(18)
  })

  test("cursorLeft on the first line clamps at the start after repeated presses", () => {
    const n = input({ cursor: 2, value: "one\ntwo\nthree\nfour" })
    for (let i = 0; i < 5; i++) n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(0)
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(0)
  })

  test("cursorDown through several lines keeps the visual column", () => {
    const n = input({ cursor: 2, value: "abcd\nefgh\nijkl\nmnop" })
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(7)
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(12)
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(17)
  })

  test("cursorUp through several lines keeps the visual column", () => {
    const n = input({ cursor: 17, value: "abcd\nefgh\nijkl\nmnop" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(12)
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(7)
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(2)
  })

  test("cursorUp from the last line lands on an empty middle line", () => {
    const n = input({ cursor: 8, value: "abcd\n\nwxyz" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(5)
  })

  test("cursorDown clamps to the last line and stays there", () => {
    const n = input({ cursor: 1, value: "one\ntwo\nthree\nfour" })
    for (let i = 0; i < 10; i++) n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(15)
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(15)
  })

  test("cursorUp clamps to the first line and stays there", () => {
    const n = input({ cursor: 15, value: "one\ntwo\nthree\nfour" })
    for (let i = 0; i < 10; i++) n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(1)
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(1)
  })
})

describe("Input.actions — word deletion", () => {
  test("deleteWordBack eats the previous word", () => {
    const n = input({ cursor: 11, value: "hello world" })
    n.actions["input.deleteWordBack"]()
    expect(n.text).toBe("hello ")
    expect(n.buffer.cursor).toBe(6)
  })

  test("deleteWordBack after trailing spaces eats the spaces plus the word", () => {
    const n = input({ cursor: 8, value: "hello   " })
    n.actions["input.deleteWordBack"]()
    expect(n.text).toBe("")
    expect(n.buffer.cursor).toBe(0)
  })

  test("deleteWordBack at start is a no-op", () => {
    const n = input({ cursor: 0, value: "hello" })
    n.actions["input.deleteWordBack"]()
    expect(n.text).toBe("hello")
    expect(n.buffer.cursor).toBe(0)
  })

  test("deleteCharBack removes a staged marker atomically", () => {
    const n = input()
    n.paste("a\nb\nc\nd\ne\nf")
    const value = n.text
    n.buffer.cursor = value.length
    n.actions["input.deleteCharBack"]()
    expect(n.text).toBe("")
    expect(n.buffer.cursor).toBe(0)
  })

  test("deleteCharForward removes a staged marker atomically", () => {
    const n = input({ value: "x", cursor: 1 })
    n.paste("a\nb\nc\nd\ne\nf")
    n.buffer.cursor = 1
    n.actions["input.deleteCharForward"]()
    expect(n.text).toBe("x")
    expect(n.buffer.cursor).toBe(1)
  })
})

describe("Input.paste", () => {
  const text = "a\nb\nc\nd\ne\nf"

  test("pasting the same text after its marker expands it in place", () => {
    const n = input({ cursor: 1, value: "xy" })
    n.paste(text)
    expect(n.text).toBe("x[Pasted text #1 +6 lines]y")
    n.paste(text)
    expect(n.text).toBe(`x${text}y`)
    expect(n.buffer.cursor).toBe(1 + text.length)
    expect(n.consume()).toEqual({ attachments: [], value: `x${text}y` })
  })

  test.each(["\r", "\r\n"])("normalizes %j before inserting or expanding clipboard text", (eol) => {
    const n = input()
    n.paste(`a${eol}b`)
    expect(n.consume().value).toBe("a\nb")

    n.paste(text.replaceAll("\n", eol))
    expect(n.text).toBe("[Pasted text #1 +6 lines]")
    n.paste(text)
    expect(n.text).toBe(text)
  })

  test("pasting elsewhere or with different text inserts a new marker", () => {
    const n = input()
    const other = text.toUpperCase()
    n.paste(text)
    const afterFirst = n.buffer.cursor
    n.paste(other)
    n.buffer.cursor = 0
    n.paste(text)
    expect(n.text).toBe(
      "[Pasted text #3 +6 lines][Pasted text #1 +6 lines][Pasted text #2 +6 lines]"
    )
    n.buffer.cursor! += afterFirst!
    n.paste(text)
    n.paste(other)
    expect(n.text).toBe(
      `[Pasted text #3 +6 lines]${text}[Pasted text #4 +6 lines][Pasted text #2 +6 lines]`
    )
    expect(n.consume().value).toBe(text + text + other + other)
  })
})

describe("Input.edit", () => {
  test("expands pasted text, preserves retained attachments, and does not submit", async () => {
    const pasted = "a\nb\nc\nd\ne\nf $&"
    const seen: string[] = []
    const n = input()
    const kept = {
      data: new Uint8Array(),
      format: "plain",
      path: "/tmp/keep.txt",
      type: "text",
    } as const
    n.paste(pasted)
    n.attach(kept)
    n.attach({ data: new Uint8Array(), format: "png", path: "/tmp/drop.png", type: "image" })
    const submitted: string[] = []
    n.on("submit", ({ value }) => submitted.push(value))
    await n.edit(async (draft) => {
      seen.push(draft)
      return `Edited: ${draft.replace("[Image #3]", "")}`
    })
    expect(seen).toEqual([`${pasted}[Text #2 keep.txt][Image #3]`])
    expect(n.buffer.cursor).toBe(n.buffer.length)
    expect(submitted).toEqual([])
    expect(n.consume()).toMatchObject({
      attachments: [kept],
      value: `Edited: ${pasted}[Text #2 keep.txt]`,
    })
  })

  test("leaves the original draft and staged paste untouched when editing is cancelled", async () => {
    const n = input()
    const pasted = "a\nb\nc\nd\ne\nf"
    n.paste(pasted)
    await n.edit(() => undefined)
    expect(n.text).toBe("[Pasted text #1 +6 lines]")
    expect(n.consume().value).toBe(pasted)
  })
})

describe("Input.actions — submit + newline", () => {
  test("submit emits with the current value", () => {
    const n = input({ value: "hi" })
    const seen: string[] = []
    n.on("submit", (v) => seen.push(v.value))
    n.actions["input.submit"]()
    expect(seen).toEqual(["hi"])
  })

  test("submit clears the value", () => {
    const n = input({ value: "hi" })
    n.actions["input.submit"]()
    expect(n.text).toBe("")
  })

  test("submit appends to history and emits history", () => {
    const n = input({ value: "hi" })
    const seen: InputHistoryEntry[][] = []
    n.on("history", ({ history }) => seen.push(history))
    n.actions["input.submit"]()
    expect(seen).toEqual([["hi"]])
  })

  test("cursorUp navigates initial history on the first line", () => {
    const n = input({ history: ["one", "two"] })
    n.actions["input.cursorUp"]()
    expect(n.text).toBe("two")
    n.actions["input.cursorUp"]()
    expect(n.text).toBe("one")
  })

  test("cursorDown past newest restores the draft", () => {
    const n = input({ history: ["one"], value: "draft" })
    n.actions["input.cursorUp"]()
    expect(n.text).toBe("one")
    n.actions["input.cursorDown"]()
    expect(n.text).toBe("draft")
  })

  test(String.raw`insertNewline inserts \n at the cursor`, () => {
    const n = input({ cursor: 5, value: "hello" })
    n.actions["input.insertNewline"]()
    expect(n.text).toBe("hello\n")
    expect(n.buffer.cursor).toBe(6)
  })

  test("insertNewline carries leading whitespace onto the new line", () => {
    const n = input({ cursor: 9, value: "  - hello" })
    n.actions["input.insertNewline"]()
    expect(n.text).toBe("  - hello\n  ")
    expect(n.buffer.cursor).toBe(12)
  })

  test("insertNewline indent only copies whitespace before the cursor on the current line", () => {
    // Cursor at position 1 on a 4-space indented line: the inserted
    // indent matches what's before the cursor (one space), not the
    // full prefix. Remaining leading whitespace is removed on the new line.
    const n = input({ cursor: 1, value: "    ok" })
    n.actions["input.insertNewline"]()
    expect(n.text).toBe(" \n ok")
    expect(n.buffer.cursor).toBe(3)
  })

  test("insertTab uses the generic view tab stop before rendering", () => {
    const n = input({ cursor: 0, value: "hi" })
    n.actions["input.insertTab"]()
    expect(n.text).toBe("    hi")
    expect(n.buffer.cursor).toBe(4)
  })
})

// ---------- raw-key fallback path ----------
// Emitting a `key` event directly simulates the router's "no named
// action matched, bubble the raw event" behaviour.

describe("Input — printable-char fallback", () => {
  test("typing a char inserts at cursor and advances", () => {
    const n = input({ cursor: 1, value: "ab" })
    void n.emit("key", { key: key("x", { text: "x" }) })
    expect(n.text).toBe("axb")
    expect(n.buffer.cursor).toBe(2)
  })

  test("space is inserted like any other char", () => {
    const n = input({ cursor: 2, value: "ab" })
    void n.emit("key", { key: key("space", { text: " " }) })
    expect(n.text).toBe("ab ")
    expect(n.buffer.cursor).toBe(3)
  })

  test("ctrl-modified keys are not inserted", () => {
    const n = input({ cursor: 1, value: "a" })
    void n.emit("key", { key: key("a", { ctrl: true, text: "a" }) })
    expect(n.text).toBe("a")
  })

  test("printable-char insertion calls stop() on the event", () => {
    const n = input({ cursor: 0, value: "" })
    const ev = key("a", { text: "a" })
    void n.emit("key", { key: ev })
    expect(ev.stopped).toBe(true)
  })

  test("unhandled keys (no text, non-printable) don't call stop()", () => {
    const n = input()
    const ev = key("f7")
    void n.emit("key", { key: ev })
    expect(ev.stopped).toBe(false)
  })
})

describe("Input — paste", () => {
  test("paste inserts the whole payload at the cursor", () => {
    const n = input({ cursor: 1, value: "ac" })
    void n.emit("paste", { paste: paste("BB") })
    expect(n.text).toBe("aBBc")
    expect(n.buffer.cursor).toBe(3)
  })
})

// ---------- end-to-end through the router ----------
// Exercise a few common bindings via the full decoder-like event →
// router → action pipeline so the composition stays honest.

function mount(state = {}) {
  const router = new InputRouter()
  const actions = new Actions()
  actions.setTargetResolver(() => router.focused)
  router.setActions(actions)
  actions.register(defaultActions, { default: true })
  const n = input(state)
  const mountCtx = mockMountCtx("ui", { actions })
  n.mount({
    ...mountCtx,
    input: {
      ...mountCtx.input,
      get terminalFocus() {
        return router.terminalFocus
      },
      events: router,
      bind: (binding) => actions.bind(binding),
      blur: (node) => router.blur(node),
      focus: (node) => router.focus(node),
    },
  })
  router.focus(n)
  return { n, router }
}

describe("Input — buffer and controller", () => {
  test("buffer edits and public state share a single source of truth", () => {
    const n = input({ value: "draft" })
    n.buffer.insert("!")
    expect(n.text).toBe("draft!")
    n.buffer.load("ac", 1)
    n.insert("b")
    expect(n.buffer.text).toBe("abc")
    expect(n.buffer.cursor).toBe(2)
  })

  test("a controller can capture a bound key before editing actions run", () => {
    const { n, router } = mount({ value: "abc" })
    n.controller = {
      ...defaultInputController,
      capture(event, view) {
        if (event.pattern !== "backspace") return
        view.buffer.moveLeft()
        event.stop()
      },
    }
    router.dispatch({ event: key("backspace"), type: "key" })
    expect(n.text).toBe("abc")
    expect(n.buffer.cursor).toBe(2)
    n.controller = defaultInputController
    router.dispatch({ event: key("backspace"), type: "key" })
    expect(n.text).toBe("ac")
    n.undo()
    expect(n.text).toBe("abc")
  })

  test("a controller replaces printable-key behavior without changing other inputs", () => {
    const { n, router } = mount({
      controller: {
        key(event: RoutedKey) {
          event.stop()
        },
      },
    })
    router.dispatch({ event: key("x", { text: "x" }), type: "key" })
    expect(n.text).toBe("")
    const other = input()
    void other.emit("key", { key: key("x", { text: "x" }) })
    expect(other.text).toBe("x")
    n.controller = defaultInputController
    router.dispatch({ event: key("x", { text: "x" }), type: "key" })
    expect(n.text).toBe("x")
  })

  test("switching controllers preserves undo history and programmatic actions", () => {
    const n = input()
    n.insert("draft")
    n.controller = { key() {} }
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(4)
    n.actions["input.undo"]()
    expect(n.text).toBe("")
    n.actions["input.redo"]()
    expect(n.text).toBe("draft")
  })
})

describe("Input — Vim controller", () => {
  test.each(["\x1b", "\x1b[27u"])(
    "decoded Escape %j leaves Insert before application bindings",
    (sequence) => {
      const vim = new Vim({ opt: { initialmode: "insert" } })
      const controller = vim.controller()
      const { n, router } = mount({ controller, value: "draft" })
      const escape = vi.fn()
      n.ctx!.actions.register({ "test.escape": { keys: ["esc"], normal: ["<Esc>"], fn: escape } })
      const decoder = new Decoder()
      const sendEscape = () => {
        for (const event of [...decoder.feed(sequence), ...decoder.flush()]) router.dispatch(event)
      }
      sendEscape()
      expect(vim.mode).toBe("normal")
      expect(n.text).toBe("draft")
      expect(escape).not.toHaveBeenCalled()
      sendEscape()
      expect(escape).toHaveBeenCalledOnce()
    }
  )

  test("Vim keys compose before ordinary input bindings", () => {
    const vim = new Vim({ opt: { initialmode: "normal" } })
    const controller = vim.controller()
    const { n, router } = mount({ controller, cursor: 0, value: "one two" })
    const send = (text: string) => {
      for (const event of new Decoder().feed(text)) router.dispatch(event)
    }
    send("dw")
    expect(n.text).toBe("two")
    send("iABC")
    router.dispatch({ event: key("backspace"), type: "key" })
    router.dispatch({ event: key("esc"), type: "key" })
    expect(n.text).toBe("ABtwo")
    expect(vim.mode).toBe("normal")
    send("u")
    expect(n.text).toBe("two")
    send("u")
    expect(n.text).toBe("one two")
  })

  test("Vim yanks and puts actual image objects with fresh identities", () => {
    const vim = new Vim({ opt: { initialmode: "normal" } })
    const controller = vim.controller()
    const { n, router } = mount({ controller })
    const image = {
      data: new Uint8Array([1]),
      format: "png",
      path: "/tmp/image.png",
      type: "image",
    } as const
    n.attach(image)
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("ylp")) router.dispatch(event)
    expect(n.text).toBe("[Image #1][Image #2]")
    expect(n.buffer.length).toBe(2)
    expect(n.buffer.objects.map(({ object }) => object.id)).toEqual([1, 2])
    expect(n.buffer.objects[1].object.data).toBe(image)
    n.undo()
    expect(n.text).toBe("[Image #1]")
    n.redo()
    expect(n.consume()).toMatchObject({
      attachments: [image, image],
      value: "[Image #1][Image #2]",
    })
  })

  test("a matching clipboard read retains the rich fragment from its own image yank", async () => {
    let clipboardText = ""
    const vim = new Vim({
      opt: { clipboard: "unnamedplus", initialmode: "normal" },
      clipboard: {
        read: () => clipboardText,
        write: (register) => {
          clipboardText = register.text
        },
      },
    })
    const controller = vim.controller()
    const { n, router } = mount({ controller })
    n.attach({ data: new Uint8Array([1]), format: "png", path: "/tmp/image.png", type: "image" })
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("yl")) router.dispatch(event)
    await vim.waitForIdle()
    expect(clipboardText).toBe("[Image #1]")
    for (const event of new Decoder().feed("p")) router.dispatch(event)
    await vim.waitForIdle()
    expect(n.text).toBe("[Image #1][Image #2]")
    expect(n.buffer.objects).toHaveLength(2)
  })

  test("collapsed paste fragments stay rich through linewise Vim puts", () => {
    const vim = new Vim({ opt: { initialmode: "normal" } })
    const controller = vim.controller()
    const { n, router } = mount({ controller, pasteMaxLines: 1 })
    n.paste("first\nsecond")
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("yyp")) router.dispatch(event)
    expect(n.text).toBe("[Pasted text #1 +2 lines]\n[Pasted text #2 +2 lines]")
    expect(n.consume()).toEqual({ attachments: [], value: "first\nsecond\nfirst\nsecond" })
  })

  test("Vim zo expands only the text paste under the cursor in one undo step", async () => {
    const keys = "zo"
    const vim = new Vim({ opt: { initialmode: "normal" } })
    registerExtras(vim)
    const { n, router } = mount({ controller: vim.controller(), pasteMaxLines: 1 })
    const pasted = "first\nsecond"
    n.insert("a")
    n.paste(pasted)
    n.paste("other\npaste")
    n.attach({ data: new Uint8Array([1]), format: "png", path: "/tmp/image.png", type: "image" })
    n.buffer.cursor = 1
    const before = n.text
    for (const event of new Decoder().feed(keys)) router.dispatch(event)
    expect(n.text).toBe(`a${pasted}[Pasted text #2 +2 lines][Image #3]`)
    expect(n.buffer.cursor).toBe(1)
    expect(vim.mode).toBe("normal")
    n.undo()
    expect(n.text).toBe(before)
    n.redo()
    expect(n.text).toBe(`a${pasted}[Pasted text #2 +2 lines][Image #3]`)
    await expect(vim.getRegister()).resolves.toBeUndefined()
  })

  test.each([0, 1, 2, 3, 4, 5])(
    "Vim zO expands all text pastes with cursor at %s",
    async (cursor) => {
      const vim = new Vim({ opt: { initialmode: "normal" } })
      registerExtras(vim)
      const { n, router } = mount({ controller: vim.controller(), pasteMaxLines: 1 })
      const first = "first\nsecond"
      const second = "other\npaste"
      n.insert("a")
      n.paste(first)
      n.insert("b")
      n.paste(second)
      n.attach({ data: new Uint8Array([1]), format: "png", path: "/tmp/image.png", type: "image" })
      n.attach({ data: new Uint8Array([1]), format: "plain", path: "/tmp/file.txt", type: "text" })
      n.buffer.cursor = cursor
      const before = n.text
      const after = `a${first}b${second}[Image #3][Text #4 file.txt]`
      const expectedCursor =
        cursor + (cursor > 1 ? first.length - 1 : 0) + (cursor > 3 ? second.length - 1 : 0)
      for (const event of new Decoder().feed("zO")) router.dispatch(event)
      expect(n.text).toBe(after)
      expect(n.buffer.objects).toHaveLength(2)
      expect(n.buffer.cursor).toBe(expectedCursor)
      expect(vim.mode).toBe("normal")
      n.undo()
      expect(n.text).toBe(before)
      expect(n.buffer.cursor).toBe(cursor)
      n.redo()
      expect(n.text).toBe(after)
      expect(n.buffer.cursor).toBe(expectedCursor)
      await expect(vim.getRegister()).resolves.toBeUndefined()
    }
  )

  test.each(["zo", "zO"])(
    "Vim %s leaves ordinary text and image/file objects unchanged",
    (keys) => {
      const vim = new Vim({ opt: { initialmode: "normal" } })
      registerExtras(vim)
      const { n, router } = mount({ controller: vim.controller() })
      n.insert("a")
      n.attach({ data: new Uint8Array([1]), format: "png", path: "/tmp/image.png", type: "image" })
      n.attach({ data: new Uint8Array([1]), format: "plain", path: "/tmp/file.txt", type: "text" })
      const before = n.text
      for (const cursor of [0, 1, 2]) {
        n.buffer.cursor = cursor
        for (const event of new Decoder().feed(keys)) router.dispatch(event)
        expect(n.text).toBe(before)
        expect(n.buffer.cursor).toBe(cursor)
        expect(vim.mode).toBe("normal")
      }
    }
  )

  test("shared Vim view options update live, with input options taking precedence", async () => {
    const vim = new Vim({ opt: { initialmode: "normal" } })
    const controller = vim.controller()
    const { n } = mount({ controller, cursor: 0, value: "abcdefgh" })
    const context = ctx(4)
    vim.opt.wrap = false
    expect(await n.render(context)).toHaveLength(1)
    vim.opt.wrap = true
    vim.opt.linebreak = false
    expect(await n.render(context)).toHaveLength(2)
    n.state.wrap = "none"
    expect(await n.render(context)).toHaveLength(1)
    expect(vim.focus).toBe(n.view)
    n.unmount()
    n.view.remove()
  })

  test("removing the buffer hides its input and removes the registered view", async () => {
    const vim = new Vim()
    const controller = vim.controller()
    const { n } = mount({ controller, value: "draft" })
    n.buffer.remove()
    expect(n.view.signal.aborted).toBe(true)
    expect(vim.focus).toBeUndefined()

    expect(await n.render(ctx(20))).toEqual([])
  })

  test("native Vim motions use BufferView with input vertical actions opted out", async () => {
    const vim = new Vim({ opt: { initialmode: "normal" } })
    const controller = vim.controller()
    const { n, router } = mount({ controller, cursor: 1, value: "abcdefgh\n12345678" })
    n.ctx!.actions.register({
      "input.cursorDown": { insert: [] },
      "input.cursorUp": { insert: [] },
    })
    await n.render(ctx(4))
    const send = (keys: string) => {
      for (const event of new Decoder().feed(keys)) router.dispatch(event)
    }
    send("gj")
    expect(n.buffer.cursor).toBe(5)
    send("gk")
    expect(n.buffer.cursor).toBe(1)
    send("j")
    expect(n.buffer.cursor).toBe(10)
    n.replace("abcdefgh\n12345678", 1)
    send("dgj")
    expect(n.buffer.text).toBe("afgh\n12345678")
    n.undo()
    n.buffer.cursor = 1
    send("dj")
    expect(n.buffer.text).toBe("")
  })

  test("switching controllers finishes Vim's insertion undo group", () => {
    const { n, router } = mount({
      controller: new Vim({ opt: { initialmode: "normal" } }).controller(),
      cursor: 0,
    })
    for (const event of new Decoder().feed("iabc")) router.dispatch(event)
    n.controller = defaultInputController
    n.insert("!")
    n.undo()
    expect(n.text).toBe("abc")
    n.undo()
    expect(n.text).toBe("")
  })

  test("mode changes update native cursor shape without altering rendered text", async () => {
    const vim = new Vim({ opt: { initialmode: "insert" } })
    const controller = vim.controller()
    const { n, router } = mount({ controller, value: "abc", cursor: 1 })
    const renderCtx = ctx(20)
    const inserted = await n.render(renderCtx)
    expect(n.cursorStyle).toBe("bar")
    expect(stripAnsi(inserted.join("\n"))).toBe("abc")
    router.dispatch({ event: key("esc"), type: "key" })
    const normal = await n.render(renderCtx)
    expect(n.cursorStyle).toBe("block")
    expect(stripAnsi(normal.join("\n"))).toBe("abc")
    expect(normal).not.toBe(inserted)
  })

  test("native cursor anchors preserve wide graphemes without synthetic styling", async () => {
    const { n } = mount({
      controller: new Vim({ opt: { initialmode: "insert" } }).controller(),
      cursor: 1,
      value: "a😀b",
    })
    const rows = await n.render(ctx(20))
    expect(stripAnsi(rows.join("\n"))).toBe("a😀b")
    expect(rows.flatMap(textAnchors)).toEqual([{ column: 1, id: n.id }])
    expect(n.cursorStyle).toBe("bar")
  })

  test.each(["blur", "unmount"] as const)("%s cancels a pending clipboard put", async (event) => {
    const pending = Promise.withResolvers<string>()
    const vim = new Vim({
      opt: { clipboard: "unnamedplus", initialmode: "normal" },
      clipboard: { read: () => pending.promise, write() {} },
    })
    const controller = vim.controller()
    const { n, router } = mount({ controller, cursor: 0, value: "draft" })
    for (const keyEvent of new Decoder().feed("p")) router.dispatch(keyEvent)
    if (event === "unmount") n.unmount()
    else void n.emit("blur")
    pending.resolve("late")
    await vim.waitForIdle()
    expect(n.text).toBe("draft")
  })

  test("buffer selections are highlighted without changing visible text", async () => {
    const { n } = mount({ value: "abcdef" })
    const renderCtx = ctx(20)
    ;(renderCtx.style as { selection: (s: string) => string }).selection = (s) =>
      `\x1b[41m${s}\x1b[49m`
    n.buffer.select(1, 3)
    const rows = await n.render(renderCtx)
    expect(rows.join("\n")).toContain("\x1b[41mbc")
    expect(stripAnsi(rows.join("\n")).trimEnd()).toBe("abcdef")
  })
})

describe("Input — end-to-end via router + keymap", () => {
  test.each([
    ["ctrl-v", "\x16"],
    ["alt-v", "\x1bv"],
  ])("%s invokes the clipboard paste action", (_binding, sequence) => {
    const { n, router } = mount()
    const p = vi.spyOn(n.actions, "input.paste").mockImplementation(() => {})
    for (const event of new Decoder().feed(sequence)) router.dispatch(event)
    expect(p).toHaveBeenCalledOnce()
  })

  test("counts carriage-return lines in a bracketed paste before submitting", () => {
    const { n, router } = mount({ pasteMaxChars: 4 })
    const decoder = new Decoder()
    for (const event of decoder.feed("\x1b[200~first\rsecond\r\nthird\x1b[201~")) {
      router.dispatch(event)
    }
    expect(n.text).toBe("[Pasted text #1 +3 lines]")
    expect(n.consume().value).toBe("first\nsecond\nthird")
  })

  test("ctrl-a jumps to start of current line via keymap", () => {
    const { n, router } = mount({ cursor: 3, value: "hello" })
    router.dispatch({ event: key("a", { ctrl: true, text: "a" }), type: "key" })
    expect(n.buffer.cursor).toBe(0)
  })

  test("enter fires submit via keymap", () => {
    const { n, router } = mount({ value: "hi" })
    const seen: string[] = []
    n.on("submit", (v) => seen.push(v.value))
    router.dispatch({ event: key("enter"), type: "key" })
    expect(seen).toEqual(["hi"])
  })

  test.each([
    ["shift-enter", "\x1b[13;2u"],
    ["alt-enter", "\x1b\r"],
    ["ctrl-j", "\n"],
  ])("%s inserts a newline while plain Enter still submits", (_binding, sequence) => {
    const { n, router } = mount({ cursor: 2, value: "ab" })
    const decoder = new Decoder()
    const submitted: string[] = []
    n.on("submit", ({ value }) => submitted.push(value))
    for (const event of decoder.feed(sequence)) router.dispatch(event)
    expect(n.text).toBe("ab\n")
    expect(submitted).toEqual([])
    for (const event of decoder.feed("\r")) router.dispatch(event)
    expect(submitted).toEqual(["ab\n"])
  })

  test("unmapped printable char falls through to the raw-key fallback", () => {
    const { n, router } = mount({ cursor: 2, value: "ab" })
    router.dispatch({ event: key("x", { text: "x" }), type: "key" })
    expect(n.text).toBe("abx")
  })
})

describe("Input — render", () => {
  // Native cursors leave the text untouched; verify anchors separately from visible rows.
  async function renderInput(n: ReturnType<typeof input>, context: ReturnType<typeof createCtx>) {
    const rows = await n.render(context)
    return rows.map(stripTextAnchors)
  }

  test("empty + placeholder renders the placeholder", async () => {
    const n = input({ placeholder: "type here" })
    const rows = await renderInput(n, ctx(20))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain("type here")
  })

  test("placeholder is shown even when focused (with cursor overlay)", async () => {
    const n = input({ placeholder: "type here" })
    void n.emit("focus")
    const rows = await renderInput(n, ctx(20))
    expect(rows[0]).toContain("t")
    expect(rows[0]).toContain("ype here")
  })

  test("renders value when non-empty", async () => {
    const n = input({ value: "hello" })
    const rows = await renderInput(n, ctx(20))
    expect(rows[0]).toContain("hello")
  })

  test("renders multiple rows for a value with newlines", async () => {
    const n = input({ value: "one\ntwo" })
    const rows = await renderInput(n, ctx(20))
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatch(/^one/)
    expect(rows[1]).toMatch(/^two/)
  })

  test("cursor at the start of a later logical line renders on that line", async () => {
    const n = input({ cursor: 4, value: "one\ntwo" })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    const rows = await renderInput(n, ctx(20))
    expect(rows).toEqual(["one", "two"])
    const anchored = await n.render(ctx(20))
    expect(anchored[1]).toContain(textAnchor(n.id))
  })

  test("cursorUp from the last line renders on an empty middle line", async () => {
    const n = input({ cursor: 17, value: "asdasdaddd\nsdss\n\nsss kkkdddd" })
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(16)

    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    const rows = await renderInput(n, ctx(40))
    expect(rows).toEqual(["asdasdaddd", "sdss", " ", "sss kkkdddd"])
    const anchored = await n.render(ctx(40))
    expect(textAnchors(anchored[2])).toEqual([{ column: 0, id: n.id }])
  })

  test("renders the cursor after a double-width character", async () => {
    const n = input({ cursor: 1, value: "가a" })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")

    const rows = await renderInput(n, ctx(20))

    expect(rows).toEqual(["가a"])
    const anchored = await n.render(ctx(20))
    expect(anchored.flatMap(textAnchors)).toEqual([{ column: 2, id: n.id }])
  })

  test.each(clusters)("renders the cursor after a complete $name", async ({ text }) => {
    const n = input({ cursor: text.length, value: `${text}a` })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    expect(await renderInput(n, ctx(20))).toEqual([`${text}a`])
  })

  test("cursorLeft from the end of a multiline input visibly moves onto the last char", async () => {
    const value = "one\ntwo\nthree\nfour"
    const n = input({ cursor: value.length, value })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    n.actions["input.cursorLeft"]()
    expect(n.buffer.cursor).toBe(value.length - 1)

    const rows = await renderInput(n, ctx(20))
    expect(rows).toEqual(["one", "two", "three", "four"])
    const anchored = await n.render(ctx(20))
    expect(textAnchors(anchored[3])).toEqual([{ column: 3, id: n.id }])
  })

  test("word-wraps a long line across multiple rows", async () => {
    const n = input({ value: "hello world foo bar" })
    const rows = await renderInput(n, ctx(10))
    expect(rows.length).toBeGreaterThan(1)
    expect(rows.join("")).toContain("hello")
    expect(rows.join("")).toContain("bar")
  })

  test("soft-wrap suppresses one leading continuation space", async () => {
    const n = input({ value: "hello world" })
    const rows = await renderInput(n, ctx(5))
    expect(rows).toEqual(["hello", "world"])
  })

  test("soft-wrap preserves additional intentional continuation spaces", async () => {
    const n = input({ value: "hello  world" })
    const rows = await renderInput(n, ctx(5))
    expect(rows).toEqual(["hello", " ", "world"])
  })

  test("explicit newline preserves leading whitespace", async () => {
    const n = input({ value: "hello\n world" })
    const rows = await renderInput(n, ctx(5))
    expect(rows).toEqual(["hello", " ", "world"])
  })

  test("cursor at end of a wrapped line renders without crashing", async () => {
    const n = input({ value: "hello world" })
    void n.emit("focus")
    const rows = await renderInput(n, ctx(5))
    expect(rows.length).toBeGreaterThan(1)
    expect(rows.join("")).toContain("hello")
    expect(rows.join("")).toContain("world")
  })

  test("a long draft stays intact and scrolls to keep the cursor in view", async () => {
    const value = "one\ntwo\nthree\nfour\nfive"
    const n = input({ maxHeight: 3, value })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    const renderCtx = ctx(20)
    const visible = async () => {
      const rows = await renderInput(n, renderCtx)
      return rows.map((row) => stripAnsi(row))
    }
    expect(await visible()).toEqual(["four", "five ", "↑ 3"])
    n.buffer.cursor = 0
    expect(await visible()).toEqual(["one", "two", "↓ 3"])
    n.actions["input.cursorDown"]()
    n.actions["input.cursorDown"]()
    expect(await visible()).toEqual(["two", "three", "↑ 1  ↓ 2"])
    expect(n.consume().value).toBe(value)
  })

  test("vertical movement follows soft wraps before recalling history", async () => {
    const n = input({ cursor: 13, history: ["previous"], maxHeight: 2, value: "hello world again" })
    await n.render(ctx(6))
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(7)
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(1)
    n.actions["input.cursorDown"]()
    expect(n.buffer.cursor).toBe(7)
    await n.render(ctx(40))
    n.actions["input.cursorUp"]()
    expect(n.text).toBe("previous")
  })

  test("styled wrapping uses the same rows as cursor navigation", async () => {
    const n = input({
      cursor: 6,
      format: (value) => `\x1b[1m${value}\x1b[22m`,
      value: "hello world",
    })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    const rows = await renderInput(n, ctx(5))
    expect(rows.map((row) => stripAnsi(row))).toEqual(["hello", "world"])
    n.actions["input.cursorUp"]()
    expect(n.buffer.cursor).toBe(0)
  })

  test("a one-row viewport keeps the cursor visible without an overflow indicator", async () => {
    const n = input({ cursor: 0, maxHeight: 1, value: "one\ntwo" })
    n.mount(mockMountCtx("ui"))
    void n.emit("focus")
    const renderCtx = ctx(20)
    expect(await renderInput(n, renderCtx)).toEqual(["one"])
    n.actions["input.cursorDown"]()
    expect(await renderInput(n, renderCtx)).toEqual(["two"])
  })

  test("row width matches ctx width (padded)", async () => {
    const n = input({ value: "x" })
    const rows = await renderInput(n, ctx(10))
    expect(rows[0]).toMatch(/^x/)
  })
})

describe("Input — undo and redo", () => {
  function type(n: ReturnType<typeof input>, text: string) {
    for (const char of text) void n.emit("key", { key: key(char, { text: char }) })
  }

  test("groups typing and restores cursor positions across navigation", () => {
    const n = input()
    type(n, "abc")
    n.actions["input.cursorLeft"]()
    type(n, "X")
    n.undo()
    expect({ cursor: n.buffer.cursor, text: n.buffer.text }).toEqual({ cursor: 2, text: "abc" })
    n.undo()
    expect({ cursor: n.buffer.cursor, text: n.buffer.text }).toEqual({ cursor: 0, text: "" })
    n.redo()
    expect({ cursor: n.buffer.cursor, text: n.buffer.text }).toEqual({ cursor: 2, text: "abc" })
    n.redo()
    expect({ cursor: n.buffer.cursor, text: n.buffer.text }).toEqual({ cursor: 3, text: "abXc" })
  })

  test("typing groups end after a pause or one second of continuous input", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1000)
    try {
      const n = input()
      type(n, "a")
      now.mockReturnValue(1500)
      type(n, "b")
      now.mockReturnValue(2000)
      type(n, "c")
      now.mockReturnValue(3000)
      type(n, "d")
      n.undo()
      expect(n.text).toBe("abc")
      n.undo()
      expect(n.text).toBe("ab")
      n.undo()
      expect(n.text).toBe("")
    } finally {
      now.mockRestore()
    }
  })

  test("groups backspaces separately from typing without splitting graphemes", () => {
    const n = input({ value: "a👩‍💻e\u0301" })
    n.actions["input.deleteCharBack"]()
    n.actions["input.deleteCharBack"]()
    expect(n.text).toBe("a")
    n.undo()
    expect(n.text).toBe("a👩‍💻e\u0301")
    n.redo()
    type(n, "z")
    n.undo()
    expect(n.text).toBe("a")
    n.undo()
    expect(n.text).toBe("a👩‍💻e\u0301")
  })

  test("a new edit after undo clears redo; cursor movement alone does not", () => {
    const n = input()
    n.insert("first")
    n.insert("second")
    n.undo()
    n.actions["input.cursorLineStart"]()
    n.redo()
    expect(n.text).toBe("firstsecond")
    n.undo()
    n.insert("new")
    n.redo()
    expect(n.text).toBe("newfirst")
  })

  test("programmatic replacements preserve their original draft and cursor", () => {
    const n = input({ cursor: 2, value: "hello" })
    n.replace("completed text", 9)
    n.undo()
    expect({ cursor: n.buffer.cursor, text: n.buffer.text }).toEqual({ cursor: 2, text: "hello" })
    n.redo()
    expect({ cursor: n.buffer.cursor, text: n.buffer.text }).toEqual({
      cursor: 9,
      text: "completed text",
    })
  })

  test("paste and smart newline are separate from typed text", () => {
    const n = input()
    type(n, "  hello")
    n.paste(" world")
    n.actions["input.insertNewline"]()
    expect(n.text).toBe("  hello world\n  ")
    n.undo()
    expect(n.text).toBe("  hello world")
    n.undo()
    expect(n.text).toBe("  hello")
    n.undo()
    expect(n.text).toBe("")
  })

  test("undo restores a deleted paste marker and its expanded content without emitting attach again", () => {
    const n = input({ pasteMaxChars: 4 })
    const attached = vi.fn()
    n.on("attach", attached)
    n.paste("large pasted content")
    const marker = n.text
    n.actions["input.deleteCharBack"]()
    expect(n.text).toBe("")
    n.undo()
    expect(n.text).toBe(marker)
    expect(attached).toHaveBeenCalledTimes(1)
    expect(n.consume().value).toBe("large pasted content")
    n.undo()
    expect(n.text).toBe("")
  })

  test("expanding a repeated paste is undoable with its metadata", () => {
    const n = input({ pasteMaxChars: 4 })
    n.paste("large paste")
    n.paste("large paste")
    expect(n.text).toBe("large paste")
    n.undo()
    expect(n.text).toBe("[Pasted text #1 +1 lines]")
    n.redo()
    expect(n.consume().value).toBe("large paste")
  })

  test("clearing and restoring attachments also restores marker numbering", () => {
    const n = input()
    const first = {
      data: new Uint8Array(),
      format: "png" as const,
      path: "/tmp/a.png",
      type: "image" as const,
    }
    const second = { ...first, path: "/tmp/b.png" }
    n.attach(first)
    n.replace("")
    n.undo()
    expect(n.text).toBe("[Image #1]")
    n.attach(second)
    expect(n.text).toBe("[Image #1][Image #2]")
    n.undo()
    n.redo()
    expect(n.consume().attachments).toEqual([
      expect.objectContaining(first),
      expect.objectContaining(second),
    ])
  })

  test("external editor changes are one step and retain staged data when undone", async () => {
    const n = input({ pasteMaxChars: 4 })
    const image = {
      data: new Uint8Array(),
      format: "png" as const,
      path: "/tmp/a.png",
      type: "image" as const,
    }
    n.paste("large paste")
    n.attach(image)
    const before = n.text
    await n.edit(() => "edited")
    n.undo()
    expect(n.text).toBe(before)
    expect(n.consume()).toMatchObject({ attachments: [image], value: "large paste[Image #2]" })
  })

  test("history browsing preserves the current draft's attachments and undo stacks", () => {
    const n = input({ history: ["previous"] })
    type(n, "draft")
    n.attach({ data: new Uint8Array(), format: "png" as const, path: "/tmp/a.png", type: "image" })
    n.actions["input.cursorUp"]()
    expect(n.text).toBe("previous")
    n.actions["input.cursorDown"]()
    expect(n.text).toBe("draft[Image #1]")
    n.undo()
    expect(n.text).toBe("draft")
    n.undo()
    expect(n.text).toBe("")
    n.redo()
    n.redo()
    expect(n.consume().attachments).toHaveLength(1)
  })

  test("submission and raw state changes establish a fresh undo baseline", () => {
    const n = input()
    n.insert("sent")
    n.actions["input.submit"]()
    n.undo()
    expect(n.text).toBe("")
    n.insert("next")
    n.buffer.load("externally replaced")
    n.undo()
    expect(n.text).toBe("externally replaced")
    n.insert("!")
    n.undo()
    expect(n.text).toBe("externally replaced")
  })

  test("the undo stack keeps the most recent 100 edits", () => {
    const n = input()
    for (let i = 0; i < 101; i++) n.insert("x")
    for (let i = 0; i < 101; i++) n.undo()
    expect(n.text).toBe("x")
    for (let i = 0; i < 100; i++) n.redo()
    expect(n.text).toBe("x".repeat(101))
  })

  test.each(["\x1f", "\x1b[45;5u"])("legacy and extended undo bindings work: %j", (sequence) => {
    const { n, router } = mount()
    n.insert("hello")
    for (const event of new Decoder().feed(sequence)) router.dispatch(event)
    expect(n.text).toBe("")
    for (const event of new Decoder().feed("\x1b[46;5u")) router.dispatch(event)
    expect(n.text).toBe("hello")
  })

  test("Ctrl-Z stays available for suspend on Unix, and is undo on Windows", () => {
    const { n, router } = mount()
    n.insert("hello")
    for (const event of new Decoder().feed("\x1a")) router.dispatch(event)
    expect(n.text).toBe(process.platform === "win32" ? "" : "hello")
    expect(defaultActions["input.redo"].keys).toContain("ctrl-.")
  })
})

test("clipboard file batches are restored as a single undo step", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-input-undo-"))
  const paths = [join(dir, "a.txt"), join(dir, "b.txt")]
  for (const path of paths) writeFileSync(path, "hello")
  const read = vi.spyOn(clipboard, "read").mockResolvedValue({ kind: "files", paths })
  try {
    const n = input()
    const attached = Promise.withResolvers<void>()
    let count = 0
    n.on("attach", () => {
      if (++count === 2) attached.resolve()
    })
    n.actions["input.paste"]()
    await attached.promise
    const markers = n.text
    n.undo()
    expect(n.text).toBe("")
    n.redo()
    expect(n.text).toBe(markers)
    expect(n.consume().attachments.map((part) => part.path)).toEqual(paths)
    expect(count).toBe(2)
  } finally {
    read.mockRestore()
    rmSync(dir, { force: true, recursive: true })
  }
})

test("word deletion treats collapsed paste markers atomically and is undoable", () => {
  const n = input({ pasteMaxChars: 4 })
  n.paste("long pasted content")
  const marker = n.text
  n.actions["input.deleteWordBack"]()
  expect(n.text).toBe("")
  n.undo()
  expect(n.text).toBe(marker)
  expect(n.consume().value).toBe("long pasted content")
})

test.each(["p", "P"])("Visual %s replaces rich objects without losing payloads", async (put) => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const source = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/source.png",
    type: "image",
  } as const
  const target = {
    data: new Uint8Array([2]),
    format: "png",
    path: "/tmp/target.png",
    type: "image",
  } as const
  const send = (keys: string) => {
    for (const event of new Decoder().feed(keys)) router.dispatch(event)
  }
  try {
    n.attach(source)
    n.insert("x")
    n.attach(target)
    n.buffer.cursor = 0
    send(`ylllv${put}`)
    expect(n.text).toBe("[Image #1]x[Image #3]")
    expect(n.buffer.objects.map(({ object }) => object.data)).toEqual([source, source])
    const register = await vim.getRegister()
    expect(register?.fragment?.lines[0][0]).toMatchObject({
      type: "object",
      data: put === "p" ? target : source,
    })
    send("u")
    expect(n.text).toBe("[Image #1]x[Image #2]")
    expect(n.buffer.objects.map(({ object }) => object.data)).toEqual([source, target])
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test.each(["p", "P"])(
  "Visual %s waits for clipboard attachments before replacing the selection",
  async (put) => {
    const image = {
      data: new Uint8Array([1]),
      format: "png",
      path: "/tmp/source.png",
      type: "image",
    } as const
    const pending = Promise.withResolvers<{
      lines: { type: "object"; id: number; data: typeof image }[][]
    }>()
    const write = vi.fn()
    const vim = new Vim({
      opt: { initialmode: "normal", clipboard: "unnamedplus" },
      clipboard: { read: () => pending.promise, write },
    })
    const { n, router } = mount({ controller: vim.controller(), value: "abc", cursor: 1 })
    try {
      for (const event of new Decoder().feed(`v${put}`)) router.dispatch(event)
      expect(n.text).toBe("abc")
      expect(vim.mode).toBe("visual")
      expect(write).not.toHaveBeenCalled()
      pending.resolve({ lines: [[{ type: "object", id: 0, data: image }]] })
      await vim.waitForIdle()
      expect(n.text).toBe("a[Image #1]c")
      expect(vim.mode).toBe("normal")
      if (put === "p")
        expect(write).toHaveBeenCalledWith(expect.objectContaining({ text: "b", linewise: false }))
      else expect(write).not.toHaveBeenCalled()
      expect(n.consume()).toMatchObject({ value: "a[Image #1]c", attachments: [image] })
    } finally {
      n.unmount()
      n.buffer.remove()
    }
  }
)

test("a stale Visual clipboard put does not delete the edited draft or write a register", async () => {
  const pending = Promise.withResolvers<string>()
  const write = vi.fn()
  const vim = new Vim({
    opt: { initialmode: "normal", clipboard: "unnamedplus" },
    clipboard: { read: () => pending.promise, write },
  })
  const { n, router } = mount({ controller: vim.controller(), value: "abc", cursor: 1 })
  try {
    for (const event of new Decoder().feed("vp")) router.dispatch(event)
    n.replace("new draft")
    pending.resolve("late clipboard")
    await vim.waitForIdle()
    expect(n.text).toBe("new draft")
    expect(write).not.toHaveBeenCalled()
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("Neovim Y keeps rich attachment fragments", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  try {
    n.attach(image)
    n.insert("tail")
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("Y")) router.dispatch(event)
    expect(n.text).toBe("[Image #1]tail")
    const register = await vim.getRegister()
    expect(register?.fragment?.lines[0][0]).toMatchObject({
      type: "object",
      data: image,
    })
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("substitute treats an attachment as one character and undoes with inserted text", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  try {
    n.attach(image)
    n.insert("tail")
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("sX")) router.dispatch(event)
    router.dispatch({ event: key("esc"), type: "key" })
    expect(n.text).toBe("Xtail")
    for (const event of new Decoder().feed("u")) router.dispatch(event)
    expect(n.text).toBe("[Image #1]tail")
    expect(n.buffer.objects[0].object.data).toBe(image)
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("Visual word-object growth retains attachment fragments", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  try {
    n.insert("one ")
    n.attach(image)
    n.insert(" tail")
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("viwiwiwy")) router.dispatch(event)
    const register = await vim.getRegister()
    expect(register?.text).toBe("one [Image #1]")
    expect(register?.fragment?.lines[0][1]).toMatchObject({ type: "object", data: image })
    expect(n.text).toBe("one [Image #1] tail")
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("forward delimiter objects do not search inside collapsed paste payloads", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller(), pasteMaxLines: 1 })
  const pasted = "hidden (payload)\nmore"
  try {
    n.paste(pasted)
    n.insert(" (visible)")
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("di(")) router.dispatch(event)
    expect(n.text).toBe("[Pasted text #1 +2 lines] ()")
    expect(n.buffer.objects[0].object.data).toEqual({ type: "paste", text: pasted })
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("character-find motions skip marker labels and preserve atomic attachments in operators", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  const send = (keys: string) => {
    for (const event of new Decoder().feed(keys)) router.dispatch(event)
  }
  try {
    n.insert("a")
    n.attach(image)
    n.insert("b,c")
    n.buffer.cursor = 0
    send("fI")
    await vim.waitForIdle()
    expect(n.buffer.cursor).toBe(0)
    send("df,")
    await vim.waitForIdle()
    expect(n.text).toBe("c")
    const register = await vim.getRegister()
    expect(register?.fragment?.lines[0][1]).toMatchObject({ type: "object", data: image })
    send("u")
    expect(n.text).toBe("a[Image #1]b,c")
    expect(n.buffer.objects[0].object.data).toBe(image)
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("paragraph objects preserve attachment payloads across yank, delete and undo", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  const send = (keys: string) => {
    for (const event of new Decoder().feed(keys)) router.dispatch(event)
  }
  try {
    n.insert("one\n")
    n.attach(image)
    n.insert("\n\nnext")
    n.buffer.cursor = 4
    send("yip")
    const register = await vim.getRegister()
    expect(register?.linewise).toBe(true)
    expect(register?.fragment?.lines[1][0]).toMatchObject({ type: "object", data: image })
    send("dip")
    expect(n.text).toBe("\nnext")
    send("u")
    expect(n.text).toBe("one\n[Image #1]\n\nnext")
    expect(n.buffer.objects[0].object.data).toBe(image)
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("absolute column motions keep attachment markers atomic", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  try {
    n.insert("a")
    n.attach(image)
    n.insert(" tail")
    n.buffer.cursor = 0
    for (const event of new Decoder().feed("5|")) router.dispatch(event)
    expect(n.buffer.cursor).toBe(1)
    expect(n.buffer.objectAt(n.buffer.cursor)?.data).toBe(image)
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("previous word-end operators retain rich attachment fragments", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  try {
    n.insert("one ")
    n.attach(image)
    n.insert(" tail")
    n.buffer.cursor = n.buffer.before(n.buffer.length)
    for (const event of new Decoder().feed("yge")) router.dispatch(event)
    const register = await vim.getRegister()
    expect(register?.text).toBe("[Image #1] tail")
    expect(register?.fragment?.lines[0][0]).toMatchObject({ type: "object", data: image })
    expect(n.buffer.cursor).toBe(4)
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("r replaces an attachment atomically without overwriting registers", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1]),
    format: "png",
    path: "/tmp/image.png",
    type: "image",
  } as const
  const send = (keys: string) => {
    for (const event of new Decoder().feed(keys)) router.dispatch(event)
  }
  try {
    n.attach(image)
    n.insert("tail")
    n.buffer.cursor = 0
    send("ylrX")
    await vim.waitForIdle()
    expect(n.text).toBe("Xtail")
    expect(n.buffer.objects).toHaveLength(0)
    const register = await vim.getRegister()
    expect(register?.fragment?.lines[0][0]).toMatchObject({ type: "object", data: image })
    send("u")
    expect(n.text).toBe("[Image #1]tail")
    expect(n.buffer.objects[0].object.data).toBe(image)
  } finally {
    n.unmount()
    n.buffer.remove()
  }
})

test("dot repeats rich insertion as one undoable edit with fresh object IDs", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller(), value: "ab cd" })
  const decoder = new Decoder()
  const send = (keys: string) => {
    for (const event of decoder.feed(keys)) router.dispatch(event)
  }
  const payload = "one\ntwo\nthree\nfour\nfive\nsix"
  send("i")
  n.paste(payload)
  router.dispatch({ event: key("esc"), type: "key" })
  send("w.")
  expect(n.buffer.objects).toHaveLength(2)
  expect(n.buffer.objects.map(({ object }) => object.data)).toEqual([
    { text: payload, type: "paste" },
    { text: payload, type: "paste" },
  ])
  expect(new Set(n.buffer.objects.map(({ object }) => object.id)).size).toBe(2)
  send("u")
  expect(n.buffer.objects).toHaveLength(1)
})

test("dot repeats named rich puts without capturing the source view", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const image = {
    data: new Uint8Array([1, 2, 3]),
    format: "png" as const,
    path: "/tmp/image.png",
    type: "image" as const,
  }
  n.attach(image)
  n.insert(" x")
  n.buffer.cursor = 0
  const decoder = new Decoder()
  const send = (keys: string) => {
    for (const event of decoder.feed(keys)) router.dispatch(event)
  }
  send('"ayl$"ap.')
  expect(n.buffer.objects).toHaveLength(3)
  expect(new Set(n.buffer.objects.map(({ object }) => object.id)).size).toBe(3)
  expect(n.buffer.objects.map(({ object }) => object.data)).toEqual([image, image, image])
  send("u")
  expect(n.buffer.objects).toHaveLength(2)
})

test("dot clipboard puts refresh rich content and discard stale reads", async () => {
  const a = { data: new Uint8Array([1]), format: "png", type: "image" as const }
  const b = { data: new Uint8Array([2]), format: "png", type: "image" as const }
  let image = a
  const pending = Promise.withResolvers<string>()
  let deferred = false
  const read = vi.fn(() =>
    deferred ? pending.promise : { lines: [[{ data: image, id: 0, type: "object" as const }]] }
  )
  const vim = new Vim({
    opt: { initialmode: "normal", clipboard: "unnamedplus" },
    clipboard: { read, write() {} },
  })
  const { n, router } = mount({ controller: vim.controller(), value: "a" })
  const decoder = new Decoder()
  const send = (keys: string) => {
    for (const event of decoder.feed(keys)) router.dispatch(event)
  }
  send("p")
  await vim.waitForIdle()
  image = b
  send(".")
  await vim.waitForIdle()
  expect(n.buffer.objects.map(({ object }) => object.data)).toEqual([a, b])
  deferred = true
  send(".")
  n.replace("new draft")
  pending.resolve("stale")
  await vim.waitForIdle()
  expect(n.text).toBe("new draft")
  expect(n.buffer.objects).toHaveLength(0)
})

test("gv and endpoint swapping keep attachment markers atomic", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  n.attach({ data: new Uint8Array([1]), format: "png", path: "/tmp/image.png", type: "image" })
  n.insert(" tail")
  n.buffer.cursor = 0
  const decoder = new Decoder()
  const send = (keys: string) => {
    for (const event of decoder.feed(keys)) router.dispatch(event)
  }
  send("vl")
  const selected = n.buffer.selection
  send("o")
  expect(n.buffer.selection).toEqual({ anchor: selected!.head, head: selected!.anchor })
  router.dispatch({ event: key("esc"), type: "key" })
  send("gv")
  expect(n.buffer.selection).toEqual({ anchor: selected!.head, head: selected!.anchor })
  expect(n.buffer.cursor).toBe(0)
  send("y")
  const register = await vim.getRegister()
  expect(register!.fragment!.lines[0]![0]!.type).toBe("object")
  expect(n.buffer.objects).toHaveLength(1)
})

test("percent skips attachment labels and collapsed payload delimiters", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller() })
  const payload = "(hidden)\none\ntwo\nthree\nfour\nfive"
  n.paste(payload)
  n.insert(" [real]")
  n.buffer.cursor = 0
  const decoder = new Decoder()
  for (const event of decoder.feed("%")) router.dispatch(event)
  expect(n.buffer.cursor).toBe(7)
  expect(n.buffer.objects).toHaveLength(1)
  expect(n.buffer.objects[0]!.object.data).toEqual({ text: payload, type: "paste" })
})

test("sentence objects keep attachments atomic and ignore hidden paste punctuation", async () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller(), pasteMaxLines: 1 })
  const payload = "Hidden. sentence\nSecond! sentence"
  n.paste(payload)
  n.insert(" First. Second.")
  n.buffer.cursor = 0
  const decoder = new Decoder()
  for (const event of decoder.feed("yis")) router.dispatch(event)
  const reg = await vim.getRegister('"')
  expect(reg?.text).toBe("[Pasted text #1 +2 lines] First.")
  expect(reg?.fragment?.lines[0]?.[0]).toMatchObject({
    type: "object",
    data: { type: "paste", text: payload },
  })
  expect(n.buffer.objects).toHaveLength(1)
  n.view.remove()
})

test("sentence motion skips collapsed payloads and finds the visible sentence boundary", () => {
  const vim = new Vim({ opt: { initialmode: "normal" } })
  const { n, router } = mount({ controller: vim.controller(), pasteMaxLines: 1 })
  n.paste("Hidden. sentence\nAnother! sentence")
  n.insert(" First. Second.")
  n.buffer.cursor = 0
  const decoder = new Decoder()
  for (const event of decoder.feed(")")) router.dispatch(event)
  expect(n.buffer.text.slice(n.buffer.cursor)).toBe("Second.")
  expect(n.buffer.objects).toHaveLength(1)
  n.view.remove()
})

test("Input resolves live editing defaults before rendering and preserves explicit overrides", async () => {
  const vim = new Vim({ opt: { autoindent: false, expandtab: false, tabwidth: 8 } })
  const n = input({ controller: vim.controller(), cursor: 3, value: "abc" })
  expect(n.view.tabWidth).toBe(8)
  n.actions["input.insertTab"]()
  expect(n.text).toBe("abc\t")
  vim.opt.expandtab = true
  vim.opt.tabwidth = 4
  n.replace("abc", 3)
  n.actions["input.insertTab"]()
  expect(n.text).toBe("abc ")
  n.state.tabWidth = 2
  n.view.configure({ tabWidth: 6, wrap: "none" })
  await n.render(ctx(12))
  expect(n.view.tabWidth).toBe(6)
  expect(n.view.wrap).toBe("none")
  n.replace("x", 1)
  n.actions["input.insertTab"]()
  expect(n.text).toBe("x     ")
  n.view.configure({ tabWidth: undefined, wrap: undefined })
  expect(n.view.tabWidth).toBe(2)
  n.state.tabWidth = undefined
  expect(n.view.tabWidth).toBe(4)
  n.replace("  text", 6)
  n.actions["input.insertNewline"]()
  expect(n.text).toBe("  text\n")
  vim.opt.autoindent = true
  n.replace("  text", 6)
  n.actions["input.insertNewline"]()
  expect(n.text).toBe("  text\n  ")
  n.buffer.remove()
})

test("controller replacement does not leave old editing defaults on an input", () => {
  const first = new Vim({ opt: { autoindent: false, expandtab: false, tabwidth: 8 } })
  const second = new Vim({ opt: { autoindent: true, expandtab: true, tabwidth: 2 } })
  const n = input({ controller: first.controller(), cursor: 1, value: "x" }).mount(mockMountCtx())
  expect(n.view.tabWidth).toBe(8)
  n.controller = second.controller()
  expect(n.view.tabWidth).toBe(2)
  expect(n.view.expandTab).toBe(true)
  n.controller = defaultInputController
  expect(n.view.tabWidth).toBe(4)
  expect(n.view.expandTab).toBe(true)
  expect(n.view.autoIndent).toBe(true)
  n.unmount()
  n.buffer.remove()
})

test("explicit view configuration invalidates an already rendered Input without text edits", async () => {
  const n = input({ value: "abcd" })
  const render = ctx(2)
  const before = await n.render(render)
  n.view.configure({ wrap: "none" })
  const after = await n.render(render)
  expect(after).not.toEqual(before)
  expect(after.map((line) => stripTextAnchors(stripAnsi(line))).join("")).toContain("abcd")
  n.view.configure({ wrap: undefined })
  expect(await n.render(render)).toEqual(before)
  n.buffer.remove()
})
