import { describe, expect, test } from "vitest"
import { Decoder } from "../../src/input/decoder.ts"

// Tiny assertion helpers to keep test cases focused on the event shapes.
function keys(d: Decoder, bytes: string): { name: string; mods: string }[] {
  const out: { name: string; mods: string }[] = []
  for (const ev of d.feed(bytes)) {
    if (ev.type !== "key") throw new Error(`expected key event, got ${ev.type}`)
    const mods = [
      ev.event.ctrl && "c",
      ev.event.alt && "a",
      ev.event.shift && "s",
      ev.event.meta && "m",
    ]
      .filter(Boolean)
      .join("")
    out.push({ mods, name: ev.event.name })
  }
  return out
}

describe("Decoder — plain characters", () => {
  test("prints ASCII letter as a key with that name", () => {
    expect(keys(new Decoder(), "a")).toEqual([{ mods: "", name: "a" }])
  })

  test("several chars in one chunk yield several events", () => {
    expect(keys(new Decoder(), "abc")).toEqual([
      { mods: "", name: "a" },
      { mods: "", name: "b" },
      { mods: "", name: "c" },
    ])
  })

  test("uppercase (shifted) letter — name is the uppercase char, shift set", () => {
    // Terminals already encode Shift+a as the literal "A" byte; we only
    // set the shift flag (derived from "A" being uppercase letter) so
    // keyMatches("s-A") works.
    expect(keys(new Decoder(), "A")).toEqual([{ mods: "s", name: "A" }])
  })

  test("space character is keyed as 'space' with text=' '", () => {
    const evs = new Decoder().feed(" ")
    expect(evs).toHaveLength(1)
    expect(evs[0]).toEqual({
      event: {
        alt: false,
        ctrl: false,
        meta: false,
        name: "space",
        shift: false,
        text: " ",
      },
      type: "key",
    })
  })
})

describe("Decoder — legacy modified keys", () => {
  test("decodes Shift+Tab via CSI Z", () => {
    expect(keys(new Decoder(), "\x1b[Z\t")).toEqual([
      { mods: "s", name: "tab" },
      { mods: "", name: "tab" },
    ])
  })

  test("decodes Shift+Enter when modifyOtherKeys reports are already enabled", () => {
    expect(keys(new Decoder(), "\x1b[27;2;13~")).toEqual([{ mods: "s", name: "enter" }])
  })
})

describe("Decoder — Kitty keyboard protocol", () => {
  test("drops Hyper chords without inserting text or dispatching a different key", () => {
    expect(new Decoder().feed("\x1b[97;17u\x1b[13;21u\x1b[1;17A\x1b[3;17~")).toEqual([])
  })

  test("uses the shifted codepoint for text without changing the binding key", () => {
    const decoder = new Decoder()
    expect(decoder.feed("\x1b[97:65;2u")).toEqual([
      {
        event: {
          alt: false,
          ctrl: false,
          meta: false,
          name: "a",
          shift: true,
          text: "A",
        },
        type: "key",
      },
    ])
    expect(decoder.feed("\x1b[97:65;6u")).toEqual([
      {
        event: { alt: false, ctrl: true, meta: false, name: "a", shift: true },
        type: "key",
      },
    ])
  })

  test("distinguishes split Shift+Enter from plain Enter and legacy Alt+Enter", () => {
    const decoder = new Decoder()
    expect(decoder.feed("\x1b[13;")).toEqual([])
    expect(keys(decoder, "2u\r\x1b\r")).toEqual([
      { mods: "s", name: "enter" },
      { mods: "", name: "enter" },
      { mods: "a", name: "enter" },
    ])
  })

  test("distinguishes Ctrl+H from Backspace", () => {
    expect(keys(new Decoder(), "\x1b[104;5u\x7f")).toEqual([
      { mods: "c", name: "h" },
      { mods: "", name: "backspace" },
    ])
  })

  test("maps keypad Enter and navigation to existing key names", () => {
    expect(
      keys(new Decoder(), "\x1b[57414;2u\x1b[57419u\x1b[57423u\x1b[57422u\x1b[57426u")
    ).toEqual([
      { mods: "s", name: "enter" },
      { mods: "", name: "up" },
      { mods: "", name: "home" },
      { mods: "", name: "pagedown" },
      { mods: "", name: "delete" },
    ])
  })

  test("decodes CSI function keys without treating cursor reports as F3", () => {
    expect(keys(new Decoder(), "\x1b[1;2P\x1b[1Q\x1b[13~\x1b[1;5S\x1b[1;5R")).toEqual([
      { mods: "s", name: "f1" },
      { mods: "", name: "f2" },
      { mods: "", name: "f3" },
      { mods: "c", name: "f4" },
    ])
  })

  test("decodes Escape and modified keys, but ignores release reports", () => {
    expect(keys(new Decoder(), "\x1b[27u\x1b[99;5u\x1b[13;2:3u")).toEqual([
      { mods: "", name: "esc" },
      { mods: "c", name: "c" },
    ])
  })
})

describe("Decoder — control characters", () => {
  test("ctrl+c via 0x03", () => {
    expect(keys(new Decoder(), "\x03")).toEqual([{ mods: "c", name: "c" }])
  })

  test("enter via 0x0d", () => {
    expect(keys(new Decoder(), "\r")).toEqual([{ mods: "", name: "enter" }])
  })

  test("Ctrl+J via LF or CSI-u", () => {
    expect(keys(new Decoder(), "\n\x1b[106;5u")).toEqual([
      { mods: "c", name: "j" },
      { mods: "c", name: "j" },
    ])
  })

  test("tab via 0x09", () => {
    expect(keys(new Decoder(), "\t")).toEqual([{ mods: "", name: "tab" }])
  })

  test("backspace via 0x7f", () => {
    expect(keys(new Decoder(), "\x7f")).toEqual([{ mods: "", name: "backspace" }])
  })

  test("ctrl-a via 0x01", () => {
    expect(keys(new Decoder(), "\x01")).toEqual([{ mods: "c", name: "a" }])
  })
})

describe("Decoder — CSI sequences", () => {
  test("arrow up via ESC [ A", () => {
    expect(keys(new Decoder(), "\x1b[A")).toEqual([{ mods: "", name: "up" }])
  })

  test("arrows, one of each direction", () => {
    expect(keys(new Decoder(), "\x1b[A\x1b[B\x1b[C\x1b[D")).toEqual([
      { mods: "", name: "up" },
      { mods: "", name: "down" },
      { mods: "", name: "right" },
      { mods: "", name: "left" },
    ])
  })

  test("ctrl+up via ESC [ 1 ; 5 A", () => {
    expect(keys(new Decoder(), "\x1b[1;5A")).toEqual([{ mods: "c", name: "up" }])
  })

  test("shift+alt+right via ESC [ 1 ; 4 C", () => {
    expect(keys(new Decoder(), "\x1b[1;4C")).toEqual([{ mods: "as", name: "right" }])
  })

  test("delete via ESC [ 3 ~", () => {
    expect(keys(new Decoder(), "\x1b[3~")).toEqual([{ mods: "", name: "delete" }])
  })

  test("pageup via ESC [ 5 ~", () => {
    expect(keys(new Decoder(), "\x1b[5~")).toEqual([{ mods: "", name: "pageup" }])
  })

  test("F5 via ESC [ 15 ~", () => {
    expect(keys(new Decoder(), "\x1b[15~")).toEqual([{ mods: "", name: "f5" }])
  })
})

describe("Decoder — SS3 function keys", () => {
  test("F1 via ESC O P", () => {
    expect(keys(new Decoder(), "\x1bOP")).toEqual([{ mods: "", name: "f1" }])
  })

  test("F4 via ESC O S", () => {
    expect(keys(new Decoder(), "\x1bOS")).toEqual([{ mods: "", name: "f4" }])
  })
})

describe("Decoder — ESC handling", () => {
  test("bare ESC is pending until flush", () => {
    const d = new Decoder()
    expect(d.feed("\x1b")).toEqual([])
    const out = d.flush()
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ event: { name: "esc" }, type: "key" })
  })

  test("ESC followed by char = alt+char", () => {
    expect(keys(new Decoder(), "\x1ba")).toEqual([{ mods: "a", name: "a" }])
  })

  test("stream split mid-CSI — holds state across feed() calls", () => {
    const d = new Decoder()
    expect(d.feed("\x1b")).toEqual([])
    expect(d.feed("[")).toEqual([])
    const out = d.feed("A")
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ event: { name: "up" }, type: "key" })
  })
})

describe("Decoder — mouse", () => {
  test("decodes SGR scroll wheel events", () => {
    expect(new Decoder().feed("\x1b[<64;10;5M")).toEqual([
      {
        alt: false,
        ctrl: false,
        deltaY: -1,
        kind: "scroll",
        meta: false,
        shift: false,
        type: "mouse",
        x: 10,
        y: 5,
      },
    ])
    expect(new Decoder().feed("\x1b[<65;10;5M")).toMatchObject([{ deltaY: 1, kind: "scroll" }])
  })

  test("decodes SGR left button down, drag, and up events", () => {
    const out = new Decoder().feed("\x1b[<0;10;5M\x1b[<32;12;7M\x1b[<0;12;7m")
    expect(out).toEqual([
      {
        alt: false,
        button: "left",
        ctrl: false,
        kind: "down",
        meta: false,
        shift: false,
        type: "mouse",
        x: 10,
        y: 5,
      },
      {
        alt: false,
        button: "left",
        ctrl: false,
        kind: "drag",
        meta: false,
        shift: false,
        type: "mouse",
        x: 12,
        y: 7,
      },
      {
        alt: false,
        button: "left",
        ctrl: false,
        kind: "up",
        meta: false,
        shift: false,
        type: "mouse",
        x: 12,
        y: 7,
      },
    ])
  })

  test("preserves mouse modifier bits", () => {
    expect(new Decoder().feed("\x1b[<28;3;4M")).toEqual([
      {
        alt: true,
        button: "left",
        ctrl: true,
        kind: "down",
        meta: false,
        shift: true,
        type: "mouse",
        x: 3,
        y: 4,
      },
    ])
  })
})

describe("Decoder — terminal responses", () => {
  test("decodes DA CSI responses", () => {
    expect(new Decoder().feed("\x1b[?1;2c\x1b[>1;4000;0c")).toEqual([
      { final: "c", kind: "csi", params: "?1;2", sequence: "\x1b[?1;2c", type: "term-response" },
      {
        final: "c",
        kind: "csi",
        params: ">1;4000;0",
        sequence: "\x1b[>1;4000;0c",
        type: "term-response",
      },
    ])
  })

  test("decodes OSC responses terminated by BEL or ST", () => {
    expect(
      new Decoder().feed("\x1b]4;1;rgb:ffff/0000/0000\x07\x1b]10;rgb:1111/2222/3333\x1b\\")
    ).toEqual([
      {
        kind: "osc",
        payload: "4;1;rgb:ffff/0000/0000",
        sequence: "\x1b]4;1;rgb:ffff/0000/0000\x07",
        type: "term-response",
      },
      {
        kind: "osc",
        payload: "10;rgb:1111/2222/3333",
        sequence: "\x1b]10;rgb:1111/2222/3333\x1b\\",
        type: "term-response",
      },
    ])
  })

  test("decodes DCS and APC responses", () => {
    expect(new Decoder().feed("\x1bP>|Ghostty 1.2\x1b\\\x1b_Gi=1;OK\x1b\\")).toEqual([
      {
        kind: "dcs",
        payload: ">|Ghostty 1.2",
        sequence: "\x1bP>|Ghostty 1.2\x1b\\",
        type: "term-response",
      },
      {
        kind: "apc",
        payload: "Gi=1;OK",
        sequence: "\x1b_Gi=1;OK\x1b\\",
        type: "term-response",
      },
    ])
  })

  test("holds split APC responses until the terminator arrives", () => {
    const d = new Decoder()
    expect(d.feed("\x1b_Gi=1")).toEqual([])
    expect(d.feed(";OK\x1b\\")).toEqual([
      {
        kind: "apc",
        payload: "Gi=1;OK",
        sequence: "\x1b_Gi=1;OK\x1b\\",
        type: "term-response",
      },
    ])
  })
})

describe("Decoder — paste + focus", () => {
  test("bracketed paste emits a single PasteEvent", () => {
    const d = new Decoder()
    const out = d.feed("\x1b[200~hello world\x1b[201~")
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({ text: "hello world", type: "paste" })
  })

  test("keystrokes during paste are included literally (including newlines)", () => {
    const d = new Decoder()
    const out = d.feed("\x1b[200~line1\nline2\x1b[201~")
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({ text: "line1\nline2", type: "paste" })
  })

  test("recognizes the paste terminator at every chunk boundary", () => {
    const end = "\x1b[201~"
    for (let split = 1; split < end.length; split++) {
      const d = new Decoder()
      expect(d.feed(`\x1b[200~hello${end.slice(0, split)}`)).toEqual([])
      expect(d.flush()).toEqual([])
      const events = d.feed(`${end.slice(split)}x`)
      expect(events).toMatchObject([
        { text: "hello", type: "paste" },
        { event: { text: "x" }, type: "key" },
      ])
    }
  })

  test("preserves a partial match that turns out to be paste text", () => {
    const d = new Decoder()
    expect(d.feed("\x1b[200~hello\x1b[20")).toEqual([])
    expect(d.feed("0~world\x1b[201~")).toEqual([{ text: "hello\x1b[200~world", type: "paste" }])
  })

  test("flushes unfinished paste as text and resumes decoding keys", () => {
    const d = new Decoder()
    expect(d.feed("\x1b[200~hello\nworld\x1b[20")).toEqual([])
    expect(d.flushPaste()).toEqual([{ text: "hello\nworld", type: "paste" }])
    expect(d.flushPaste()).toEqual([])
    expect(keys(d, "\x1b[201~a")).toEqual([{ mods: "", name: "a" }])
  })

  test("focus in / focus out", () => {
    const d = new Decoder()
    expect(d.feed("\x1b[I")).toEqual([{ gained: true, type: "focus" }])
    expect(d.feed("\x1b[O")).toEqual([{ gained: false, type: "focus" }])
  })
})

test("legacy Ctrl punctuation is decoded as keys, not inserted control text", () => {
  expect(keys(new Decoder(), "\x1c\x1d\x1e\x1f")).toEqual([
    { mods: "c", name: "\\" },
    { mods: "c", name: "]" },
    { mods: "c", name: "^" },
    { mods: "c", name: "_" },
  ])
  expect(keys(new Decoder(), "\x1b\x1f")).toEqual([{ mods: "ca", name: "_" }])
})

describe("Decoder — extended modifiers", () => {
  test.each([
    [3, "a"],
    [9, "m"],
    [33, "m"],
    [41, "m"],
    [6, "cs"],
  ])("CSI-u modifier %i decodes as %s", (modifiers, mods) => {
    expect(keys(new Decoder(), `\x1b[104;${modifiers}u`)).toEqual([{ name: "h", mods }])
    const [event] = new Decoder().feed(`\x1b[104;${modifiers}u`)
    expect(event).toMatchObject({ type: "key" })
    if (event.type === "key") expect(event.event.text).toBeUndefined()
  })

  test("folds Super and terminal Meta into meta on named keys and CSI functional forms", () => {
    expect(keys(new Decoder(), "\x1b[13;9u\x1b[13;33u\x1b[1;9A\x1b[3;33~")).toEqual([
      { name: "enter", mods: "m" },
      { name: "enter", mods: "m" },
      { name: "up", mods: "m" },
      { name: "delete", mods: "m" },
    ])
  })
})
