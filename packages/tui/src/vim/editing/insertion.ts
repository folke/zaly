import type { TextBuffer } from "../../input/buffer.ts"
import type { VimTarget } from "../core/state.ts"
import type { InsertChange, OperatorChange } from "./change.ts"

import { clearAutoIndent, newlineRevision } from "../../input/edit-events.ts"
import { invokeAction } from "../core/command.ts"
import { insertionEdit, applyInsertion } from "./change.ts"

export function startInsertion(
  scope: VimTarget,
  recipe: InsertChange | OperatorChange,
  buffer: TextBuffer,
  modified: boolean
): void {
  if (scope.session.replaying || scope.state.insertion) return
  scope.state.insertion = {
    anchor: buffer.cursor,
    before: buffer.snapshot(),
    modified,
    newlines: newlineRevision(scope.view),
    recipe,
  }
}

export function finishInsertion(scope: VimTarget): number | undefined {
  const capture = scope.state.insertion
  scope.state.insertion = undefined
  if (!capture) return
  const buffer = scope.view.buffer
  const before = buffer.lines
  const column = scope.view.logicalMotion(buffer.cursor, 0).column
  const trimmed = clearAutoIndent(scope.view)
  const preferred = trimmed ? column : undefined
  if (trimmed && capture.before.lines === before && capture.recipe.kind === "insert") {
    capture.before = buffer.snapshot()
    capture.anchor = buffer.cursor
    capture.recipe.autoindentOnly = true
  }
  const newlines = newlineRevision(scope.view) !== capture.newlines
  const edit = insertionEdit(capture.before, buffer.snapshot(), capture.anchor, newlines)
  if (edit && newlines) edit.trimWhitespace = true
  if (!edit && !capture.modified && buffer.lines === capture.before.lines) return
  if (edit) capture.recipe.insertion = edit
  if (capture.recipe.kind === "insert" && !buffer.signal.aborted) {
    const length = buffer.length
    const cursor = buffer.cursor
    for (let n = 1; n < capture.recipe.count; n++) {
      if (capture.recipe.separate && !entryAgain(scope, capture.recipe, buffer)) break
      if (edit) applyInsertion(buffer, edit, buffer.cursor, scope.view)
    }
    if (capture.recipe.above) buffer.cursor = cursor + buffer.length - length
  }
  scope.shared.changes.last = capture.recipe
  return preferred
}

export function entryAgain(scope: VimTarget, change: InsertChange, buffer: TextBuffer): boolean {
  if (!change.entry) return false
  const before = buffer.lines
  const result = invokeAction(scope, change.entry, scope.engine.context(scope, buffer, 1, false), {
    answers: change.answers,
    count: 1,
    explicit: false,
  })
  if (result instanceof Promise) {
    const command = scope.session.command
    command?.controller.abort()
    void result.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        scope.engine.report(scope, error)
    })
    return false
  }
  if (change.autoindentOnly) clearAutoIndent(scope.view)
  return buffer.lines !== before
}
