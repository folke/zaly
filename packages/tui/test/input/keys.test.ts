import type { KeyEvent } from "../../src/input/keys.ts"

import { describe, expect, test } from "vitest"
import { canonical, isKeyPattern, keyMatches } from "../../src/input/keys.ts"

// Minimal builder — explicit modifiers so test intent is obvious.
function k(name: string, mods: Partial<KeyEvent> = {}): KeyEvent {
  return {
    alt: false,
    ctrl: false,
    meta: false,
    name,
    shift: false,
    ...mods,
  }
}

describe("keyMatches", () => {
  test("plain char matches its name", () => {
    expect(keyMatches(k("a"), "a")).toBe(true)
    expect(keyMatches(k("a"), "b")).toBe(false)
  })

  test("ctrl combos via `ctrl-` prefix", () => {
    expect(keyMatches(k("c", { ctrl: true }), "ctrl-c")).toBe(true)
    expect(keyMatches(k("c"), "ctrl-c")).toBe(false)
    expect(keyMatches(k("c", { ctrl: true }), "c")).toBe(false)
  })

  test("alt via `alt-` prefix", () => {
    expect(keyMatches(k("x", { alt: true }), "alt-x")).toBe(true)
  })

  test("shift via `shift-` prefix", () => {
    expect(keyMatches(k("tab", { shift: true }), "shift-tab")).toBe(true)
  })

  test("meta via `meta-` prefix", () => {
    expect(keyMatches(k("k", { meta: true }), "meta-k")).toBe(true)
  })

  test("multiple modifiers — order-independent", () => {
    const ev = k("x", { ctrl: true, shift: true })
    expect(keyMatches(ev, "ctrl-shift-x")).toBe(true)
    expect(keyMatches(ev, "shift-ctrl-x")).toBe(true)
  })

  test("unspecified modifiers must be absent", () => {
    // An event with ctrl set must not match a bare pattern.
    expect(keyMatches(k("a", { ctrl: true }), "a")).toBe(false)
    // And a plain event must not match a modifier-prefixed pattern.
    expect(keyMatches(k("a"), "ctrl-a")).toBe(false)
  })

  test("special key names", () => {
    expect(keyMatches(k("enter"), "enter")).toBe(true)
    expect(keyMatches(k("up"), "up")).toBe(true)
    expect(keyMatches(k("backspace"), "backspace")).toBe(true)
  })

  test("normalizes uppercase letters to shifted lowercase", () => {
    expect(keyMatches(k("a"), "A")).toBe(false)
    expect(keyMatches(k("A", { shift: true }), "A")).toBe(true)
    expect(keyMatches(k("A", { shift: true }), "shift-a")).toBe(true)
    expect(keyMatches(k("A", { shift: true }), "shift-A")).toBe(true)
  })

  test("accepts any of multiple patterns when passed as array", () => {
    expect(keyMatches(k("q"), ["q", "ctrl-c"])).toBe(true)
    expect(keyMatches(k("c", { ctrl: true }), ["q", "ctrl-c"])).toBe(true)
    expect(keyMatches(k("x"), ["q", "ctrl-c"])).toBe(false)
  })

  test("rejects unrecognised modifier-looking prefixes", () => {
    expect(() => keyMatches(k("foo-bar"), "foo-bar")).toThrow(/unknown modifier/)
  })
})

describe("canonical", () => {
  test("normalizes shifted letters", () => {
    expect(canonical("A")).toBe("shift-a")
    expect(canonical("ctrl- ")).toBe("ctrl-space")
    expect(canonical("shift-A")).toBe("shift-a")
    expect(canonical("shift-a")).toBe("shift-a")
    expect(canonical(k("A", { shift: true }))).toBe("shift-a")
  })
})

describe("key pattern validation", () => {
  test("accepts punctuation emitted by the decoder", () => {
    expect(isKeyPattern("|")).toBe(true)
    expect(isKeyPattern("=")).toBe(true)
    expect(isKeyPattern("#")).toBe(true)
    expect(isKeyPattern("@")).toBe(true)
    expect(isKeyPattern("-")).toBe(true)
    expect(isKeyPattern("ctrl--")).toBe(true)
  })

  test("accepts explicit Shift on digits and punctuation from extended keyboards", () => {
    expect(canonical("shift-2")).toBe("shift-2")
    expect(canonical("shift-=")).toBe("shift-=")
    const event = k(";", { meta: true, shift: true })
    expect(canonical(canonical(event))).toBe("meta-shift-;")
    expect(keyMatches(event, "meta-shift-;")).toBe(true)
    expect(keyMatches(event, "meta-:")).toBe(false)
  })

  test("accepts shifted letters and special keys", () => {
    expect(canonical("A")).toBe("shift-a")
    expect(canonical("shift-a")).toBe("shift-a")
    expect(canonical("shift-tab")).toBe("shift-tab")
  })

  test("rejects duplicate modifiers", () => {
    expect(() => canonical("ctrl-ctrl-a")).toThrow(/duplicate modifier/)
  })
})

describe("shared key notation", () => {
  test.each([
    ["c-h", "ctrl-h"],
    ["Ctrl-h", "ctrl-h"],
    ["CONTROL-h", "ctrl-h"],
    ["C-H", "ctrl-shift-h"],
    ["Ctrl-Shift-H", "ctrl-shift-h"],
    ["S-C-h", "ctrl-shift-h"],
    ["M-h", "meta-h"],
    ["A-h", "alt-h"],
    ["D-h", "meta-h"],
    ["D-H", "meta-shift-h"],
    ["CMD-h", "meta-h"],
    ["Command-h", "meta-h"],
    ["SUPER-ALT-CTRL-SHIFT-H", "alt-ctrl-meta-shift-h"],
    ["Escape", "esc"],
    ["C-Escape", "ctrl-esc"],
    ["c-CR", "ctrl-enter"],
    ["RETURN", "enter"],
    ["BackSpace", "backspace"],
    ["BS", "backspace"],
    ["Del", "delete"],
    ["Ins", "insert"],
    ["PageUp", "pageup"],
    ["F12", "f12"],
    ["Space", "space"],
    ["lt", "<"],
    ["Bslash", "\\"],
    ["Bar", "|"],
    ["NL", "ctrl-j"],
    ["NewLine", "ctrl-j"],
    ["A-Bar", "alt-|"],
    ["C--", "ctrl--"],
  ])("%s canonicalizes to %s", (pattern, expected) => {
    expect(canonical(pattern)).toBe(expected)
    expect(canonical(canonical(pattern))).toBe(expected)
  })

  test("uppercase implies Shift with every modifier, without collapsing punctuation", () => {
    for (const modifier of ["ctrl", "alt", "meta"]) {
      expect(canonical(`${modifier}-H`)).toBe(`${modifier}-shift-h`)
      expect(keyMatches(k("h", { [modifier]: true, shift: true }), `${modifier}-H`)).toBe(true)
      expect(keyMatches(k("h", { [modifier]: true }), `${modifier}-H`)).toBe(false)
    }
    expect(canonical("!")).toBe("!")
    expect(canonical("S-1")).toBe("shift-1")
  })

  test("aliases still reject duplicate modifiers", () => {
    expect(() => canonical("C-CTRL-h")).toThrow(/duplicate modifier/)
    expect(() => canonical("M-Meta-h")).toThrow(/duplicate modifier/)
    expect(() => canonical("D-Cmd-h")).toThrow(/duplicate modifier/)
    expect(() => canonical("M-Super-h")).toThrow(/duplicate modifier/)
    expect(isKeyPattern("constructor-h")).toBe(false)
    expect(isKeyPattern("toString")).toBe(false)
  })

  test("Super/Command aliases match Meta while Alt stays distinct", () => {
    for (const modifier of ["alt", "meta"]) {
      const event = k("h", { [modifier]: true })
      for (const binding of ["meta", "super", "cmd", "command", "d", "m"])
        expect(keyMatches(event, `${binding}-h`)).toBe(modifier === "meta")
      expect(keyMatches(event, "A-h")).toBe(modifier === "alt")
    }
    const event = k("H", { alt: true, ctrl: true, meta: true })
    expect(keyMatches(event, "D-A-C-S-h")).toBe(true)
    expect(keyMatches(event, "A-C-S-h")).toBe(false)
  })
})
