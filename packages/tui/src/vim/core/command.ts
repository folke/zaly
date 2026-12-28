import type { RoutedKey } from "../../input/router.ts"
import type { VimContext, VimMap, VimMapping, VimResult } from "../types.ts"
import type { CommandInput, VimCommand, VimTarget } from "./state.ts"

import { graphemes } from "../../edit/graphemes.ts"
import { commandApi } from "../api.ts"
import { compatibleResult } from "./compat.ts"

export function beginCommand(
  scope: VimTarget,
  map: VimMap,
  ctx: VimContext,
  input: CommandInput
): VimCommand {
  const buffer = scope.view.buffer
  const command: VimCommand = {
    answers: [],
    controller: new AbortController(),
    ctx,
    cursor: buffer.cursor,
    input,
    lines: buffer.lines,
    map,
    parent: scope.session.command,
    queue: [],
    revision: buffer.revision,
    selection: buffer.selection ? { ...buffer.selection } : undefined,
    suspended: false,
  }
  scope.session.command = command
  Object.defineProperty(ctx, "api", {
    enumerable: true,
    value: commandApi(
      scope.vim.api,
      () =>
        !command.controller.signal.aborted &&
        scope.session.command === command &&
        (!command.async || buffer.revision === command.revision),
      () => {
        for (let current: VimCommand | undefined = command; current; current = current.parent)
          current.revision = buffer.revision
      }
    ),
  })
  return command
}

export function cancelCommand(scope: VimTarget): void {
  for (let command = scope.session.command; command; command = command.parent) {
    command.controller.abort()
    command.waiting?.resolve(undefined)
    command.waiting = undefined
    command.queue = []
  }
  scope.session.command = undefined
}

/** Awaited targets are literal, and subsequent keys wait until the callback settles. */
export function commandKey(
  scope: VimTarget,
  token: string,
  builtin: boolean,
  key?: RoutedKey
): boolean {
  const command = scope.session.command
  if (!command?.suspended) return false
  if (command.waiting) {
    const waiting = command.waiting
    command.waiting = undefined
    let character = token === "tab" || token === "ctrl-i" ? "\t" : token
    if (waiting.newline && ["enter", "ctrl-m", "ctrl-j"].includes(token)) character = "\n"
    if (scope.view.buffer.revision !== command.revision) {
      waiting.resolve(undefined)
      cancelCommand(scope)
      if (scope.state.mode.get() !== "visual") scope.engine.cancel(scope, scope.view.buffer)
    } else if ([...graphemes.segment(character)].length !== 1) waiting.resolve(undefined)
    else {
      command.answers.push(character)
      waiting.resolve(character)
    }
  } else command.queue.push({ builtin, replay: key?.replay, token })
  return true
}

/** Positions/ranges returned by a map and the same effects through api share one completion path. */
export function commandResult(scope: VimTarget, command: VimCommand, value: VimResult): VimResult {
  if (value !== undefined || command.operated) return value
  const buffer = scope.view.buffer
  const selection = buffer.selection
  const selected =
    selection &&
    (!command.selection ||
      selection.anchor !== command.selection.anchor ||
      selection.head !== command.selection.head)
  if (command.range || (selected && scope.session.operator)) {
    const range = command.range ?? {
      end: Math.max(selection!.anchor, selection!.head),
      linewise: scope.state.visualLine,
      start: Math.min(selection!.anchor, selection!.head),
    }
    return {
      range: { ...range, end: buffer.positionAt(range.end), start: buffer.positionAt(range.start) },
    }
  }
  if (command.motion || (buffer.cursor !== command.cursor && buffer.lines === command.lines)) {
    const position = buffer.positionAt(buffer.cursor)
    if (scope.session.operator) buffer.cursor = command.cursor
    return {
      column: scope.state.mode.get() === "insert" ? scope.view.preferredColumn : undefined,
      position,
      ...command.motion,
    }
  }
  return value
}

export function finishCommand(scope: VimTarget, command: VimCommand): void {
  if (command.finished) return
  command.finished = true
  const queued = command.queue.splice(0)
  if (scope.session.command !== command) {
    scope.session.command?.queue.push(...queued)
    return
  }
  const parent =
    command.parent && !command.parent.finished && !command.parent.controller.signal.aborted
      ? command.parent
      : undefined
  scope.session.command = parent
  if (command.controller.signal.aborted || scope.view.signal.aborted) return
  if (parent) {
    parent.revision = scope.view.buffer.revision
    parent.queue.push(...queued)
    return
  }
  for (const key of queued) {
    if (scope.session.command?.suspended) scope.session.command.queue.push(key)
    else if (key.replay) key.replay()
    else if (!scope.engine.handleToken(scope, key.token, scope.view.buffer, key.builtin))
      scope.engine.replay(scope, [key.token], scope.view.buffer)
  }
}

/** Invoke a semantic callback again, supplying its recorded literal input rather than keys. */
export function invokeAction(
  scope: VimTarget,
  apply: Exclude<VimMapping, string>,
  ctx: VimContext,
  input: CommandInput & { answers?: string[] }
): VimResult | Promise<VimResult> {
  const map: VimMap = { id: 0, keys: "", mapping: apply, mode: ctx.mode, remap: false }
  const current = { ...ctx, replaying: true }
  const command = beginCommand(scope, map, current, input)
  command.replayAnswers = [...(input.answers ?? [])]
  const finish = (value: VimResult) => {
    const result = commandResult(scope, command, value)
    finishCommand(scope, command)
    return result
  }
  try {
    const mapped = apply(current)
    const result =
      mapped instanceof Promise
        ? mapped.then((value) => compatibleResult(scope, value, command))
        : compatibleResult(scope, mapped, command)
    if (result instanceof Promise) {
      command.async = true
      return result
        .then((value) => {
          if (
            !command.suspended &&
            !command.motion &&
            !command.range &&
            !command.operated &&
            scope.view.buffer.revision !== command.revision
          ) {
            finishCommand(scope, command)
            return undefined
          }
          return finish(value)
        })
        .finally(() => finishCommand(scope, command))
    }
    return finish(result)
  } catch (error) {
    finishCommand(scope, command)
    throw error
  }
}
