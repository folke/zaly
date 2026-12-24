import type { TextBuffer } from "../../input/buffer.ts"
import type { VimTarget, OffsetRange } from "../core/state.ts"
import type { VimContext } from "../types.ts"
import type { ChangeTarget, VisualExtent } from "./change.ts"
import type { VisualSelection } from "./visual.ts"

import { lineRange, normalPosition } from "../positions.ts"
import { moveUnits, visualExtent } from "./change.ts"
import { adjustVisualRows, visualPoint } from "./visual.ts"

export function select(
  scope: VimTarget,
  buffer: TextBuffer,
  range: OffsetRange,
  { backward = false, ctx }: { backward?: boolean; ctx?: VimContext } = {}
): void {
  const column = ctx?.column ?? 0
  const anchorColumn = ctx?.anchor?.column ?? 0
  scope.state.mode.set("visual")
  scope.state.visualLine = range.linewise ?? false
  let end = range.start
  if (range.finalEmpty) end = range.end
  else if (range.end > range.start) end = buffer.before(range.end)
  const line = lineRange(buffer.text, end)
  const lineEnd = line.end - Number(line.end > line.start && buffer.text[line.end - 1] === "\n")
  const last = normalPosition(
    buffer,
    range.linewise ? Math.min(line.start + (backward ? anchorColumn : column), lineEnd) : end
  )
  scope.state.visualAnchor = backward ? last : range.start
  scope.state.visualAnchorByte = undefined
  extendSelection(scope, buffer, backward ? range.start : last)
}

export function extendSelection(scope: VimTarget, buffer: TextBuffer, head: number): void {
  const anchor = scope.state.visualAnchor ?? head
  const low = Math.min(anchor, head)
  const high = Math.max(anchor, head)
  const start = scope.state.visualLine ? lineRange(buffer.text, low).start : low
  const end = scope.state.visualLine ? lineRange(buffer.text, high).end : buffer.after(high)
  const byteBackward =
    head === anchor &&
    scope.state.visualAnchorByte !== undefined &&
    visualPoint(buffer, head).byte < scope.state.visualAnchorByte
  if (head < anchor || byteBackward) buffer.select(end, start, head)
  else buffer.select(start, end, head)
  // Buffer ranges are half-open; the visual caret remains on the selected character.
}

export function storeVisual(scope: VimTarget, buffer: TextBuffer, value: VisualSelection): void {
  scope.state.visualHistory = { lines: buffer.lines, text: buffer.text, value }
  scope.state.visualSnapshots.set(buffer.lines, value)
}

export function rememberVisual(scope: VimTarget, buffer: TextBuffer): void {
  if (
    scope.state.mode.get() !== "visual" ||
    !buffer.selection ||
    scope.state.visualAnchor === undefined
  )
    return
  storeVisual(scope, buffer, {
    anchor: {
      ...visualPoint(buffer, scope.state.visualAnchor),
      ...(scope.state.visualAnchorByte !== undefined ? { byte: scope.state.visualAnchorByte } : {}),
    },
    head: visualPoint(buffer, buffer.cursor),
    linewise: scope.state.visualLine,
  })
}

export function syncVisualHistory(scope: VimTarget, buffer: TextBuffer): void {
  const history = scope.state.visualHistory
  if (!history || history.lines === buffer.lines) return
  storeVisual(
    scope,
    buffer,
    scope.state.visualSnapshots.get(buffer.lines) ??
      adjustVisualRows(history.value, history.text, buffer.text)
  )
}

export function visualTarget(
  scope: VimTarget,
  ctx: VimContext
): Extract<ChangeTarget, { kind: "visual" | "visual-program" }> | undefined {
  const extent = visualExtent(ctx, scope.state.visualAnchor)
  if (!extent || !scope.state.visualProgram) return extent
  return {
    answers: scope.state.visualProgram.answers,
    entry: scope.state.visualProgram.entry,
    extent,
    kind: "visual-program",
    steps: [...scope.state.visualProgram.steps],
  }
}

export function selectExtent(
  scope: VimTarget,
  extent: VisualExtent,
  ctx: VimContext,
  override?: number
): void {
  const buffer = ctx.buf
  const row = ctx.cursor.line
  const rows =
    override !== undefined && (extent.linewise || extent.rows > 1) ? override : extent.rows
  const last = Math.min(buffer.lines.length - 1, row + rows - 1)
  const start = extent.linewise ? buffer.offsetAt({ column: 0, line: row }) : ctx.offset
  let end: number
  let finalEmpty = false
  if (extent.linewise) {
    end =
      last + 1 < buffer.lines.length
        ? buffer.offsetAt({ column: 0, line: last + 1 })
        : buffer.length
    finalEmpty = last === buffer.lines.length - 1 && buffer.text.endsWith("\n")
  } else {
    const from = rows === 1 ? start : buffer.offsetAt({ column: 0, line: last })
    const columns = rows === 1 && override !== undefined ? override : extent.columns
    const newline = buffer.text.indexOf("\n", from)
    const limit = newline === -1 ? buffer.length : newline
    end =
      row + rows - 1 >= buffer.lines.length
        ? buffer.length
        : Math.min(limit, moveUnits(buffer, from, columns))
  }
  select(scope, buffer, { end, finalEmpty, linewise: extent.linewise, start })
}
