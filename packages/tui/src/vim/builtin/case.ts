import type { VimContext, VimOperator, VimResult } from "../types.ts"

import { lineRange } from "../positions.ts"

const simpleUpper: Partial<Record<string, string>> = { ß: "ẞ", ᾳ: "ᾼ", ῃ: "ῌ", ῳ: "ῼ" }
function single(value: string): boolean {
  return value.length === (value.codePointAt(0)! > 0xff_ff ? 2 : 1)
}

function convert(character: string, kind: "upper" | "lower" | "toggle"): string {
  let upper = character.toUpperCase()
  if (!single(upper)) {
    const code = character.codePointAt(0)!
    const greek =
      (code >= 0x1f_80 && code <= 0x1f_87) ||
      (code >= 0x1f_90 && code <= 0x1f_97) ||
      (code >= 0x1f_a0 && code <= 0x1f_a7)
    upper = greek ? String.fromCodePoint(code + 8) : (simpleUpper[character] ?? character)
  }
  const value =
    kind === "upper" || (kind === "toggle" && upper !== character) ? upper : character.toLowerCase()
  // Vim uses simple one-codepoint case mappings, not full-string expansions.
  if (single(value)) return value
  return character === "İ" && kind !== "upper" ? "i" : character
}

function caseOperator(kind: "upper" | "lower" | "toggle", advance = false): VimOperator {
  return (range, ctx) => {
    const buffer = ctx.buf
    const start = buffer.offsetAt(range.start)
    const end = buffer.offsetAt(range.end)
    const edits: { start: number; end: number; text: string }[] = []
    let delta = 0
    for (let at = start; at < end;) {
      const next = buffer.after(at)
      if (!buffer.objectAt(at)) {
        const segment = buffer.text.slice(at, next)
        const character = String.fromCodePoint(segment.codePointAt(0)!)
        const text = convert(character, kind) + segment.slice(character.length)
        if (text !== segment) edits.push({ end: next, start: at, text })
        delta += text.length - segment.length
      }
      at = next
    }
    for (const edit of edits.toReversed()) buffer.setRange(edit.start, edit.end, edit.text)
    const last =
      range.end.line -
      Number(range.end.column === 0 && range.end.line > range.start.line && !range.finalEmpty)
    let cursor = start
    if (advance) cursor = end + delta
    else if (range.linewise && ctx.mode !== "visual" && last > range.start.line) cursor = ctx.offset
    return {
      position: buffer.positionAt(cursor),
      record: end > start || !!range.linewise,
    }
  }
}

export const upperCase = caseOperator("upper")
export const lowerCase = caseOperator("lower")
export const toggleCase = caseOperator("toggle")
const toggleCharacters = caseOperator("toggle", true)

function characters(ctx: VimContext): VimResult {
  let end = ctx.offset
  for (let n = 0; n < ctx.count && end < ctx.buf.length && ctx.buf.text[end] !== "\n"; n++)
    end = ctx.buf.after(end)
  return { range: { end: ctx.buf.positionAt(end), start: ctx.cursor } }
}

/** Complete the short repeated forms guu, gUU, and g~~. */
export function caseLine(ctx: VimContext, operator: VimOperator): VimResult {
  if (ctx.operator !== operator) return
  const range = lineRange(ctx.buf.text, ctx.offset, ctx.count)
  return {
    range: { ...range, end: ctx.buf.positionAt(range.end), start: ctx.buf.positionAt(range.start) },
  }
}

export function tilde(ctx: VimContext): VimResult {
  if (ctx.mode === "visual") ctx.api.operator(ctx.view, toggleCase)
  else if (ctx.mode === "operator") return caseLine(ctx, toggleCase)
  else ctx.api.operator(ctx.view, toggleCharacters, characters)
}
