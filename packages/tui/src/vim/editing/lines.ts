import type { VimTarget } from "../core/state.ts"

/** Reorder logical lines, retaining their object identities and the caret's byte column. */
export function moveLines(scope: VimTarget, delta: number): boolean {
  if (!Number.isSafeInteger(delta)) throw new RangeError("Invalid Vim line move")
  const mode = scope.state.mode.get()
  if (!delta || (mode !== "normal" && mode !== "visual")) return false
  const buffer = scope.view.buffer
  const head = buffer.positionAt(buffer.cursor)
  const visual = mode === "visual"
  const anchor = buffer.positionAt(
    visual ? (scope.state.visualAnchor ?? buffer.cursor) : buffer.cursor
  )
  const first = Math.min(head.line, anchor.line)
  const last = Math.max(head.line, anchor.line)
  if (first + delta < 0 || last + delta >= buffer.lines.length) return false
  const size = last - first + 1
  const row = (line: number) => {
    if (line >= first && line <= last) return line + delta
    if (delta > 0 && line > last && line <= last + delta) return line - size
    if (delta < 0 && line >= first + delta && line < first) return line + size
    return line
  }
  scope.engine.syncVisualHistory(scope, buffer)
  if (visual) scope.engine.rememberVisual(scope, buffer)
  const selection = scope.state.visualHistory?.value
  const lines = [...buffer.lines]
  const block = lines.splice(first, size)
  lines.splice(first + delta, 0, ...block)
  buffer.transaction(() => {
    buffer.editDocument({ lines })
    const cursor = buffer.offsetAt({ column: head.column, line: row(head.line) })
    if (visual) {
      scope.state.visualAnchor = buffer.offsetAt({ column: anchor.column, line: row(anchor.line) })
      scope.engine.extendSelection(scope, buffer, cursor)
    } else buffer.cursor = cursor
    if (selection)
      scope.engine.storeVisual(scope, buffer, {
        ...selection,
        anchor: { ...selection.anchor, line: row(selection.anchor.line) },
        head: { ...selection.head, line: row(selection.head.line) },
      })
  })
  scope.view.resetColumn()
  return true
}
