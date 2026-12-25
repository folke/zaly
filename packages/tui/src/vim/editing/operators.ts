import type { VimTarget, OffsetRange } from "../core/state.ts"
import type { VimContext, VimOperator } from "../types.ts"
import type { ChangeTarget, OperatorChange } from "./change.ts"

import { normalPosition } from "../positions.ts"

export function applyOperator(
  scope: VimTarget,
  operator: VimOperator,
  range: OffsetRange,
  { ctx, target }: { ctx: VimContext; target?: ChangeTarget }
): void {
  const buffer = ctx.buf
  scope.engine.rememberVisual(scope, buffer)
  const visual = scope.state.mode.get() === "visual"
  if (visual) buffer.cursor = buffer.offsetAt(ctx.anchor ?? ctx.cursor)

  const before = buffer.lines
  const recipe: OperatorChange | undefined = target && {
    apply: operator,
    count: ctx.count,
    explicit: ctx.explicitCount,
    kind: "operator",
    register: scope.engine.registerName(scope),
    target,
  }
  const undoCursor = buffer.cursor
  const end = buffer.beginUndoGroup()
  try {
    buffer.transaction(() => {
      if (visual) {
        let cursor = range.start
        if (range.linewise) {
          const lineEnd = buffer.text.indexOf("\n", range.start)
          cursor = Math.min(
            lineEnd === -1 ? buffer.length : lineEnd,
            range.start + (ctx.column ?? ctx.cursor.column)
          )
        }
        buffer.cursor = buffer.snap(cursor)
      }
      const result = operator(
        {
          end: buffer.positionAt(range.end),
          finalEmpty: range.finalEmpty,
          linewise: range.linewise,
          start: buffer.positionAt(range.start),
        },
        { ...ctx, operator }
      )
      scope.session.operator = undefined
      scope.session.count = ""
      scope.engine.clearPrefix(scope)
      scope.engine.resetColumn(scope)
      if (result?.mode === "visual") {
        end()
        scope.engine.select(scope, buffer, range)
      } else {
        scope.state.visualAnchor = undefined
        scope.state.visualAnchorByte = undefined
        scope.state.visualLine = false
        buffer.state.selection = undefined
        scope.state.mode.set(result?.mode ?? "normal")
        if (result?.position) buffer.cursor = buffer.offsetAt(result.position)
        if (scope.state.mode.get() === "insert") {
          scope.state.endInsert = end
          scope.state.insertUndo = {
            at: buffer.cursor,
            cursor: undoCursor,
            lines: before,
            split: false,
          }
          if (recipe) scope.engine.startInsertion(scope, recipe, buffer, buffer.lines !== before)
        } else {
          if (recipe && (result?.record ?? buffer.lines !== before) && !scope.session.replaying)
            scope.shared.changes.last = recipe
          end()
          buffer.cursor = normalPosition(buffer, buffer.cursor)
        }
      }
    })
  } catch (error) {
    end()
    throw error
  }
}
