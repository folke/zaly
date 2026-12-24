import type { TextBuffer } from "../../input/buffer.ts"
import type { VimTarget } from "../core/state.ts"
import type { InsertChange, OperatorChange } from "./change.ts"

import { invokeAction } from "../core/command.ts"
import { insertionEdit, applyInsertion } from "./change.ts"

export function startInsertion(
  scope: VimTarget,
  recipe: InsertChange | OperatorChange,
  buffer: TextBuffer,
  modified: boolean
): void {
  if (scope.session.replaying || scope.state.insertion) return
  scope.state.insertion = { anchor: buffer.cursor, before: buffer.snapshot(), modified, recipe }
}

export function finishInsertion(scope: VimTarget): void {
  const capture = scope.state.insertion
  scope.state.insertion = undefined
  if (!capture) return
  const buffer = scope.view.buffer
  const edit = insertionEdit(capture.before, buffer.snapshot(), capture.anchor)
  if (!edit && !capture.modified && buffer.lines === capture.before.lines) return
  if (edit) capture.recipe.insertion = edit
  if (capture.recipe.kind === "insert" && !buffer.signal.aborted) {
    const length = buffer.length
    const cursor = buffer.cursor
    for (let n = 1; n < capture.recipe.count; n++) {
      if (capture.recipe.separate && !entryAgain(scope, capture.recipe, buffer)) break
      if (edit) applyInsertion(buffer, edit)
    }
    if (capture.recipe.above) buffer.cursor = cursor + buffer.length - length
  }
  scope.shared.changes.last = capture.recipe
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
  return buffer.lines !== before
}
