import type { TextBuffer } from "../../input/buffer.ts"
import type { RoutedKey } from "../../input/router.ts"
import type { VimMode } from "../types.ts"
import type { VimTarget } from "./state.ts"

import { graphemes } from "../../input/buffer.ts"
import { defaultInputController } from "../../input/controller.ts"
import { lineRange, normalPosition } from "../positions.ts"
import { cancelCommand, commandKey } from "./command.ts"
import { vimKey, vimKeys } from "./keys.ts"
import { MAX_COUNT } from "./state.ts"

export function initialize(scope: VimTarget): void {
  scope.shared.events.on(
    "change",
    () => {
      const pending = scope.session.command
      cancelCommand(scope)
      scope.session.generation++
      if (pending) {
        if (scope.state.mode.get() !== "visual") scope.engine.cancel(scope, scope.view.buffer)
        scope.session.selectedRegister = undefined
      }
      flushPrefix(scope)
    },
    { signal: scope.view.signal }
  )
}

export function getMode(scope: VimTarget): VimMode {
  return scope.state.mode.get()
}

export function getOperator(
  scope: VimTarget
): Readonly<{ keys: string; desc?: string }> | undefined {
  if (scope.state.mode.get() !== "operator" || !scope.session.operator) return undefined
  return { desc: scope.session.operator.desc, keys: scope.session.operator.notation }
}

export function getCursorStyle(scope: VimTarget): "block" | "bar" {
  return scope.state.mode.get() === "insert" ? "bar" : "block"
}

export function deactivate(scope: VimTarget): void {
  cancelCommand(scope)
  scope.session.generation++
  flushPrefix(scope)
  scope.engine.finishInsertion(scope)
  scope.engine.finishUndo(scope)
  scope.session.operator = undefined
  scope.session.count = ""
  scope.session.awaitingRegister = false
  scope.session.selectedRegister = undefined
  if (scope.state.mode.get() === "operator") scope.state.mode.set("normal")
  scope.view.buffer.breakUndoGroup()
}

export function captureKey(scope: VimTarget, key: RoutedKey): void {
  const buffer = scope.view.buffer
  const repeatPut =
    scope.session.pendingOperations.size > 0 &&
    scope.state.mode.get() === "normal" &&
    !scope.session.operator &&
    !scope.session.sequence.length &&
    !scope.session.count &&
    !scope.session.awaitingRegister &&
    !scope.session.selectedRegister &&
    !key.ctrl &&
    !key.alt &&
    !key.meta &&
    (key.text === "p" || key.text === "P")
  const interactive = scope.session.command?.suspended
  if (!repeatPut && !interactive) scope.session.generation++
  if (scope.session.operator && scope.session.operator.lines !== buffer.lines) {
    scope.engine.cancel(scope, buffer)
    key.stop()
    return
  }
  const pattern = vimKey(key.pattern)
  const plain = !key.ctrl && !key.alt && !key.meta
  let literal = plain ? key.text : undefined
  if (plain && /^shift-[a-z]$/.test(key.pattern)) literal = pattern
  // Prefer explicitly mapped physical chords, while retaining literal punctuation
  // commands (such as $) when an extended report supplies Shift plus a base key.
  const match =
    !scope.session.command?.waiting && literal && literal !== pattern
      ? scope.vim.resolve(
          [...scope.session.sequence, pattern],
          scope.state.mode.get(),
          scope.session.prefix?.builtin ?? false,
          scope.actionMaps
        )
      : undefined
  const token = match?.exact || match?.prefix ? pattern : (literal ?? pattern)
  if (commandKey(scope, token, false, key)) {
    key.stop()
    return
  }
  if (scope.session.command) cancelCommand(scope)
  if (handleToken(scope, token, buffer, false)) key.stop()
}

export function handleKey(scope: VimTarget, key: RoutedKey): void {
  if (scope.state.mode.get() === "insert") defaultInputController.key(key, scope.view)
  else if (!key.ctrl && !key.alt && !key.meta && key.text !== undefined) key.stop()
}

export function handleToken(
  scope: VimTarget,
  token: string,
  buffer: TextBuffer,
  builtin: boolean
): boolean {
  if (commandKey(scope, token, builtin)) return true
  if (
    (token === "esc" || token === "ctrl-[") &&
    scope.state.mode.get() !== "insert" &&
    (scope.session.sequence.length ||
      scope.session.operator ||
      scope.session.count ||
      scope.session.awaitingRegister ||
      scope.session.selectedRegister)
  ) {
    scope.engine.cancel(scope, buffer)
    return true
  }
  scope.engine.syncVisualHistory(scope, buffer)
  if (scope.state.mode.get() !== "insert" && scope.state.mode.get() !== "visual") {
    const position = normalPosition(buffer, buffer.cursor)
    if (buffer.cursor !== position || buffer.selection) buffer.cursor = position
  }
  if (scope.state.mode.get() === "insert") {
    scope.engine.startUndo(scope)
    scope.engine.startInsertion(scope, { count: 1, kind: "insert" }, buffer, false)
  }
  if (scope.state.mode.get() !== "insert" && !scope.session.sequence.length) {
    if (scope.session.awaitingRegister) {
      scope.session.awaitingRegister = false
      if (/^[a-z+_"]$/.test(token)) scope.session.selectedRegister = token
      else scope.engine.cancel(scope, buffer)
      return true
    }
    if (token === '"' && !scope.session.operator) {
      scope.session.awaitingRegister = true
      return true
    }
    if (/^[0-9]$/.test(token) && (token !== "0" || scope.session.count)) {
      scope.session.count = String(Math.min(MAX_COUNT, Number(scope.session.count + token)))
      return true
    }
  }
  const old = scope.session.sequence
  const fallback = scope.session.prefix
  const sequence = [...old, token]
  const operator = scope.session.operator
  if (operator && sequence.every((key, index) => operator.keys[index] === key)) {
    if (sequence.length === operator.keys.length) {
      const count = Math.min(MAX_COUNT, Number(scope.session.count || "1") * operator.count)
      const ctx = scope.engine.context(
        scope,
        buffer,
        count,
        !!scope.session.count || operator.explicitCount
      )
      clearPrefix(scope)
      scope.engine.applyOperator(
        scope,
        operator.apply,
        lineRange(buffer.text, operator.anchor, count),
        {
          ctx,
          target: {
            kind: "lines",
          },
        }
      )
    } else {
      scope.session.sequence = sequence
      scope.session.prefix = { buffer, builtin }
    }
    return true
  }
  const lookupBuiltin = scope.session.prefix?.builtin ?? builtin
  const match = scope.vim.resolve(sequence, scope.state.mode.get(), lookupBuiltin, scope.actionMaps)
  if (match.prefix) {
    scope.session.sequence = sequence
    scope.session.prefix = { buffer, builtin: lookupBuiltin, exact: match.exact }
    clearTimeout(scope.session.timer)
    scope.session.timer = undefined
    if (match.timeout || scope.state.mode.get() === "insert") armTimer(scope)
    return true
  }
  clearPrefix(scope)
  if (match.exact) {
    scope.engine.runMapping(scope, match.exact, buffer)
    return true
  }
  if (old.length) {
    if (fallback?.exact) scope.engine.runMapping(scope, fallback.exact, buffer)
    else replay(scope, old, buffer)
    return handleToken(scope, token, buffer, builtin) || scope.state.mode.get() !== "insert"
  }
  if (
    (token === "esc" || token === "ctrl-[") &&
    (scope.session.operator || scope.session.count || scope.session.selectedRegister)
  ) {
    scope.engine.cancel(scope, buffer)
    return true
  }
  if (scope.session.operator) {
    scope.engine.cancel(scope, buffer)
    return true
  }
  scope.session.count = ""
  scope.session.selectedRegister = undefined
  return (
    scope.state.mode.get() !== "insert" &&
    ([...graphemes.segment(token)].length === 1 ||
      ["tab", "delete", "ctrl-w", "ctrl-v", "alt-v", "shift-enter", "alt-enter", "ctrl-j"].includes(
        token
      ))
  )
}

export function armTimer(scope: VimTarget): void {
  clearTimeout(scope.session.timer)
  scope.session.timer = setTimeout(() => {
    const prefix = scope.session.prefix
    const keys = scope.session.sequence
    clearPrefix(scope)
    if (!prefix) return
    try {
      if (prefix.exact) scope.engine.runMapping(scope, prefix.exact, prefix.buffer)
      else replay(scope, keys, prefix.buffer)
    } catch (error) {
      scope.engine.cancel(scope, prefix.buffer)
      scope.engine.report(scope, error)
    }
  }, scope.vim.opt.timeoutlen)
  scope.session.timer.unref()
}

export function flushPrefix(scope: VimTarget): void {
  const keys = scope.session.sequence
  const buffer = scope.view.buffer
  clearPrefix(scope)
  if (!buffer.signal.aborted && scope.state.mode.get() === "insert" && keys.length)
    replay(scope, keys, buffer)
}

export function clearPrefix(scope: VimTarget): void {
  clearTimeout(scope.session.timer)
  scope.session.timer = undefined
  scope.session.sequence = []
  scope.session.prefix = undefined
}

export function replay(scope: VimTarget, keys: readonly string[], buffer: TextBuffer): void {
  if (scope.state.mode.get() === "insert") {
    for (const key of keys)
      if ([...graphemes.segment(key)].length === 1) buffer.insert(key, "typing")
  } else {
    scope.session.count = ""
    scope.session.operator = undefined
    scope.session.selectedRegister = undefined
    if (scope.state.mode.get() === "operator") scope.state.mode.set("normal")
  }
}

export function feed(scope: VimTarget, keys: string, buffer: TextBuffer, remap: boolean): void {
  if (++scope.session.feedDepth > 100) {
    scope.session.feedDepth--
    throw new Error("Recursive Vim mapping limit exceeded")
  }
  try {
    for (const token of vimKeys(keys).flatMap((key) =>
      key === "<leader>" ? vimKeys(scope.vim.opt.leader) : [key]
    )) {
      if (
        !handleToken(scope, token, buffer, !remap) &&
        scope.state.mode.get() === "insert" &&
        [...graphemes.segment(token)].length === 1
      )
        buffer.insert(token, "typing")
    }
  } finally {
    scope.session.feedDepth--
  }
}
