import type { TextBuffer } from "../edit/buffer.ts"
import type { OffsetRange } from "./core/state.ts"
import type { VimContext } from "./types.ts"

import { graphemes } from "../edit/graphemes.ts"

/** Vim's caret on a tab occupies its last display cell, unless a motion retains another column. */
export function cursorColumn(
  ctx: Pick<VimContext, "buf" | "view" | "offset" | "column" | "mode">
): number {
  if (ctx.column !== undefined) return ctx.column
  const column = ctx.view.logicalMotion(ctx.offset, 0).column
  return ctx.mode !== "insert" && ctx.buf.text[ctx.offset] === "\t"
    ? column + ctx.view.tabWidth - (column % ctx.view.tabWidth) - 1
    : column
}

export function before(value: string, offset: number): number {
  return graphemes.segment(value).containing(offset - 1)?.index ?? 0
}

export function after(value: string, offset: number): number {
  const part = graphemes.segment(value).containing(offset)
  return part ? part.index + part.segment.length : value.length
}

export function lineRange(value: string, cursor: number, count = 1): OffsetRange {
  const start = value.slice(0, cursor).lastIndexOf("\n") + 1
  let end = start
  for (let i = 0; i < count; i++) {
    const next = value.indexOf("\n", end)
    end = next === -1 ? value.length : next + 1
    if (end === value.length) break
  }
  return { end, linewise: true, start }
}

export function normalPosition(source: string | TextBuffer, cursor: number): number {
  const value = typeof source === "string" ? source : source.text
  const pos = Math.max(0, Math.min(value.length, cursor))
  const start = value.slice(0, pos).lastIndexOf("\n") + 1
  if (pos <= start || (pos !== value.length && value[pos] !== "\n")) return pos
  return typeof source === "string" ? before(value, pos) : source.before(pos)
}

export function lineColumn(buffer: TextBuffer, offset: number, column: number): number {
  const { start, end } = lineRange(buffer.text, offset)
  const last = end - Number(end > start && buffer.text[end - 1] === "\n")
  return buffer.snap(Math.min(start + column, last))
}

export function kind(value: string, offset: number, big = false): number {
  const part = graphemes.segment(value).containing(offset)?.segment ?? ""
  if (!part || /^\s+$/.test(part)) return 0
  return big || /^[\p{L}\p{N}\p{M}_]+$/u.test(part) ? 1 : 2
}

export function emptyLine(value: string, offset: number): boolean {
  return value[offset] === "\n" && (offset === 0 || value[offset - 1] === "\n")
}
