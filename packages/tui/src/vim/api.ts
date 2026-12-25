import type { BufferPosition, TextBuffer } from "../input/buffer.ts"
import type { BufferFragment } from "../input/document.ts"
import type { BufferView } from "../input/view.ts"
import type { VimTarget } from "./core/state.ts"
import type {
  VimMode,
  VimMotionResult,
  VimOperator,
  VimRange,
  VimMapping,
  VimPutOptions,
} from "./types.ts"
import type { Vim } from "./vim.ts"

import {
  insertNewline,
  insertTab,
  prepareOpenLine,
  prepareAttachment,
  preparePaste,
  readClipboard,
  pasteText,
} from "../input/edit.ts"
import { replaceCharacters } from "./editing/change.ts"

function invocation(scope: VimTarget) {
  return (
    scope.session.command ?? {
      ctx: scope.engine.context(scope, scope.view.buffer, 1, false),
      input: { count: 1, explicit: false },
      map: { id: 0, keys: "", mapping: () => undefined, mode: "normal" as const, remap: false },
    }
  )
}

/** Explicit buffer/view operations. A callback's API is bound to its command lifetime. */
export interface VimApi {
  /** Start a new undo step without leaving Insert mode or resetting the insertion recipe. */
  breakUndo: (view: BufferView) => void
  cancel: (view: BufferView) => void
  getCursor: (buffer: TextBuffer) => BufferPosition
  getMode: (view: BufferView) => VimMode
  getRegister: (name?: string) => ReturnType<Vim["getRegister"]>
  getSelection: (buffer: TextBuffer) => TextBuffer["selection"]
  getchar: (view: BufferView, opts?: { newline?: boolean }) => Promise<string | undefined>
  insert: (buffer: TextBuffer, text: string) => void
  insertFragment: (buffer: TextBuffer, fragment: BufferFragment) => void
  insertNewline: typeof insertNewline
  insertTab: typeof insertTab
  move: (
    view: BufferView,
    position: BufferPosition,
    opts?: Omit<VimMotionResult, "position">
  ) => void
  moveLines: (view: BufferView, delta: number) => boolean
  operator: (view: BufferView, operator: VimOperator, motion?: Exclude<VimMapping, string>) => void
  pasteText: typeof pasteText
  prepareAttachment: typeof prepareAttachment
  prepareOpenLine: typeof prepareOpenLine
  preparePaste: typeof preparePaste
  put: (view: BufferView, options?: boolean | VimPutOptions) => void
  readClipboard: typeof readClipboard
  repeat: (view: BufferView) => void
  replace: (view: BufferView, character: string) => void
  restoreSelection: (view: BufferView) => void
  select: (view: BufferView, range: VimRange) => void
  setMode: (
    view: BufferView,
    mode: "normal" | "visual" | "insert",
    opts?: {
      position?: BufferPosition
      linewise?: boolean
      insert?: { position: BufferPosition; text: string }
    }
  ) => void
  swapSelection: (view: BufferView) => void
  transaction: <T>(buffer: TextBuffer, fn: () => T) => T
}

/** Instance-linked facade; operations always name their buffer or view explicitly. */
export function createVimApi(vim: Vim, target: (view: BufferView) => VimTarget): VimApi {
  const active = (view: BufferView) => {
    const scope = target(view)
    if (scope.session.command?.controller.signal.aborted) return
    return scope
  }
  return {
    breakUndo(view: BufferView): void {
      const scope = active(view)
      if (!scope) return
      scope.engine.breakUndo(scope)
    },
    cancel(view: BufferView): void {
      const scope = active(view)
      if (!scope) return
      if (scope.session.command) scope.session.command.operated = true
      scope.engine.cancel(scope, view.buffer)
    },
    getCursor: (buffer: TextBuffer): BufferPosition => buffer.positionAt(buffer.cursor),
    getMode: (view: BufferView): VimMode => target(view).state.mode.get(),
    getRegister: (name = '"') => vim.getRegister(name),
    getSelection: (buffer: TextBuffer) => buffer.selection,
    getchar(view: BufferView, opts: { newline?: boolean } = {}): Promise<string | undefined> {
      const scope = active(view)
      const command = scope?.session.command
      if (!scope || !command)
        return Promise.reject(new Error("getchar requires an active Vim command"))
      if (command.replayAnswers) {
        command.suspended = true
        return Promise.resolve(command.replayAnswers.shift())
      }
      if (command.waiting) return Promise.reject(new Error("A character is already being awaited"))
      command.suspended = true
      return new Promise((resolve) => {
        command.waiting = { newline: opts.newline ?? false, resolve }
      })
    },
    insert: (buffer: TextBuffer, text: string) => buffer.insert(text),
    insertFragment: (buffer: TextBuffer, fragment: BufferFragment) =>
      buffer.insertFragment(fragment),
    insertNewline,
    insertTab,
    move(
      view: BufferView,
      position: BufferPosition,
      opts: Omit<VimMotionResult, "position"> = {}
    ): void {
      const scope = active(view)
      if (!scope) return
      const at = view.buffer.offsetAt(position)
      if (view.buffer.snap(at) !== at) throw new Error("Vim motion splits a grapheme")
      const command = scope.session.command
      if (command)
        command.motion = { column: opts.column, inclusive: opts.inclusive, linewise: opts.linewise }
      if (scope.state.mode.get() === "visual") scope.engine.extendSelection(scope, view.buffer, at)
      else view.buffer.cursor = at
      view.preferredColumn = opts.column
    },
    moveLines(view: BufferView, delta: number): boolean {
      const scope = active(view)
      if (!scope) return false
      if (scope.session.command) scope.session.command.operated = true
      const moved = scope.engine.moveLines(scope, delta)
      scope.session.selectedRegister = undefined
      return moved
    },
    operator(view: BufferView, operator: VimOperator, motion?: Exclude<VimMapping, string>): void {
      const scope = active(view)
      if (!scope) return
      const command = scope.session.command
      if (!command) throw new Error("An operator requires an active Vim command")
      command.operated = true
      scope.engine.startOperator(scope, operator, command)
      if (motion && scope.session.operator)
        scope.engine.runMapping(
          scope,
          {
            id: 0,
            keys: "",
            mapping: motion,
            mode: "operator",
            remap: false,
          },
          view.buffer
        )
    },
    pasteText,
    prepareAttachment,
    prepareOpenLine,
    preparePaste,
    put(view: BufferView, options: boolean | VimPutOptions = true): void {
      const scope = active(view)
      if (!scope) return
      if (scope.session.command) scope.session.command.operated = true
      const ctx = scope.session.command?.ctx ?? scope.engine.context(scope, view.buffer, 1, false)
      scope.engine.paste(
        scope,
        ctx,
        scope.engine.registerName(scope),
        typeof options === "boolean" ? { following: options } : options
      )
      scope.session.selectedRegister = undefined
    },
    readClipboard,
    repeat(view: BufferView): void {
      const scope = active(view)
      if (!scope) return
      if (scope.session.command) scope.session.command.operated = true
      scope.engine.repeatChange(
        scope,
        scope.session.command?.ctx ?? scope.engine.context(scope, view.buffer, 1, false)
      )
      scope.session.selectedRegister = undefined
    },
    replace(view: BufferView, character: string): void {
      const scope = active(view)
      if (!scope) return
      if (scope.session.command) scope.session.command.operated = true
      const ctx = scope.session.command?.ctx ?? scope.engine.context(scope, view.buffer, 1, false)
      scope.engine.rememberVisual(scope, view.buffer)
      const selection = scope.engine.visualTarget(scope, ctx)
      const change = replaceCharacters(ctx, character, scope.state.visualAnchor)
      if (change)
        scope.shared.changes.last =
          selection?.kind === "visual-program" ? { ...change, program: selection } : change
      scope.engine.cancel(scope, view.buffer)
    },
    restoreSelection(view: BufferView): void {
      const scope = active(view)
      if (!scope) return
      if (scope.session.command) scope.session.command.operated = true
      scope.engine.visualAction(scope, "restore", invocation(scope))
    },
    select(view: BufferView, range: VimRange): void {
      const scope = active(view)
      if (!scope) return
      const offset = scope.engine.offsetRange(scope, view.buffer, range)
      if (scope.session.command) scope.session.command.range = offset
      if (scope.session.operator)
        view.buffer.select(offset.start, offset.end, view.buffer.before(offset.end))
      else scope.engine.select(scope, view.buffer, offset)
    },
    setMode(
      view: BufferView,
      mode: "normal" | "visual" | "insert",
      opts: {
        position?: BufferPosition
        linewise?: boolean
        insert?: { position: BufferPosition; text: string }
      } = {}
    ): void {
      const scope = active(view)
      if (!scope) return
      const command = scope.session.command
      if (command) command.operated = true
      scope.engine.setMode(scope, { mode, ...opts }, invocation(scope))
    },
    swapSelection(view: BufferView): void {
      const scope = active(view)
      if (!scope) return
      if (scope.session.command) scope.session.command.operated = true
      scope.engine.visualAction(scope, "swap", invocation(scope))
    },
    transaction: <T>(buffer: TextBuffer, fn: () => T): T => buffer.transaction(fn),
  }
}

/** A mapping retains its own lifetime even when focus starts another command. */
export function commandApi(api: VimApi, alive: () => boolean, applied: () => void): VimApi {
  return new Proxy(api, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown
      if (typeof value !== "function") return value
      return (...args: unknown[]) => {
        if (!alive()) throw new DOMException("Vim command cancelled", "AbortError")
        const result: unknown = Reflect.apply(value, target, args)
        applied()
        return result
      }
    },
  })
}
