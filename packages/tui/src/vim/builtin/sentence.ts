import type { VimContext, VimMotionResult, VimRange } from "../types.ts"

import { paragraphMacro } from "./paragraph.ts"

const white = (char: string) => char === " " || char === "\t"
const terminator = (char: string) => ".!?".includes(char) && char !== ""
const closer = (char: string) => ")]\"'".includes(char) && char !== ""

/** Sentence navigation distinguishes an empty row from the virtual end of a nonempty row. */
class Sentences {
  readonly buffer: VimContext["buf"]
  readonly text: string
  readonly lines: string[]
  constructor(ctx: VimContext) {
    this.buffer = ctx.buf
    this.text = ctx.buf.text
    this.lines = this.text.split("\n")
  }
  char(at: number): string {
    return this.text[at] === "\n" ? "" : (this.text[at] ?? "")
  }
  empty(at: number): boolean {
    return this.char(at) === "" && (at === 0 || this.text[at - 1] === "\n")
  }
  boundary(at: number): boolean {
    if (at > 0 && this.text[at - 1] !== "\n") return false
    const char = this.char(at)
    if (char !== "." && char !== "\f") return false
    return paragraphMacro(this.lines[this.buffer.positionAt(at).line]!)
  }
  move(at: number, direction: 1 | -1, raw = false): { at: number; ok: boolean } {
    if ((direction === 1 && at === this.buffer.length) || (direction === -1 && at === 0))
      return { at, ok: false }
    at = direction === 1 ? this.buffer.after(at) : this.buffer.before(at)
    if (!raw && this.char(at) === "" && !this.empty(at)) return this.move(at, direction, true)
    return { at, ok: true }
  }
  firstBlank(at: number): number {
    for (;;) {
      const previous = this.move(at, -1)
      at = previous.at
      if (!previous.ok) return at
      if (!white(this.char(at))) return this.move(at, 1).at
    }
  }
  search(at: number, direction: 1 | -1, count: number): number | undefined {
    let skip = true
    for (let remaining = count; remaining > 0; remaining--) {
      const original = at
      let found = false
      if (this.char(at) === "") {
        let next: { at: number; ok: boolean }
        do {
          next = this.move(at, direction)
          at = next.at
        } while (next.ok && this.char(at) === "")
        found = direction === 1
      } else if (direction === 1 && this.boundary(at)) {
        const line = this.buffer.positionAt(at).line
        if (line + 1 >= this.lines.length) return
        at = this.buffer.offsetAt({ column: 0, line: line + 1 })
        found = true
      } else if (direction === -1) at = this.move(at, -1).at
      if (!found) {
        let dot = false
        while (white(this.char(at)) || terminator(this.char(at)) || closer(this.char(at))) {
          const previous = this.move(at, -1)
          if (!previous.ok || (direction === 1 && this.empty(previous.at)) || dot) break
          const char = this.char(at)
          if (terminator(char)) dot = true
          if (
            closer(char) &&
            !terminator(this.char(previous.at)) &&
            !closer(this.char(previous.at))
          )
            break
          at = previous.at
        }
        const initialLine = this.buffer.positionAt(at).line
        for (;;) {
          const char = this.char(at)
          if (char === "" || this.boundary(at)) {
            const line = this.buffer.positionAt(at).line
            if (direction === -1 && line !== initialLine)
              at = this.buffer.offsetAt({
                column: 0,
                line: Math.min(this.lines.length - 1, line + 1),
              })
            break
          }
          if (terminator(char)) {
            let next = this.move(at, 1, true)
            while (next.ok && closer(this.char(next.at))) next = this.move(next.at, 1, true)
            if (!next.ok || white(this.char(next.at)) || this.char(next.at) === "") {
              at = next.at
              if (this.char(at) === "") at = this.move(at, 1, true).at
              break
            }
          }
          const next = this.move(at, direction)
          at = next.at
          if (!next.ok) {
            if (remaining > 1) return
            skip = false
            break
          }
        }
      }
      while (white(this.char(at))) {
        if (!skip) break
        const next = this.move(at, 1)
        at = next.at
        if (!next.ok) break
      }
      if (at === original) {
        const next = this.move(at, direction)
        at = next.at
        if (!next.ok) {
          if (remaining > 1) return
          break
        }
        remaining++
      }
    }
    return at
  }
  halfSteps(at: number, count: number, body: boolean): number {
    const seen = new Map<string, number>()
    for (let n = 0; n < count; n++) {
      const key = `${at}:${body}`
      const previous = seen.get(key)
      // EOF can alternate between the same two endpoints; retain the final step's semantics.
      if (previous !== undefined) n += Math.floor((count - n - 1) / (n - previous)) * (n - previous)
      else seen.set(key, n)
      at = this.search(at, 1, 1) ?? at
      if (body) at = this.firstBlank(at)
      if (n + 1 === count || body) at = this.move(at, -1).at
      body = !body
    }
    return at
  }
}

export function sentenceMotion(ctx: VimContext, direction: 1 | -1): VimMotionResult | undefined {
  const at = new Sentences(ctx).search(ctx.offset, direction, ctx.count)
  return at === undefined ? undefined : { position: ctx.buf.positionAt(at) }
}

export function sentenceObject(ctx: VimContext, around: boolean): VimRange {
  const sentences = new Sentences(ctx)
  const buffer = ctx.buf
  const original = ctx.offset
  let at = sentences.search(original, 1, 1) ?? original
  const selection = buffer.selection
  const anchor = ctx.anchor ? buffer.offsetAt(ctx.anchor) : selection?.anchor
  const extended = ctx.mode === "visual" && !!selection && anchor !== original
  let start = original
  if (extended) {
    const backward = anchor! > original
    let pos = backward ? sentences.move(original, -1).at : sentences.move(original, 1).at
    let body = true
    if (backward) {
      while (pos < at) {
        if (!white(sentences.char(pos))) {
          body = false
          break
        }
        const next = sentences.move(pos, 1)
        if (!next.ok) break
        pos = next.at
      }
      if (!body) {
        at = sentences.search(at, -1, 1) ?? at
        if (at === original) body = true
        else at = sentences.search(at, 1, 1) ?? at
      }
      for (let n = 0; n < ctx.count * (around ? 2 : 1); n++) {
        if (body) at = sentences.firstBlank(at)
        if (!body || (!around && !white(sentences.char(at)))) at = sentences.search(at, -1, 1) ?? at
        body = !body
        if (at === 0) break
      }
      ctx.column = buffer.positionAt(at).column
      return {
        end: buffer.positionAt(buffer.after(anchor!)),
        linewise: ctx.linewise,
        start: buffer.positionAt(at),
      }
    }
    if (pos !== at) {
      body = false
      while (pos < at) {
        if (!white(sentences.char(pos))) {
          body = true
          break
        }
        const next = sentences.move(pos, 1)
        if (!next.ok) break
        pos = next.at
      }
      at = body ? (sentences.search(at, -1, 1) ?? at) : original
    }
    at = sentences.halfSteps(at, ctx.count * (around ? 2 : 1), body)
    ctx.column = buffer.positionAt(at).column
    return {
      end: buffer.positionAt(buffer.after(at)),
      linewise: ctx.linewise,
      start: buffer.positionAt(anchor!),
    }
  }
  let pos = original
  while (white(sentences.char(pos))) {
    const next = sentences.move(pos, 1)
    pos = next.at
    if (!next.ok) break
  }
  const leading = pos === at
  if (leading) start = sentences.firstBlank(start)
  else {
    at = sentences.search(at, -1, 1) ?? at
    start = at
  }
  const count = around ? ctx.count * 2 : ctx.count - Number(leading)
  at = count > 0 ? sentences.halfSteps(at, count, true) : sentences.move(at, -1).at
  if (around) {
    if (leading) {
      at = sentences.firstBlank(at)
      if (white(sentences.char(at))) at = sentences.move(at, -1).at
    } else if (!white(sentences.char(at))) start = sentences.firstBlank(start)
  }
  const end = ctx.mode === "visual" ? buffer.after(at) : sentences.move(at, 1).at
  const linewise =
    ctx.mode !== "visual" &&
    end > start &&
    buffer.positionAt(start).column === 0 &&
    buffer.positionAt(end).column === 0
  if (linewise) ctx.column = 0
  return { end: buffer.positionAt(Math.max(start, end)), linewise, start: buffer.positionAt(start) }
}
