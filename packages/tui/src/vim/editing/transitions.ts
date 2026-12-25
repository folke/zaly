import type { VimTarget, CommandInvocation } from "../core/state.ts"
import type { VimOperator, VimModeResult } from "../types.ts"

import { vimKeys } from "../core/keys.ts"
import { lineRange } from "../positions.ts"
import { visualOffset } from "./visual.ts"

export function visualAction(
  scope: VimTarget,
  action: "swap" | "restore",
  command: CommandInvocation
): void {
  const { ctx, map } = command
  const buffer = ctx.buf
  if (action === "swap") {
    if (scope.state.mode.get() === "visual") {
      const anchor = scope.state.visualAnchor ?? buffer.cursor
      scope.state.visualAnchor = buffer.cursor
      scope.state.visualAnchorByte = undefined
      scope.engine.extendSelection(scope, buffer, anchor)
      if (!scope.session.replaying)
        scope.state.visualProgram?.steps.push({
          count: ctx.count,
          explicit: ctx.explicitCount,
          target: scope.engine.mappedTarget(scope, map),
        })
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extension results.
  } else if (action === "restore") {
    const previous = scope.state.visualHistory?.value
    if (previous) {
      if (scope.state.mode.get() === "visual") scope.engine.rememberVisual(scope, buffer)
      scope.state.visualAnchor = visualOffset(buffer, previous.anchor)
      scope.state.visualAnchorByte = previous.anchor.byte
      scope.state.visualLine = previous.linewise
      scope.state.visualProgram = undefined
      scope.state.mode.set("visual")
      scope.engine.extendSelection(scope, buffer, visualOffset(buffer, previous.head))
    }
  } else throw new Error("Invalid Vim Visual action")
  scope.session.selectedRegister = undefined
}

export function startOperator(
  scope: VimTarget,
  operator: VimOperator,
  command: CommandInvocation
): void {
  const { ctx, map, input } = command
  const { count, explicit } = input
  const buffer = ctx.buf
  if (typeof operator !== "function") throw new Error("Invalid Vim operator")
  if (scope.state.mode.get() === "visual") {
    const selection = buffer.selection
    if (selection)
      scope.engine.applyOperator(
        scope,
        operator,
        {
          end: Math.max(selection.anchor, selection.head),
          finalEmpty:
            scope.state.visualLine &&
            buffer.text.endsWith("\n") &&
            Math.max(scope.state.visualAnchor ?? buffer.cursor, buffer.cursor) === buffer.length,
          linewise: scope.state.visualLine,
          start: Math.min(selection.anchor, selection.head),
        },
        { ctx, target: scope.engine.visualTarget(scope, ctx) }
      )
  } else if (scope.session.operator) {
    if (scope.session.operator.origin === map.mapping)
      scope.engine.applyOperator(
        scope,
        scope.session.operator.apply,
        lineRange(buffer.text, scope.session.operator.anchor, ctx.count),
        { ctx, target: { kind: "lines" } }
      )
    else scope.engine.cancel(scope, buffer)
  } else {
    scope.session.operator = {
      anchor: buffer.cursor,
      apply: operator,
      count,
      desc: map.desc,
      explicitCount: explicit,
      keys: vimKeys(map.keys).flatMap((key) =>
        key === "<leader>" ? vimKeys(scope.vim.opt.leader) : [key]
      ),
      lines: buffer.lines,
      notation: map.keys,
      origin: map.mapping,
    }
    scope.state.mode.set("operator")
  }

  if (scope.state.mode.get() !== "operator") scope.session.selectedRegister = undefined
}

export function setMode(scope: VimTarget, result: VimModeResult, command: CommandInvocation): void {
  const { ctx, map, input } = command
  const { count, explicit } = input
  const buffer = ctx.buf
  if (!["normal", "insert", "visual"].includes(result.mode))
    throw new Error("Invalid Vim mode transition")
  if (result.mode === "visual") {
    if (scope.state.mode.get() === "visual" && scope.state.visualLine === !!result.linewise)
      scope.engine.cancel(scope, buffer)
    else {
      if (
        scope.state.mode.get() !== "visual" &&
        typeof map.mapping === "function" &&
        !scope.session.replaying &&
        !ctx.replaying
      )
        scope.state.visualProgram = {
          answers: scope.session.command?.answers.length
            ? [...scope.session.command.answers]
            : undefined,
          entry: map.mapping,
          steps: [],
        }
      scope.state.visualLine = result.linewise ?? false
      scope.state.visualAnchor ??= buffer.cursor
      scope.state.mode.set("visual")
      scope.engine.extendSelection(scope, buffer, buffer.cursor)
    }
  } else if (result.mode === "insert") {
    scope.view.resetColumn()
    const entering = !scope.state.endInsert
    scope.engine.startUndo(scope, ctx.offset)
    if (result.insert) {
      const at = buffer.offsetAt(result.insert.position)
      buffer.replaceRange(at, at, result.insert.text)
    }
    if (result.position) buffer.cursor = buffer.offsetAt(result.position)
    if (entering && scope.state.insertUndo) scope.state.insertUndo.at = buffer.cursor
    scope.state.mode.set("insert")
    if (!ctx.replaying)
      scope.engine.startInsertion(
        scope,
        {
          above: !!result.insert && result.position?.line === ctx.cursor.line,
          answers: scope.session.command?.answers.length
            ? [...scope.session.command.answers]
            : undefined,
          count,
          entry: typeof map.mapping === "function" ? map.mapping : undefined,
          explicit,
          kind: "insert",
          separate: !!result.insert,
        },
        buffer,
        !!result.insert?.text
      )
  } else {
    let preferred: number | undefined
    if (scope.state.mode.get() === "insert") {
      preferred = scope.engine.finishInsertion(scope)
      scope.engine.finishUndo(scope)
      if (buffer.positionAt(buffer.cursor).column > 0) buffer.cursor = buffer.before(buffer.cursor)
    }
    scope.engine.cancel(scope, buffer)
    if (preferred !== undefined) scope.view.preferredColumn = preferred
  }

  if (scope.state.mode.get() !== "operator") scope.session.selectedRegister = undefined
}
