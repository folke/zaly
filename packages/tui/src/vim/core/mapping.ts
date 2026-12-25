import type { TextBuffer } from "../../input/buffer.ts"
import type { ChangeTarget } from "../editing/change.ts"
import type { VimContext, VimMap, VimRange, VimResult } from "../types.ts"
import type { VimTarget, OffsetRange, CommandInvocation } from "./state.ts"

import { newlineRevision } from "../../input/edit-events.ts"
import { lineRange, normalPosition } from "../positions.ts"
import { beginCommand, commandResult, finishCommand } from "./command.ts"
import { compatibleResult } from "./compat.ts"
import { MAX_COUNT } from "./state.ts"

export function runMapping(scope: VimTarget, map: VimMap, buffer: TextBuffer): void {
  const explicit = scope.session.count !== ""
  const count = Number(scope.session.count || "1")
  scope.session.count = ""
  if (typeof map.mapping === "string") {
    scope.session.count = explicit ? String(count) : ""
    scope.engine.feed(scope, map.mapping, buffer, map.remap)
    return
  }
  const ctx = context(
    scope,
    buffer,
    Math.min(MAX_COUNT, count * (scope.session.operator?.count ?? 1)),
    explicit || !!scope.session.operator?.explicitCount
  )
  const command = beginCommand(scope, map, ctx, { count, explicit })
  try {
    const generation = scope.session.generation
    const revision = buffer.revision
    const before = buffer.lines
    const last = scope.shared.changes.last
    const history = buffer.saveHistory()
    const undo = history.undo.length
    const redo = history.redo.length
    const complete = (value: VimResult) => {
      const normalized = commandResult(scope, command, value)
      if (!command.operated) applyResult(scope, normalized, { ctx, input: command.input, map })
      const insertion = scope.state.insertion
      if (insertion?.recipe.kind === "insert" && insertion.recipe.entry === map.mapping) {
        insertion.anchor = buffer.cursor
        insertion.before = buffer.snapshot()
        insertion.newlines = newlineRevision(scope.view)
        insertion.modified ||= buffer.lines !== command.lines
      }
      if (
        buffer.lines !== before &&
        scope.shared.changes.last === last &&
        !scope.state.insertion &&
        !scope.session.replaying
      ) {
        const after = buffer.saveHistory()
        const historyMove = after.undo.length < undo || (redo > 0 && after.redo.length < redo)
        if (!historyMove) scope.shared.changes.last = undefined
      }
      finishCommand(scope, command)
    }
    const mapped = map.mapping(ctx)
    const result =
      mapped instanceof Promise
        ? mapped.then((value) => compatibleResult(scope, value, command))
        : compatibleResult(scope, mapped, command)
    if (result instanceof Promise) {
      command.async = true
      const pending = result
        .then((value) => {
          if (
            !command.controller.signal.aborted &&
            generation === scope.session.generation &&
            (command.suspended ||
              command.motion ||
              command.range ||
              command.operated ||
              buffer.revision === revision)
          )
            complete(value)
        })
        .catch((error: unknown) => {
          if (generation === scope.session.generation) cancel(scope, buffer)
          if (!(error instanceof DOMException && error.name === "AbortError")) report(scope, error)
        })
        .finally(() => {
          scope.session.pendingOperations.delete(pending)
          finishCommand(scope, command)
        })
      scope.session.pendingOperations.add(pending)
      scope.shared.track(pending, () => !!command.waiting)
    } else complete(result)
  } catch (error) {
    finishCommand(scope, command)
    cancel(scope, buffer)
    throw error
  }
}

export function context(
  scope: VimTarget,
  buffer: TextBuffer,
  count: number,
  explicitCount: boolean
): VimContext {
  const anchor = scope.state.mode.get() === "visual" ? scope.state.visualAnchor : undefined
  return {
    anchor: anchor === undefined ? undefined : buffer.positionAt(Math.min(anchor, buffer.length)),
    api: scope.vim.api,
    buf: buffer,
    column: scope.view.preferredColumn,
    count,
    cursor: buffer.positionAt(buffer.cursor),
    explicitCount,
    linewise: scope.state.visualLine,
    mode: scope.state.mode.get(),
    offset: buffer.cursor,
    operator: scope.session.operator?.apply,
    replaying: scope.session.replaying,
    view: scope.view,
    vim: scope.vim,
    yank: (value) => scope.shared.registers.write(registerName(scope), value),
  }
}

export function applyResult(
  scope: VimTarget,
  result: VimResult,
  { map, ctx, input }: CommandInvocation
): void {
  const buffer = ctx.buf
  const { count, explicit } = input
  if (typeof result === "string") {
    scope.session.count = explicit ? String(count) : ""
    scope.engine.feed(scope, result, buffer, map.remap)
    return
  }
  if (result === undefined) {
    if (scope.session.operator) cancel(scope, buffer)
    scope.session.selectedRegister = undefined
    return
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate results from JavaScript extensions.
  if (!result || typeof result !== "object") throw new Error("Invalid Vim mapping result")
  const shapes = [
    "position",
    "range",
    "operator",
    "mode",
    "put",
    "find",
    "replace",
    "repeat",
    "visual",
  ].filter((key) => key in result)
  // Mode transitions may carry a position; all composing result shapes are exclusive.
  if (shapes.filter((key) => !(key === "position" && "mode" in result)).length !== 1)
    throw new Error("Ambiguous Vim mapping result")
  if ("range" in result) {
    const range = offsetRange(scope, buffer, result.range)
    if (scope.session.operator)
      scope.engine.applyOperator(scope, scope.session.operator.apply, range, {
        ctx,
        target: input.target ?? mappedTarget(scope, map),
      })
    else {
      if (scope.state.mode.get() === "visual" && !scope.session.replaying)
        scope.state.visualProgram?.steps.push({
          count: ctx.count,
          explicit: ctx.explicitCount,
          target: mappedTarget(scope, map),
        })
      scope.engine.select(scope, buffer, range, {
        backward:
          scope.state.mode.get() === "visual" &&
          !!buffer.selection &&
          buffer.selection.anchor > buffer.selection.head,
        ctx,
      })
    }
  } else if ("position" in result && !("mode" in result)) {
    const position = buffer.offsetAt(result.position)
    if (buffer.snap(position) !== position) throw new Error("Vim motion splits a grapheme")
    scope.view.preferredColumn = result.column
    if (scope.session.operator) {
      const start = Math.min(scope.session.operator.anchor, position)
      const end = Math.max(scope.session.operator.anchor, position)
      let range: OffsetRange
      if (result.linewise) {
        range = {
          end: lineRange(buffer.text, end).end,
          linewise: true,
          start: lineRange(buffer.text, start).start,
        }
      } else if (!result.inclusive && end > start && buffer.positionAt(end).column === 0) {
        // An exclusive motion ending at column zero excludes that line. Starting
        // at/before the first nonblank makes the preceding complete lines linewise.
        const line = lineRange(buffer.text, start)
        const first = line.start + (buffer.text.slice(line.start).match(/^[ \t]*/)?.[0].length ?? 0)
        range =
          start <= first ? { end, linewise: true, start: line.start } : { end: end - 1, start }
      } else {
        range = {
          end: result.inclusive && buffer.text[end] !== "\n" ? buffer.after(end) : end,
          start,
        }
      }
      scope.engine.applyOperator(scope, scope.session.operator.apply, range, {
        ctx: !result.inclusive && range.start === range.end ? { ...ctx, yank() {} } : ctx,
        target: input.target ?? mappedTarget(scope, map),
      })
    } else if (scope.state.mode.get() === "visual") {
      if (!scope.session.replaying)
        scope.state.visualProgram?.steps.push({
          count: ctx.count,
          explicit: ctx.explicitCount,
          target: input.target ?? mappedTarget(scope, map),
        })
      scope.engine.extendSelection(scope, buffer, buffer.snap(position))
    } else
      buffer.cursor =
        scope.state.mode.get() === "insert"
          ? buffer.snap(position)
          : normalPosition(buffer, position)
  }
  if (scope.state.mode.get() !== "operator") scope.session.selectedRegister = undefined
}

export function offsetRange(scope: VimTarget, buffer: TextBuffer, range: VimRange): OffsetRange {
  const candidate: unknown = range
  if (!candidate || typeof candidate !== "object") throw new Error("Invalid Vim range")
  const start = buffer.offsetAt(range.start)
  const end = buffer.offsetAt(range.end)
  if (end < start || buffer.snap(start) !== start || buffer.snap(end) !== end)
    throw new Error("Invalid Vim range")
  if (range.finalEmpty && (!range.linewise || end !== buffer.length || !buffer.text.endsWith("\n")))
    throw new Error("Invalid Vim final empty line")
  return { end, finalEmpty: range.finalEmpty, linewise: range.linewise, start }
}

export function resetColumn(scope: VimTarget): void {
  scope.view.resetColumn()
}

export function registerName(scope: VimTarget): string {
  return scope.session.selectedRegister && scope.session.selectedRegister !== '"'
    ? scope.session.selectedRegister
    : scope.shared.registers.defaultName()
}

export function report(scope: VimTarget, error: unknown): void {
  if (scope.shared.onError) scope.shared.onError(error)
  else {
    // oxlint-disable-next-line no-console -- Standalone controllers have no host logger.
    console.error("Vim mapping failed:", error)
  }
}

export function cancel(scope: VimTarget, buffer: TextBuffer): void {
  scope.engine.rememberVisual(scope, buffer)
  scope.session.awaitingRegister = false
  scope.session.selectedRegister = undefined
  scope.session.operator = undefined
  scope.engine.clearPrefix(scope)
  scope.session.count = ""
  resetColumn(scope)
  scope.state.visualAnchor = undefined
  scope.state.visualAnchorByte = undefined
  scope.state.visualLine = false
  scope.state.visualProgram = undefined
  scope.state.mode.set("normal")
  buffer.cursor = normalPosition(buffer, buffer.cursor)
}

export function mappedTarget(scope: VimTarget, map: VimMap): ChangeTarget {
  if (typeof map.mapping !== "function") throw new Error("A semantic motion needs a callback")
  return {
    answers: scope.session.command?.answers.length ? [...scope.session.command.answers] : undefined,
    apply: map.mapping,
    kind: "mapped",
  }
}
