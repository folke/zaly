import type { TextBuffer } from "../../input/buffer.ts"

export type VisualPoint = { line: number; byte: number }
export type VisualSelection = { anchor: VisualPoint; head: VisualPoint; linewise: boolean }

/** Neovim stores Visual columns as byte positions, independent of later same-line edits. */
export function visualPoint(buffer: TextBuffer, offset: number): VisualPoint {
  const point = buffer.positionAt(offset)
  const start = buffer.offsetAt({ column: 0, line: point.line })
  return { byte: Buffer.byteLength(buffer.text.slice(start, offset)), line: point.line }
}

export function visualOffset(buffer: TextBuffer, point: VisualPoint): number {
  const line = Math.min(point.line, buffer.lines.length - 1)
  const start = buffer.offsetAt({ column: 0, line })
  const end = buffer.text.indexOf("\n", start)
  const text = buffer.text.slice(start, end === -1 ? buffer.length : end)
  let column = 0
  let bytes = 0
  for (const char of text) {
    bytes += Buffer.byteLength(char)
    if (bytes > point.byte) break
    column += char.length
  }
  return buffer.snap(start + column)
}

export function adjustVisualRows(
  selection: VisualSelection,
  before: string,
  after: string
): VisualSelection {
  const a = before.split("\n")
  const b = after.split("\n")
  let first = 0
  while (first < Math.min(a.length, b.length) && a[first] === b[first]) first++
  let tail = 0
  while (
    tail < a.length - first &&
    tail < b.length - first &&
    a[a.length - tail - 1] === b[b.length - tail - 1]
  )
    tail++
  const removed = a.length - first - tail
  const inserted = b.length - first - tail
  const adjust = (point: VisualPoint): VisualPoint => {
    let line = point.line
    if (line >= first + removed) line += inserted - removed
    else if (line >= first) line = first + Math.min(line - first, Math.max(0, inserted - 1))
    return { ...point, line }
  }
  return { ...selection, anchor: adjust(selection.anchor), head: adjust(selection.head) }
}
