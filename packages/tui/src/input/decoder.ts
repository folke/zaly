import type { KeyEvent } from "./keys.ts"

/**
 * Decoder — bytes (as a string, after the caller UTF-8 decodes them) in,
 * structured `InputEvent`s out. Holds partial state across `feed()` calls
 * so split-chunk CSI / SS3 / paste sequences work transparently.
 *
 * ESC handling: a lone ESC byte is held as pending (because `ESC + <byte>`
 * might be Alt+<key> or the start of a CSI sequence). Call `flush()` from
 * an idle-timer tick to emit a bare `esc` event when no follow-up arrives.
 */

export type MouseButton = "left" | "middle" | "right"

export type MouseEvent = {
  type: "mouse"
  x: number
  y: number
  alt: boolean
  ctrl: boolean
  meta: boolean
  shift: boolean
} & (
  | { kind: "scroll"; deltaY: number }
  | { kind: "down" | "drag" | "up"; button: MouseButton; click?: 1 | 2 | 3 }
)

export type TerminalResponseEvent =
  | { type: "term-response"; kind: "csi"; sequence: string; params: string; final: string }
  | { type: "term-response"; kind: "osc" | "dcs" | "apc"; sequence: string; payload: string }

export type InputEvent =
  | { type: "key"; event: KeyEvent }
  | { type: "paste"; text: string }
  | { type: "focus"; gained: boolean }
  | TerminalResponseEvent
  | MouseEvent

export class Decoder {
  #pending = ""
  // Non-undefined while we're accumulating the body of a bracketed-paste
  // block. Any bytes that arrive — including newlines and control chars —
  // go into this buffer verbatim until we see `\x1b[201~`.
  #paste: string | undefined

  get pasting(): boolean {
    return this.#paste !== undefined
  }

  feed(chunk: string): InputEvent[] {
    const out: InputEvent[] = []
    let buf = this.#pending + chunk
    this.#pending = ""

    while (buf.length > 0) {
      if (this.#paste !== undefined) {
        const end = buf.indexOf(PASTE_END)
        if (end === -1) {
          // Hold only a possible prefix of the terminator for the next chunk.
          const start = buf.lastIndexOf("\x1b")
          if (start !== -1 && PASTE_END.startsWith(buf.slice(start))) {
            this.#pending = buf.slice(start)
            this.#paste += buf.slice(0, start)
          } else this.#paste += buf
          return out
        }
        this.#paste += buf.slice(0, end)
        out.push({ text: this.#paste, type: "paste" })
        this.#paste = undefined
        buf = buf.slice(end + PASTE_END.length)
        continue
      }

      const c = buf[0]
      if (c === "\x1b") {
        const consumed = parseEsc(buf, out, () => {
          this.#paste = ""
        })
        if (consumed === 0) {
          // Incomplete — hold and await more bytes.
          this.#pending = buf
          return out
        }
        buf = buf.slice(consumed)
        continue
      }

      const step = decodeChar(buf, out, { alt: false })
      buf = buf.slice(step)
    }

    return out
  }

  /** Finish an unterminated paste after stdin goes idle, without replaying it as keys. */
  flushPaste(): InputEvent[] {
    const text = this.#paste
    if (text === undefined) return []
    // A partial terminator is framing, not text to insert into the input.
    this.reset()
    return text ? [{ text, type: "paste" }] : []
  }

  reset(): void {
    this.#pending = ""
    this.#paste = undefined
  }

  /**
   * Flush a standalone ESC key:
   * if `feed` ended on a lone `\x1b` we hold it in case `a` follows
   * (alt+a); call `flush` after a short idle timeout to commit it as an
   * `esc` key press.
   */
  flush(): InputEvent[] {
    if (!this.pasting && this.#pending === "\x1b") {
      this.#pending = ""
      return [key({ name: "esc" })]
    }
    return []
  }
}

const PASTE_END = "\x1b[201~"

// -----------------------------------------------------------------------------
// ESC-prefixed parsing.
// -----------------------------------------------------------------------------

function parseEsc(buf: string, out: InputEvent[], onPasteStart: () => void): number {
  if (buf.length === 1) return 0 // just ESC, need more

  const second = buf[1]
  if (second === "[") return parseCsi(buf, out, onPasteStart)
  if (second === "O") return parseSs3(buf, out)
  if (second === "]") return parseStringControl(buf, out, "osc")
  if (second === "P") return parseStringControl(buf, out, "dcs")
  if (second === "_") return parseStringControl(buf, out, "apc")

  // Anything else after ESC is alt + <that key>.
  return 1 + decodeChar(buf.slice(1), out, { alt: true })
}

function parseCsi(buf: string, out: InputEvent[], onPasteStart: () => void): number {
  // buf[0..1] = "\x1b[". Final byte is 0x40..0x7e. Params are the bytes in
  // between — digits plus `;` (and sometimes `?` / `>`). We're permissive:
  // scan for the final byte, slice params, dispatch.
  let i = 2
  while (i < buf.length) {
    const code = buf.charCodeAt(i)
    if (code >= 0x40 && code <= 0x7e) {
      const params = buf.slice(2, i)
      const final = buf[i]
      const consumed = i + 1
      if (params === "200" && final === "~") {
        onPasteStart()
        return consumed
      }
      if (params === "" && final === "I") {
        out.push({ gained: true, type: "focus" })
        return consumed
      }
      if (params === "" && final === "O") {
        out.push({ gained: false, type: "focus" })
        return consumed
      }
      if (isTerminalCsiResponse(params, final)) {
        out.push({
          final,
          kind: "csi",
          params,
          sequence: buf.slice(0, consumed),
          type: "term-response",
        })
        return consumed
      }
      handleCsi(params, final, out)
      return consumed
    }
    i++
  }
  return 0 // incomplete
}

function parseStringControl(buf: string, out: InputEvent[], kind: "osc" | "dcs" | "apc"): number {
  const payloadStart = 2
  const st = buf.indexOf("\x1b\\", payloadStart)
  const bel = kind === "osc" ? buf.indexOf("\x07", payloadStart) : -1
  const useBel = bel !== -1 && (st === -1 || bel < st)
  const end = useBel ? bel : st
  if (end === -1) return 0
  const consumed = end + (useBel ? 1 : 2)
  out.push({
    kind,
    payload: buf.slice(payloadStart, end),
    sequence: buf.slice(0, consumed),
    type: "term-response",
  })
  return consumed
}

function parseSs3(buf: string, out: InputEvent[]): number {
  if (buf.length < 3) return 0
  const final = buf[2]
  const name = SS3_NAMES[final]
  if (name !== undefined) out.push(key({ name }))
  return 3
}

const ARROW_NAMES: Partial<Record<string, string>> = {
  A: "up",
  B: "down",
  C: "right",
  D: "left",
  F: "end",
  H: "home",
}

const TILDE_NAMES: Partial<Record<string, string>> = {
  "1": "home",
  "11": "f1",
  "12": "f2",
  "13": "f3",
  "14": "f4",
  "15": "f5",
  "17": "f6",
  "18": "f7",
  "19": "f8",
  "2": "insert",
  "20": "f9",
  "21": "f10",
  "23": "f11",
  "24": "f12",
  "3": "delete",
  "4": "end",
  "5": "pageup",
  "6": "pagedown",
  "7": "home",
  "8": "end",
}

const CSI_FUNCTION_NAMES: Partial<Record<string, string>> = { P: "f1", Q: "f2", S: "f4" }
const SS3_NAMES: Partial<Record<string, string>> = { P: "f1", Q: "f2", R: "f3", S: "f4" }

function isTerminalCsiResponse(params: string, final: string): boolean {
  return (
    (final === "c" && (params.startsWith("?") || params.startsWith(">"))) ||
    (final === "n" && /^\?997(?:;[012])?$/.test(params)) ||
    (final === "u" && /^\?\d+$/.test(params))
  )
}

function handleCsi(params: string, final: string, out: InputEvent[]): void {
  if ((final === "M" || final === "m") && params.startsWith("<")) {
    handleMouse(params, final, out)
    return
  }

  if (final === "u") {
    handleKittyKey(params, out)
    return
  }

  if (final === "Z" && params === "") {
    out.push(key({ name: "tab", shift: true }))
    return
  }

  const parts = params.length === 0 ? [] : params.split(";")
  const mod = parts.length === 2 ? Number.parseInt(parts[1], 10) : 1
  if (hasHyper(mod)) return

  const named = ARROW_NAMES[final] ?? (parts[0] === "1" ? CSI_FUNCTION_NAMES[final] : undefined)
  if (named !== undefined) {
    // Form is either `A` (no params) or `1;<mod>A` (modified).
    out.push(key({ name: named, ...modBits(mod) }))
    return
  }

  if (final === "~") {
    // Decode xterm-format modifyOtherKeys reports.
    const modified = /^27;(\d+);(\d+)$/.exec(params)
    if (modified) {
      pushModifiedKey(out, Number(modified[2]), Number(modified[1]))
      return
    }
    const code = parts[0] ?? ""
    const name = TILDE_NAMES[code]
    if (name === undefined) return
    out.push(key({ name, ...modBits(mod) }))
    return
  }

  // Unrecognized CSI — drop. (Cursor-position responses, etc.)
}

function handleKittyKey(params: string, out: InputEvent[]): void {
  const match = /^(\d+)(?::(\d*)(?::\d+)?)?(?:;(\d+)(?::([123]))?)?$/.exec(params)
  if (!match) return
  const [, keyCode, shifted, modifier = "1", event] = match
  if (event === "3") return // Release reports aren't keystrokes.
  pushModifiedKey(out, Number(keyCode), Number(modifier), Number(shifted))
}

function pushModifiedKey(
  out: InputEvent[],
  code: number,
  modifiers: number,
  shifted?: number
): void {
  if (!Number.isSafeInteger(modifiers) || modifiers < 1 || hasHyper(modifiers)) return
  const mods = modBits(modifiers)
  const name = KITTY_NAMED_KEYS[code]
  if (name) {
    out.push(key({ ...mods, name }))
    return
  }
  // Disambiguation leaves most functional keys in their legacy CSI forms.
  // Don't insert unsupported private-use key codes as text.
  const ch = printableCodePoint(code)
  if (ch === undefined) return
  const shiftedText = mods.shift
    ? (printableCodePoint(shifted ?? Number.NaN) ?? (/^[a-z]$/.test(ch) ? ch.toUpperCase() : ch))
    : ch
  const text = mods.ctrl || mods.alt || mods.meta ? undefined : shiftedText
  out.push(key({ ...mods, name: ch === " " ? "space" : ch, text }))
}

// There is no Hyper binding. Don't turn its chords into text or other actions.
function hasHyper(modifiers: number): boolean {
  return ((modifiers - 1) & 16) !== 0
}

function printableCodePoint(code: number): string | undefined {
  if (
    Number.isInteger(code) &&
    code >= 32 &&
    !(code >= 127 && code < 160) &&
    !(code >= 55_296 && code <= 63_743) && // Surrogates and private-use key codes.
    code <= 1_114_111
  )
    return String.fromCodePoint(code)
}

const KITTY_NAMED_KEYS: Partial<Record<number, string>> = {
  127: "backspace",
  13: "enter",
  27: "esc",
  57_414: "enter",
  57_417: "left",
  57_418: "right",
  57_419: "up",
  57_420: "down",
  57_421: "pageup",
  57_422: "pagedown",
  57_423: "home",
  57_424: "end",
  57_425: "insert",
  57_426: "delete",
  9: "tab",
}

function handleMouse(params: string, final: string, out: InputEvent[]): void {
  const parts = params
    .slice(1)
    .split(";")
    .map((p) => Number.parseInt(p, 10))
  const [button, x, y] = parts
  if (!Number.isFinite(button) || !Number.isFinite(x) || !Number.isFinite(y)) return

  const code = button & 0b11
  const scroll = (button & 0b0100_0000) !== 0
  const mods = mouseModBits(button)
  if (scroll) {
    out.push({
      ...mods,
      deltaY: code === 0 ? -1 : 1,
      kind: "scroll",
      type: "mouse",
      x,
      y,
    })
    return
  }

  const mouseButton = buttonName(code)
  if (!mouseButton) return
  const kind = mouseKind(button, final)
  out.push({
    ...mods,
    button: mouseButton,
    kind,
    type: "mouse",
    x,
    y,
  })
}

function mouseKind(button: number, final: string): "down" | "drag" | "up" {
  if (final === "m") return "up"
  if ((button & 0b0010_0000) !== 0) return "drag"
  return "down"
}

function buttonName(code: number): MouseButton | undefined {
  if (code === 0) return "left"
  if (code === 1) return "middle"
  if (code === 2) return "right"
  return undefined
}

function mouseModBits(button: number): Pick<KeyEvent, "alt" | "ctrl" | "meta" | "shift"> {
  return {
    alt: (button & 0b1000) !== 0,
    ctrl: (button & 0b1_0000) !== 0,
    meta: false,
    shift: (button & 0b0100) !== 0,
  }
}

function modBits(m: number): Pick<KeyEvent, "alt" | "ctrl" | "meta" | "shift"> {
  // CSI modifiers use 1 + a bit field. Fold Kitty Super (8) and Meta (32)
  // into our practical Meta/Command modifier; xterm also calls bit 8 Meta.
  const v = Number.isFinite(m) ? m - 1 : 0
  return {
    alt: (v & 0b0010) !== 0,
    ctrl: (v & 0b0100) !== 0,
    meta: (v & (0b1000 | 0b10_0000)) !== 0,
    shift: (v & 0b0001) !== 0,
  }
}

// -----------------------------------------------------------------------------
// Character-level decoding (used both for plain bytes and for the byte after ESC).
// -----------------------------------------------------------------------------

function decodeChar(buf: string, out: InputEvent[], opts: { alt: boolean }): number {
  const alt = opts.alt
  const code = buf.charCodeAt(0)

  if (code === 0x09) {
    out.push(key({ alt, name: "tab" }))
    return 1
  }
  if (code === 0x0d) {
    out.push(key({ alt, name: "enter" }))
    return 1
  }
  if (code === 0x08 || code === 0x7f) {
    out.push(key({ alt, name: "backspace" }))
    return 1
  }
  if (code === 0x20) {
    out.push(key({ alt, name: "space", text: " " }))
    return 1
  }
  if (code >= 0x01 && code <= 0x1a) {
    // Tab and Enter share bytes with Ctrl+I and Ctrl+M. Keep LF distinct
    // from Enter so Ctrl+J works without an extended keyboard protocol.
    const letter = String.fromCharCode(code + 0x60)
    out.push(key({ alt, ctrl: true, name: letter }))
    return 1
  }

  if (code >= 0x1c && code <= 0x1f) {
    out.push(key({ alt, ctrl: true, name: String.fromCharCode(code + 0x40) }))
    return 1
  }

  // Printable: take a full code point (handles surrogate pairs). On stdin
  // in raw mode with utf8 encoding, Node gives us already-decoded strings
  // so surrogate pairs only appear for astral planes — still handle them.
  const cp = buf.codePointAt(0) ?? 0
  const ch = String.fromCodePoint(cp)
  const isUpper = ch.length === 1 && ch >= "A" && ch <= "Z"
  out.push(key({ alt, name: ch, shift: isUpper, text: ch }))
  return ch.length
}

function key(partial: Partial<KeyEvent> & { name: string }): InputEvent {
  return {
    event: {
      alt: partial.alt ?? false,
      ctrl: partial.ctrl ?? false,
      meta: partial.meta ?? false,
      name: partial.name,
      shift: partial.shift ?? false,
      ...(partial.text !== undefined ? { text: partial.text } : {}),
    },
    type: "key",
  }
}
