import type { TextBuffer } from "../../input/buffer.ts"
import type { VimTarget } from "../core/state.ts"

const cursors = new WeakMap<TextBuffer["lines"], number>()

/** Native redo restores the undo block's starting cursor, not the pre-undo caret. */
export function rememberRedo(buffer: TextBuffer, cursor: number): void {
  cursors.set(buffer.lines, cursor)
}

export function restoreRedo(buffer: TextBuffer): void {
  const cursor = cursors.get(buffer.lines)
  if (cursor !== undefined) buffer.cursor = cursor
}

export function startUndo(scope: VimTarget, cursor = scope.view.buffer.cursor): void {
  if (scope.state.endInsert) return
  const buffer = scope.view.buffer
  scope.state.insertUndo = { at: buffer.cursor, cursor, lines: buffer.lines, split: false }
  scope.state.endInsert = buffer.beginUndoGroup()
}

export function finishUndo(scope: VimTarget): void {
  const buffer = scope.view.buffer
  const group = scope.state.insertUndo
  if (group?.split && buffer.lines !== group.lines) {
    const history = buffer.saveHistory()
    const index = history.undo.findLastIndex((before) => before.lines === group.lines)
    if (index !== -1) {
      const before = history.undo[index]
      const cursor = before.cursor === group.at ? group.cursor : before.cursor
      history.undo[index] = { ...before, cursor }
      rememberRedo(buffer, cursor)
    }
  }
  scope.state.endInsert?.()
  scope.state.endInsert = undefined
  scope.state.insertUndo = undefined
}

/** Split history without finishing the semantic insertion recorded for dot/counts. */
export function breakUndo(scope: VimTarget): void {
  if (scope.session.replaying || scope.session.command?.ctx.replaying) return
  if (scope.state.mode.get() !== "insert") {
    scope.view.buffer.breakUndoGroup()
    return
  }
  const group = scope.state.insertUndo
  const cursor =
    group && scope.view.buffer.lines === group.lines ? group.cursor : scope.view.buffer.cursor
  if (group) group.split = true
  finishUndo(scope)
  startUndo(scope, cursor)
  scope.state.insertUndo!.split = true
}
