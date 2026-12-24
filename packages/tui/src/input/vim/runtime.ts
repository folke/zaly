import type { Emitter } from "@zaly/shared"
import type { TextBuffer, BufferFragment } from "../buffer.ts"
import type { RoutedKey } from "../router.ts"
import type { BufferView } from "../view.ts"
import type {
  VimChanges,
  ChangeTarget,
  InsertChange,
  OperatorChange,
  VisualExtent,
} from "./change.ts"
import type { VimRegister, VimRegisters } from "./registers.ts"
import type {
  VimContext,
  VimOptions,
  VimMap,
  VimMode,
  VimMotionResult,
  VimOperator,
  VimRange,
  VimResult,
} from "./types.ts"
import type { Vim } from "./vim.ts"
import type { VisualSelection } from "./visual.ts"

import { signal } from "../../core/reactive.ts"
import { graphemes } from "../buffer.ts"
import { defaultInputController } from "../controller.ts"
import {
  documentText,
  fragmentLength,
  joinFragments,
  sliceFragment,
  textFragment,
} from "../document.ts"
import {
  replaceCharacters,
  insertionEdit,
  applyInsertion,
  moveUnits,
  visualExtent,
} from "./change.ts"
import { lineRange, normalPosition } from "./defaults.ts"
import { vimKey, vimKeys } from "./keys.ts"
import { adjustVisualRows, visualOffset, visualPoint } from "./visual.ts"

type OffsetRange = { start: number; end: number; linewise?: boolean; finalEmpty?: boolean }
type Find = { character: string; direction: 1 | -1; till: boolean }
type CommandInput = { count: number; explicit: boolean; target?: ChangeTarget }
/** Character-find memory is shared by views of one Vim instance. */
export type VimFindState = { last?: Find }
type ClipboardPutBatch = {
  buffer: TextBuffer
  generation: number
  revision: number
  snapshot: ReturnType<TextBuffer["snapshot"]>
  tail: Promise<void>
}
const MAX_COUNT = 1_000_000
function validMode(mode: unknown): mode is "normal" | "insert" | "visual" {
  return mode === "normal" || mode === "insert" || mode === "visual"
}

/** Per-view key stream and editing state, driven by a owning Vim instance. */
export class VimRuntime {
  readonly vim: Vim
  readonly #registers: VimRegisters
  readonly #findState: VimFindState
  readonly #changes: VimChanges
  #target?: {
    command: "f" | "F" | "t" | "T" | "replace"
    map: VimMap
    ctx: VimContext
    input: CommandInput
    revision: number
  }
  readonly #onError?: VimOptions["onError"]
  readonly #track: (pending: Promise<void>) => void
  readonly #pendingOperations = new Set<Promise<void>>()
  readonly #mode = signal<VimMode>("insert")
  #generation = 0
  #putBatch?: ClipboardPutBatch
  #awaitingRegister = false
  #selectedRegister?: string
  #operator?: {
    apply: VimOperator
    origin: VimMap["mapping"]
    keys: readonly string[]
    notation: string
    desc?: string
    count: number
    anchor: number
    lines: TextBuffer["lines"]
    explicitCount: boolean
  }
  #count = ""
  #sequence: string[] = []
  #prefix?: { exact?: VimMap; builtin: boolean; buffer: TextBuffer }
  #timer?: ReturnType<typeof setTimeout>
  #visualAnchor?: number
  #visualAnchorByte?: number
  #visualLine = false
  #visualHistory?: { value: VisualSelection; lines: TextBuffer["lines"]; text: string }
  readonly #visualSnapshots = new WeakMap<TextBuffer["lines"], VisualSelection>()
  #visualProgram?: {
    entry: Exclude<VimMap["mapping"], string>
    steps: { target: ChangeTarget; count: number; explicit: boolean }[]
  }
  readonly #view: BufferView
  #endInsert?: () => void
  #insertion?: {
    recipe: InsertChange | OperatorChange
    before: ReturnType<TextBuffer["snapshot"]>
    anchor: number
    modified: boolean
  }
  #replaying = false
  #feedDepth = 0

  constructor(
    vim: Vim,
    view: BufferView,
    registers: VimRegisters,
    opts: {
      events: Emitter<{ change: Record<string, never> }>
      find: VimFindState
      changes: VimChanges
      initialMode: "normal" | "insert"
      onError?: VimOptions["onError"]
      track: (pending: Promise<void>) => void
    }
  ) {
    this.vim = vim
    this.#view = view
    this.#mode.set(opts.initialMode)
    this.#registers = registers
    this.#findState = opts.find
    this.#changes = opts.changes
    this.#onError = opts.onError
    this.#track = opts.track
    const changed = () => {
      this.#generation++
      if (this.#target) {
        if (this.mode !== "visual") this.#cancel(this.#view.buffer)
        this.#selectedRegister = undefined
      }
      this.#target = undefined
      this.#flushPrefix()
    }
    opts.events.on("change", changed, { signal: view.signal })
  }
  get mode(): VimMode {
    return this.#mode.get()
  }
  get operator(): Readonly<{ keys: string; desc?: string }> | undefined {
    if (this.mode !== "operator" || !this.#operator) return undefined
    return { desc: this.#operator.desc, keys: this.#operator.notation }
  }
  get cursorStyle(): "block" | "bar" {
    return this.mode === "insert" ? "bar" : "block"
  }

  /** Deactivate commands/IO and finish undo groups while retaining this view's editing mode. */
  deactivate(): void {
    this.#generation++
    this.#target = undefined
    this.#flushPrefix()
    this.#finishInsertion()
    this.#endInsert?.()
    this.#endInsert = undefined
    this.#operator = undefined
    this.#count = ""
    this.#awaitingRegister = false
    this.#selectedRegister = undefined
    if (this.mode === "operator") this.#mode.set("normal")
    this.#view.buffer.breakUndoGroup()
  }
  capture(key: RoutedKey): void {
    const buffer = this.#view.buffer
    const repeatPut =
      this.#pendingOperations.size > 0 &&
      this.#mode.get() === "normal" &&
      !this.#operator &&
      !this.#target &&
      !this.#sequence.length &&
      !this.#count &&
      !this.#awaitingRegister &&
      !this.#selectedRegister &&
      !key.ctrl &&
      !key.alt &&
      !key.meta &&
      (key.text === "p" || key.text === "P")
    if (!repeatPut) this.#generation++
    if (this.#operator && this.#operator.lines !== buffer.lines) {
      this.#cancel(buffer)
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
      !this.#target && literal && literal !== pattern
        ? this.vim.resolve([...this.#sequence, pattern], this.mode, this.#prefix?.builtin ?? false)
        : undefined
    const token = match?.exact || match?.prefix ? pattern : (literal ?? pattern)
    if (this.#token(token, buffer, false)) key.stop()
  }
  key(key: RoutedKey): void {
    if (this.#mode.get() === "insert") defaultInputController.key(key, this.#view)
    else if (!key.ctrl && !key.alt && !key.meta && key.text !== undefined) key.stop()
  }
  #token(token: string, buffer: TextBuffer, builtin: boolean): boolean {
    this.#syncVisualHistory(buffer)
    if (this.#target) {
      const pending = this.#target
      this.#target = undefined
      let character = token === "tab" || token === "ctrl-i" ? "\t" : token
      if (pending.command === "replace" && ["enter", "ctrl-m", "ctrl-j"].includes(token))
        character = "\n"
      if (buffer.revision !== pending.revision || [...graphemes.segment(character)].length !== 1) {
        if (this.mode !== "visual") this.#cancel(buffer)
        return true
      }
      if (pending.command === "replace") {
        this.#rememberVisual(buffer)
        const target = this.#visualTarget(pending.ctx)
        const change = replaceCharacters(pending.ctx, character, this.#visualAnchor)
        if (change) {
          this.#changes.last =
            target?.kind === "visual-program" ? { ...change, program: target } : change
        }
        this.#cancel(buffer)
        return true
      }
      const find: Find = {
        character,
        direction: pending.command === "f" || pending.command === "t" ? 1 : -1,
        till: pending.command === "t" || pending.command === "T",
      }
      this.#findState.last = find
      this.#result(this.#findCharacter(pending.ctx, find, false), pending.map, pending.ctx, {
        ...pending.input,
        target: { kind: "find", ...find, repeat: false },
      })
      return true
    }
    if (this.#mode.get() !== "insert" && this.#mode.get() !== "visual") {
      const position = normalPosition(buffer, buffer.cursor)
      if (buffer.cursor !== position || buffer.selection) buffer.cursor = position
    }
    if (this.#mode.get() === "insert") {
      this.#endInsert ??= buffer.beginUndoGroup()
      this.#startInsertion({ count: 1, kind: "insert" }, buffer, false)
    }
    if (this.#mode.get() !== "insert" && !this.#sequence.length) {
      if (this.#awaitingRegister) {
        this.#awaitingRegister = false
        if (/^[a-z+_"]$/.test(token)) this.#selectedRegister = token
        else this.#cancel(buffer)
        return true
      }
      if (token === '"' && !this.#operator) {
        this.#awaitingRegister = true
        return true
      }
      if (/^[0-9]$/.test(token) && (token !== "0" || this.#count)) {
        this.#count = String(Math.min(MAX_COUNT, Number(this.#count + token)))
        return true
      }
    }
    const old = this.#sequence
    const fallback = this.#prefix
    const sequence = [...old, token]
    const operator = this.#operator
    if (operator && sequence.every((key, index) => operator.keys[index] === key)) {
      if (sequence.length === operator.keys.length) {
        const count = Math.min(MAX_COUNT, Number(this.#count || "1") * operator.count)
        const ctx = this.#context(buffer, count, !!this.#count || operator.explicitCount)
        this.#clearPrefix()
        this.#apply(operator.apply, lineRange(buffer.text, operator.anchor, count), ctx, {
          kind: "lines",
        })
      } else {
        this.#sequence = sequence
        this.#prefix = { buffer, builtin }
      }
      return true
    }
    const lookupBuiltin = this.#prefix?.builtin ?? builtin
    const match = this.vim.resolve(sequence, this.#mode.get(), lookupBuiltin)
    if (match.prefix) {
      this.#sequence = sequence
      this.#prefix = { buffer, builtin: lookupBuiltin, exact: match.exact }
      clearTimeout(this.#timer)
      this.#timer = undefined
      if (match.timeout || this.#mode.get() === "insert") this.#armTimer()
      return true
    }
    this.#clearPrefix()
    if (match.exact) {
      this.#run(match.exact, buffer)
      return true
    }
    if (old.length) {
      if (fallback?.exact) this.#run(fallback.exact, buffer)
      else this.#replay(old, buffer)
      return this.#token(token, buffer, builtin) || this.#mode.get() !== "insert"
    }
    if (
      (token === "esc" || token === "ctrl-[") &&
      (this.#operator || this.#count || this.#selectedRegister)
    ) {
      this.#cancel(buffer)
      return true
    }
    if (this.#operator) {
      this.#cancel(buffer)
      return true
    }
    this.#count = ""
    this.#selectedRegister = undefined
    return (
      this.#mode.get() !== "insert" &&
      ([...graphemes.segment(token)].length === 1 ||
        [
          "tab",
          "delete",
          "ctrl-w",
          "ctrl-v",
          "alt-v",
          "shift-enter",
          "alt-enter",
          "ctrl-j",
        ].includes(token))
    )
  }
  #armTimer(): void {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      const prefix = this.#prefix
      const keys = this.#sequence
      this.#clearPrefix()
      if (!prefix) return
      try {
        if (prefix.exact) this.#run(prefix.exact, prefix.buffer)
        else this.#replay(keys, prefix.buffer)
      } catch (error) {
        this.#cancel(prefix.buffer)
        this.#report(error)
      }
    }, this.vim.opts.timeoutlen)
    this.#timer.unref()
  }
  #flushPrefix(): void {
    const keys = this.#sequence
    const buffer = this.#view.buffer
    this.#clearPrefix()
    if (!buffer.signal.aborted && this.#mode.get() === "insert" && keys.length)
      this.#replay(keys, buffer)
  }
  #clearPrefix(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#sequence = []
    this.#prefix = undefined
  }
  #replay(keys: readonly string[], buffer: TextBuffer): void {
    if (this.#mode.get() === "insert") {
      for (const key of keys)
        if ([...graphemes.segment(key)].length === 1) buffer.insert(key, "typing")
    } else {
      this.#count = ""
      this.#operator = undefined
      this.#selectedRegister = undefined
      if (this.#mode.get() === "operator") this.#mode.set("normal")
    }
  }
  #feed(keys: string, buffer: TextBuffer, remap: boolean): void {
    if (++this.#feedDepth > 100) {
      this.#feedDepth--
      throw new Error("Recursive Vim mapping limit exceeded")
    }
    try {
      for (const token of vimKeys(keys).flatMap((key) =>
        key === "<leader>" ? vimKeys(this.vim.opts.leader) : [key]
      )) {
        if (
          !this.#token(token, buffer, !remap) &&
          this.#mode.get() === "insert" &&
          [...graphemes.segment(token)].length === 1
        )
          buffer.insert(token, "typing")
      }
    } finally {
      this.#feedDepth--
    }
  }
  #run(map: VimMap, buffer: TextBuffer): void {
    const explicit = this.#count !== ""
    const count = Number(this.#count || "1")
    this.#count = ""
    if (typeof map.mapping === "string") {
      this.#count = explicit ? String(count) : ""
      this.#feed(map.mapping, buffer, map.remap)
      return
    }
    const ctx = this.#context(
      buffer,
      Math.min(MAX_COUNT, count * (this.#operator?.count ?? 1)),
      explicit || !!this.#operator?.explicitCount
    )
    try {
      const generation = this.#generation
      const revision = buffer.revision
      const before = buffer.lines
      const last = this.#changes.last
      const history = buffer.saveHistory()
      const undo = history.undo.length
      const redo = history.redo.length
      const complete = (value: VimResult) => {
        this.#result(value, map, ctx, { count, explicit })
        if (
          buffer.lines !== before &&
          this.#changes.last === last &&
          !this.#insertion &&
          !this.#replaying
        ) {
          const after = buffer.saveHistory()
          const historyMove = after.undo.length < undo || (redo > 0 && after.redo.length < redo)
          if (!historyMove) this.#changes.last = undefined
        }
      }
      const result = map.mapping(ctx)
      if (result instanceof Promise) {
        const pending = result
          .then((value) => {
            if (generation === this.#generation && buffer.revision === revision) complete(value)
          })
          .catch((error: unknown) => {
            if (generation === this.#generation) this.#cancel(buffer)
            this.#report(error)
          })
          .finally(() => this.#pendingOperations.delete(pending))
        this.#pendingOperations.add(pending)
        this.#track(pending)
      } else complete(result)
    } catch (error) {
      this.#cancel(buffer)
      throw error
    }
  }
  #context(buffer: TextBuffer, count: number, explicitCount: boolean): VimContext {
    const anchor = this.mode === "visual" ? this.#visualAnchor : undefined
    return {
      anchor: anchor === undefined ? undefined : buffer.positionAt(Math.min(anchor, buffer.length)),
      buf: buffer,
      column: this.#view.preferredColumn,
      count,
      cursor: buffer.positionAt(buffer.cursor),
      explicitCount,
      linewise: this.#visualLine,
      mode: this.#mode.get(),
      offset: buffer.cursor,
      operator: this.#operator?.apply,
      view: this.#view,
      yank: (value) => this.#registers.write(this.#registerName(), value),
    }
  }
  #result(result: VimResult, map: VimMap, ctx: VimContext, input: CommandInput): void {
    const buffer = ctx.buf
    const { count, explicit } = input
    if (typeof result === "string") {
      this.#count = explicit ? String(count) : ""
      this.#feed(result, buffer, map.remap)
      return
    }
    if (result === undefined) {
      if (this.#operator) this.#cancel(buffer)
      this.#selectedRegister = undefined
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
    if ("visual" in result) {
      if (result.visual === "swap") {
        if (this.mode === "visual") {
          const anchor = this.#visualAnchor ?? buffer.cursor
          this.#visualAnchor = buffer.cursor
          this.#visualAnchorByte = undefined
          this.#extendSelection(buffer, anchor)
          if (!this.#replaying)
            this.#visualProgram?.steps.push({
              count: ctx.count,
              explicit: ctx.explicitCount,
              target: this.#mappedTarget(map),
            })
        }
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extension results.
      } else if (result.visual === "restore") {
        const previous = this.#visualHistory?.value
        if (previous) {
          if (this.mode === "visual") this.#rememberVisual(buffer)
          this.#visualAnchor = visualOffset(buffer, previous.anchor)
          this.#visualAnchorByte = previous.anchor.byte
          this.#visualLine = previous.linewise
          this.#visualProgram = undefined
          this.#mode.set("visual")
          this.#extendSelection(buffer, visualOffset(buffer, previous.head))
        }
      } else throw new Error("Invalid Vim Visual action")
      this.#selectedRegister = undefined
      return
    }
    if ("repeat" in result) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extensions.
      if (result.repeat !== "change") throw new Error("Invalid Vim change repeat")
      void this.#repeat(ctx)
      return
    }
    if ("replace" in result) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate results from JavaScript extensions.
      if (result.replace !== "character") throw new Error("Invalid Vim replacement")
      if (this.#operator) this.#cancel(buffer)
      else this.#target = { command: "replace", ctx, input, map, revision: buffer.revision }
      return
    }
    if ("find" in result) {
      if (result.find === "next" || result.find === "previous") {
        const last = this.#findState.last
        const find = last && {
          ...last,
          direction: (result.find === "previous" ? -last.direction : last.direction) as 1 | -1,
        }
        this.#result(find ? this.#findCharacter(ctx, find, true) : undefined, map, ctx, {
          ...input,
          target: { kind: "find-repeat", reverse: result.find === "previous" },
        })
      } else if (["f", "F", "t", "T"].includes(result.find)) {
        this.#target = { command: result.find, ctx, input, map, revision: buffer.revision }
      } else throw new Error("Invalid Vim character find")
      return
    }
    if ("operator" in result) {
      if (typeof result.operator !== "function") throw new Error("Invalid Vim operator")
      if (this.#mode.get() === "visual") {
        const selection = buffer.selection
        if (selection)
          this.#apply(
            result.operator,
            {
              end: Math.max(selection.anchor, selection.head),
              finalEmpty:
                this.#visualLine &&
                buffer.text.endsWith("\n") &&
                Math.max(this.#visualAnchor ?? buffer.cursor, buffer.cursor) === buffer.length,
              linewise: this.#visualLine,
              start: Math.min(selection.anchor, selection.head),
            },
            ctx,
            this.#visualTarget(ctx)
          )
      } else if (this.#operator) {
        if (this.#operator.origin === map.mapping)
          this.#apply(
            this.#operator.apply,
            lineRange(buffer.text, this.#operator.anchor, ctx.count),
            ctx,
            { kind: "lines" }
          )
        else this.#cancel(buffer)
      } else {
        this.#operator = {
          anchor: buffer.cursor,
          apply: result.operator,
          count,
          desc: map.desc,
          explicitCount: explicit,
          keys: vimKeys(map.keys).flatMap((key) =>
            key === "<leader>" ? vimKeys(this.vim.opts.leader) : [key]
          ),
          lines: buffer.lines,
          notation: map.keys,
          origin: map.mapping,
        }
        this.#mode.set("operator")
      }
    } else if ("range" in result) {
      const range = this.#offsetRange(buffer, result.range)
      if (this.#operator)
        this.#apply(this.#operator.apply, range, ctx, input.target ?? this.#mappedTarget(map))
      else {
        if (this.#mode.get() === "visual" && !this.#replaying)
          this.#visualProgram?.steps.push({
            count: ctx.count,
            explicit: ctx.explicitCount,
            target: this.#mappedTarget(map),
          })
        this.#select(
          buffer,
          range,
          this.#mode.get() === "visual" &&
            !!buffer.selection &&
            buffer.selection.anchor > buffer.selection.head,
          ctx
        )
      }
    } else if ("mode" in result) {
      if (!validMode(result.mode)) throw new Error("Invalid Vim mode transition")
      if (result.mode === "visual") {
        if (this.#mode.get() === "visual" && this.#visualLine === !!result.linewise)
          this.#cancel(buffer)
        else {
          if (
            this.#mode.get() !== "visual" &&
            typeof map.mapping === "function" &&
            !this.#replaying
          )
            this.#visualProgram = { entry: map.mapping, steps: [] }
          this.#visualLine = result.linewise ?? false
          this.#visualAnchor ??= buffer.cursor
          this.#mode.set("visual")
          this.#extendSelection(buffer, buffer.cursor)
        }
      } else if (result.mode === "insert") {
        this.#resetColumn()
        this.#endInsert ??= buffer.beginUndoGroup()
        if (result.insert) {
          const at = buffer.offsetAt(result.insert.position)
          buffer.replaceRange(at, at, result.insert.text)
        }
        if (result.position) buffer.cursor = buffer.offsetAt(result.position)
        this.#mode.set("insert")
        this.#startInsertion(
          {
            above: !!result.insert && result.position?.line === ctx.cursor.line,
            count,
            entry: typeof map.mapping === "function" ? map.mapping : undefined,
            kind: "insert",
            separate: !!result.insert,
          },
          buffer,
          !!result.insert?.text
        )
      } else {
        if (this.#mode.get() === "insert") {
          this.#finishInsertion()
          this.#endInsert?.()
          this.#endInsert = undefined
          if (buffer.positionAt(buffer.cursor).column > 0)
            buffer.cursor = buffer.before(buffer.cursor)
        }
        this.#cancel(buffer)
      }
    } else if ("put" in result) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extension results.
      if (result.put !== "before" && result.put !== "after") throw new Error("Invalid Vim put")
      this.#paste(ctx, result.put === "after", this.#registerName())
    } else if ("position" in result) {
      const position = buffer.offsetAt(result.position)
      if (buffer.snap(position) !== position) throw new Error("Vim motion splits a grapheme")
      this.#view.preferredColumn = result.column
      if (this.#operator) {
        const start = Math.min(this.#operator.anchor, position)
        const end = Math.max(this.#operator.anchor, position)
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
          const first =
            line.start + (buffer.text.slice(line.start).match(/^[ \t]*/)?.[0].length ?? 0)
          range =
            start <= first ? { end, linewise: true, start: line.start } : { end: end - 1, start }
        } else {
          range = {
            end: result.inclusive && buffer.text[end] !== "\n" ? buffer.after(end) : end,
            start,
          }
        }
        this.#apply(
          this.#operator.apply,
          range,
          !result.inclusive && range.start === range.end ? { ...ctx, yank() {} } : ctx,
          input.target ?? this.#mappedTarget(map)
        )
      } else if (this.#mode.get() === "visual") {
        if (!this.#replaying)
          this.#visualProgram?.steps.push({
            count: ctx.count,
            explicit: ctx.explicitCount,
            target: input.target ?? this.#mappedTarget(map),
          })
        this.#extendSelection(buffer, buffer.snap(position))
      } else buffer.cursor = normalPosition(buffer, position)
    }
    if (this.#mode.get() !== "operator") this.#selectedRegister = undefined
  }
  #offsetRange(buffer: TextBuffer, range: VimRange): OffsetRange {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extension ranges.
    if (!range || typeof range !== "object") throw new Error("Invalid Vim range")
    const start = buffer.offsetAt(range.start)
    const end = buffer.offsetAt(range.end)
    if (end < start || buffer.snap(start) !== start || buffer.snap(end) !== end)
      throw new Error("Invalid Vim range")
    if (
      range.finalEmpty &&
      (!range.linewise || end !== buffer.length || !buffer.text.endsWith("\n"))
    )
      throw new Error("Invalid Vim final empty line")
    return { end, finalEmpty: range.finalEmpty, linewise: range.linewise, start }
  }
  #apply(operator: VimOperator, range: OffsetRange, ctx: VimContext, target?: ChangeTarget): void {
    const buffer = ctx.buf
    this.#rememberVisual(buffer)
    if (this.mode === "visual") {
      let cursor = range.start
      if (range.linewise) {
        const end = buffer.text.indexOf("\n", range.start)
        cursor = Math.min(
          end === -1 ? buffer.length : end,
          range.start + (ctx.column ?? ctx.cursor.column)
        )
      }
      buffer.cursor = buffer.snap(cursor)
    }
    const before = buffer.lines
    const recipe: OperatorChange | undefined = target && {
      apply: operator,
      count: ctx.count,
      explicit: ctx.explicitCount,
      kind: "operator",
      register: this.#registerName(),
      target,
    }
    const end = buffer.beginUndoGroup()
    try {
      buffer.transaction(() => {
        const result = operator(
          {
            end: buffer.positionAt(range.end),
            finalEmpty: range.finalEmpty,
            linewise: range.linewise,
            start: buffer.positionAt(range.start),
          },
          { ...ctx, operator }
        )
        this.#operator = undefined
        this.#count = ""
        this.#clearPrefix()
        this.#resetColumn()
        if (result?.mode === "visual") {
          end()
          this.#select(buffer, range)
        } else {
          this.#visualAnchor = undefined
          this.#visualAnchorByte = undefined
          this.#visualLine = false
          buffer.state.selection = undefined
          this.#mode.set(result?.mode ?? "normal")
          if (result?.position) buffer.cursor = buffer.offsetAt(result.position)
          if (this.#mode.get() === "insert") {
            this.#endInsert = end
            if (recipe) this.#startInsertion(recipe, buffer, buffer.lines !== before)
          } else {
            if (recipe && buffer.lines !== before && !this.#replaying) this.#changes.last = recipe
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
  #resetColumn(): void {
    this.#view.resetColumn()
  }
  #registerName(): string {
    return this.#selectedRegister && this.#selectedRegister !== '"'
      ? this.#selectedRegister
      : this.#registers.defaultName()
  }
  #report(error: unknown): void {
    if (this.#onError) this.#onError(error)
    else {
      // oxlint-disable-next-line no-console -- Standalone controllers have no host logger.
      console.error("Vim mapping failed:", error)
    }
  }
  #select(buffer: TextBuffer, range: OffsetRange, backward = false, ctx?: VimContext): void {
    const column = ctx?.column ?? 0
    const anchorColumn = ctx?.anchor?.column ?? 0
    this.#mode.set("visual")
    this.#visualLine = range.linewise ?? false
    let end = range.start
    if (range.finalEmpty) end = range.end
    else if (range.end > range.start) end = buffer.before(range.end)
    const line = lineRange(buffer.text, end)
    const lineEnd = line.end - Number(line.end > line.start && buffer.text[line.end - 1] === "\n")
    const last = normalPosition(
      buffer,
      range.linewise ? Math.min(line.start + (backward ? anchorColumn : column), lineEnd) : end
    )
    this.#visualAnchor = backward ? last : range.start
    this.#visualAnchorByte = undefined
    this.#extendSelection(buffer, backward ? range.start : last)
  }

  #extendSelection(buffer: TextBuffer, head: number): void {
    const anchor = this.#visualAnchor ?? head
    const low = Math.min(anchor, head)
    const high = Math.max(anchor, head)
    const start = this.#visualLine ? lineRange(buffer.text, low).start : low
    const end = this.#visualLine ? lineRange(buffer.text, high).end : buffer.after(high)
    const byteBackward =
      head === anchor &&
      this.#visualAnchorByte !== undefined &&
      visualPoint(buffer, head).byte < this.#visualAnchorByte
    if (head < anchor || byteBackward) buffer.select(end, start, head)
    else buffer.select(start, end, head)
    // Buffer ranges are half-open; the visual caret remains on the selected character.
  }

  #storeVisual(buffer: TextBuffer, value: VisualSelection): void {
    this.#visualHistory = { lines: buffer.lines, text: buffer.text, value }
    this.#visualSnapshots.set(buffer.lines, value)
  }
  #rememberVisual(buffer: TextBuffer): void {
    if (this.mode !== "visual" || !buffer.selection || this.#visualAnchor === undefined) return
    this.#storeVisual(buffer, {
      anchor: {
        ...visualPoint(buffer, this.#visualAnchor),
        ...(this.#visualAnchorByte !== undefined ? { byte: this.#visualAnchorByte } : {}),
      },
      head: visualPoint(buffer, buffer.cursor),
      linewise: this.#visualLine,
    })
  }
  #syncVisualHistory(buffer: TextBuffer): void {
    const history = this.#visualHistory
    if (!history || history.lines === buffer.lines) return
    this.#storeVisual(
      buffer,
      this.#visualSnapshots.get(buffer.lines) ??
        adjustVisualRows(history.value, history.text, buffer.text)
    )
  }

  #cancel(buffer: TextBuffer): void {
    this.#rememberVisual(buffer)
    this.#target = undefined
    this.#awaitingRegister = false
    this.#selectedRegister = undefined
    this.#operator = undefined
    this.#clearPrefix()
    this.#count = ""
    this.#resetColumn()
    this.#visualAnchor = undefined
    this.#visualAnchorByte = undefined
    this.#visualLine = false
    this.#visualProgram = undefined
    this.#mode.set("normal")
    buffer.cursor = normalPosition(buffer, buffer.cursor)
  }

  #findCharacter(ctx: VimContext, find: Find, repeat: boolean): VimMotionResult | undefined {
    const buffer = ctx.buf
    const line = lineRange(buffer.text, ctx.offset)
    let position = ctx.offset
    let remaining = ctx.count
    let skip = repeat && find.till && ctx.count === 1
    for (;;) {
      const next = find.direction === 1 ? buffer.after(position) : buffer.before(position)
      if (next === position || next < line.start || next >= line.end || buffer.text[next] === "\n")
        return
      position = next
      if (
        !skip &&
        !buffer.objectAt(position) &&
        buffer.text.slice(position, buffer.after(position)).startsWith(find.character) &&
        --remaining === 0
      ) {
        let target = position
        if (find.till)
          target = find.direction === 1 ? buffer.before(position) : buffer.after(position)
        return { inclusive: find.direction === 1, position: buffer.positionAt(target) }
      }
      skip = false
    }
  }

  #mappedTarget(map: VimMap): ChangeTarget {
    if (typeof map.mapping !== "function") throw new Error("A semantic motion needs a callback")
    return { apply: map.mapping, kind: "mapped" }
  }

  #startInsertion(
    recipe: InsertChange | OperatorChange,
    buffer: TextBuffer,
    modified: boolean
  ): void {
    if (this.#replaying || this.#insertion) return
    this.#insertion = { anchor: buffer.cursor, before: buffer.snapshot(), modified, recipe }
  }

  #finishInsertion(): void {
    const capture = this.#insertion
    this.#insertion = undefined
    if (!capture) return
    const buffer = this.#view.buffer
    const edit = insertionEdit(capture.before, buffer.snapshot(), capture.anchor)
    if (!edit && !capture.modified && buffer.lines === capture.before.lines) return
    if (edit) capture.recipe.insertion = edit
    if (capture.recipe.kind === "insert" && !buffer.signal.aborted) {
      const length = buffer.length
      const cursor = buffer.cursor
      for (let n = 1; n < capture.recipe.count; n++) {
        if (capture.recipe.separate && !this.#entryAgain(capture.recipe, buffer)) break
        if (edit) applyInsertion(buffer, edit)
      }
      if (capture.recipe.above) buffer.cursor = cursor + buffer.length - length
    }
    this.#changes.last = capture.recipe
  }

  #entryAgain(change: InsertChange, buffer: TextBuffer): boolean {
    if (!change.entry) return false
    const result = change.entry(this.#context(buffer, 1, false))
    if (
      !result ||
      typeof result !== "object" ||
      result instanceof Promise ||
      !("mode" in result) ||
      result.mode !== "insert"
    )
      return false
    if (result.insert) {
      const at = buffer.offsetAt(result.insert.position)
      buffer.replaceRange(at, at, result.insert.text)
    }
    if (result.position) buffer.cursor = buffer.offsetAt(result.position)
    return true
  }

  #visualTarget(
    ctx: VimContext
  ): Extract<ChangeTarget, { kind: "visual" | "visual-program" }> | undefined {
    const extent = visualExtent(ctx, this.#visualAnchor)
    if (!extent || !this.#visualProgram) return extent
    return {
      entry: this.#visualProgram.entry,
      extent,
      kind: "visual-program",
      steps: [...this.#visualProgram.steps],
    }
  }

  #selectExtent(extent: VisualExtent, ctx: VimContext, override?: number): void {
    const buffer = ctx.buf
    const row = ctx.cursor.line
    const rows =
      override !== undefined && (extent.linewise || extent.rows > 1) ? override : extent.rows
    const last = Math.min(buffer.lines.length - 1, row + rows - 1)
    const start = extent.linewise ? buffer.offsetAt({ column: 0, line: row }) : ctx.offset
    let end: number
    let finalEmpty = false
    if (extent.linewise) {
      end =
        last + 1 < buffer.lines.length
          ? buffer.offsetAt({ column: 0, line: last + 1 })
          : buffer.length
      finalEmpty = last === buffer.lines.length - 1 && buffer.text.endsWith("\n")
    } else {
      const from = rows === 1 ? start : buffer.offsetAt({ column: 0, line: last })
      const columns = rows === 1 && override !== undefined ? override : extent.columns
      const newline = buffer.text.indexOf("\n", from)
      const limit = newline === -1 ? buffer.length : newline
      end =
        row + rows - 1 >= buffer.lines.length
          ? buffer.length
          : Math.min(limit, moveUnits(buffer, from, columns))
    }
    this.#select(buffer, { end, finalEmpty, linewise: extent.linewise, start })
  }

  #repeatVisual(
    target: Extract<ChangeTarget, { kind: "visual-program" }>,
    ctx: VimContext,
    override: number | undefined,
    apply: () => void
  ): void {
    const buffer = ctx.buf
    this.#operator = undefined
    this.#mode.set("normal")
    const generation = this.#generation
    const map: VimMap = { id: 0, keys: "", mapping() {}, mode: "normal", remap: false }
    const execute = async () => {
      this.#replaying = true
      const end = buffer.beginUndoGroup()
      try {
        if (override !== undefined)
          this.#selectExtent(
            {
              ...target.extent,
              columns:
                target.extent.rows === 1 ? target.extent.columns * override : target.extent.columns,
              rows:
                target.extent.linewise || target.extent.rows > 1
                  ? target.extent.rows * override
                  : 1,
            },
            ctx
          )
        else {
          const result = target.entry(ctx)
          const revision = buffer.revision
          const value = result instanceof Promise ? await result : result
          if (generation !== this.#generation || revision !== buffer.revision) return
          this.#result(value, map, ctx, { count: 1, explicit: false })
        }
        for (const step of target.steps) {
          const current = this.#context(buffer, step.count, step.explicit)
          let result: VimResult
          if (step.target.kind === "mapped") {
            const value = step.target.apply(current)
            const revision = buffer.revision
            // Motion callbacks depend on the selection produced by the previous step.
            // oxlint-disable-next-line eslint/no-await-in-loop
            result = value instanceof Promise ? await value : value
            if (generation !== this.#generation || revision !== buffer.revision) return
          } else {
            const last = this.#findState.last
            const find =
              step.target.kind === "find"
                ? step.target
                : step.target.kind === "find-repeat" &&
                  last && {
                    ...last,
                    direction: (step.target.reverse ? -last.direction : last.direction) as 1 | -1,
                  }
            result = find
              ? this.#findCharacter(current, find, step.target.kind === "find-repeat")
              : undefined
          }
          this.#result(result, map, current, {
            count: step.count,
            explicit: step.explicit,
            target: step.target,
          })
        }
        this.#visualProgram = { entry: target.entry, steps: [...target.steps] }
        apply()
      } finally {
        end()
        this.#replaying = false
      }
    }
    const pending = execute()
      .catch((error: unknown) => {
        if (generation === this.#generation) this.#cancel(buffer)
        this.#report(error)
      })
      .finally(() => this.#pendingOperations.delete(pending))
    this.#pendingOperations.add(pending)
    this.#track(pending)
  }

  #repeat(ctx: VimContext): void {
    const change = this.#changes.last
    if (!change || this.#replaying) return
    const buffer = ctx.buf
    const override = ctx.explicitCount ? ctx.count : undefined
    let savedCount = change.kind === "replace" ? 1 : change.count
    if (change.kind === "replace" && change.target.kind === "characters")
      savedCount = change.target.count
    const count = override ?? savedCount
    const next = () =>
      this.#context(
        buffer,
        count,
        override !== undefined || (change.kind === "operator" && change.explicit)
      )
    let map: VimMap = { id: 0, keys: "", mapping() {}, mode: "normal", remap: false }
    const finish = (result?: VimResult, target?: ChangeTarget) => {
      this.#replaying = true
      const end = buffer.beginUndoGroup()
      try {
        if (result !== undefined)
          this.#result(result, map, next(), { count, explicit: override !== undefined, target })
        else if (this.#operator) this.#cancel(buffer)
        if ((change.kind === "operator" || change.kind === "insert") && this.mode === "insert") {
          const copies = change.kind === "insert" ? count : 1
          let above: { cursor: number; length: number } | undefined
          for (let n = 0; n < copies; n++) {
            if (
              n &&
              change.kind === "insert" &&
              change.separate &&
              !this.#entryAgain(change, buffer)
            )
              break
            if (change.insertion) applyInsertion(buffer, change.insertion)
            if (!n && change.kind === "insert" && change.above)
              above = { cursor: buffer.cursor, length: buffer.length }
          }
          if (above) buffer.cursor = above.cursor + buffer.length - above.length
          this.#endInsert?.()
          this.#endInsert = undefined
          if (buffer.positionAt(buffer.cursor).column > 0)
            buffer.cursor = buffer.before(buffer.cursor)
          this.#cancel(buffer)
        }
        if (change.kind !== "replace") this.#changes.last = { ...change, count }
      } finally {
        end()
        this.#replaying = false
      }
    }
    const resolve = (
      result: ReturnType<Exclude<VimMap["mapping"], string>>,
      target?: ChangeTarget
    ) => {
      if (result instanceof Promise) {
        const generation = this.#generation
        const revision = buffer.revision
        const pending = result
          .then((value) => {
            if (generation === this.#generation && buffer.revision === revision)
              finish(value, target)
          })
          .catch((error: unknown) => {
            if (generation === this.#generation) this.#cancel(buffer)
            this.#report(error)
          })
          .finally(() => this.#pendingOperations.delete(pending))
        this.#pendingOperations.add(pending)
        this.#track(pending)
      } else finish(result, target)
    }
    if (change.kind === "replace") {
      const apply = () => {
        const recipe = replaceCharacters(
          this.#context(buffer, count, override !== undefined),
          change.character,
          this.#visualAnchor
        )
        if (recipe) this.#changes.last = { ...recipe, program: change.program }
        this.#cancel(buffer)
      }
      if (change.program) this.#repeatVisual(change.program, ctx, override, apply)
      else {
        if (change.target.kind === "visual") this.#selectExtent(change.target, ctx, override)
        apply()
      }
    } else if (change.kind === "put") {
      if (change.visual?.kind === "visual-program")
        this.#repeatVisual(change.visual, ctx, override, () => {
          this.#changes.last = { ...change, count }
          this.#paste(next(), change.following, change.register)
        })
      else {
        if (change.visual) this.#selectExtent(change.visual, ctx, override)
        this.#paste(next(), change.following, change.register)
      }
    } else if (change.kind === "insert") {
      const entry = change.entry ?? (() => ({ mode: "insert" as const }))
      map = { ...map, mapping: entry }
      resolve(entry(next()))
    } else {
      this.#selectedRegister = change.register
      this.#operator = {
        anchor: buffer.cursor,
        apply: change.apply,
        count: 1,
        explicitCount: false,
        keys: [],
        lines: buffer.lines,
        notation: "",
        origin: map.mapping,
      }
      this.#mode.set("operator")
      const target = change.target
      if (target.kind === "lines") {
        this.#replaying = true
        try {
          this.#apply(change.apply, lineRange(buffer.text, buffer.cursor, count), next(), target)
        } finally {
          this.#replaying = false
        }
        finish()
      } else if (target.kind === "visual") {
        this.#operator = undefined
        this.#selectExtent(target, ctx, override)
        this.#replaying = true
        try {
          const selection = buffer.selection!
          this.#apply(
            change.apply,
            {
              end: Math.max(selection.anchor, selection.head),
              linewise: target.linewise,
              start: Math.min(selection.anchor, selection.head),
            },
            next(),
            target
          )
        } finally {
          this.#replaying = false
        }
        finish()
      } else if (target.kind === "visual-program") {
        this.#repeatVisual(target, ctx, override, () => {
          const selection = buffer.selection
          if (selection)
            this.#apply(
              change.apply,
              {
                end: Math.max(selection.anchor, selection.head),
                linewise: this.#visualLine,
                start: Math.min(selection.anchor, selection.head),
              },
              next(),
              target
            )
          finish()
        })
      } else if (target.kind === "mapped") {
        map = { ...map, mapping: target.apply }
        resolve(target.apply(next()), target)
      } else {
        const last = this.#findState.last
        const find =
          target.kind === "find"
            ? target
            : last && {
                ...last,
                direction: (target.reverse ? -last.direction : last.direction) as 1 | -1,
              }
        const result =
          find && this.#findCharacter(next(), find, target.kind === "find-repeat" || target.repeat)
        finish(result, target)
        if (!result) this.#cancel(buffer)
      }
    }
  }

  #paste(ctx: VimContext, following: boolean, name: string): void {
    const { buf: buffer } = ctx
    if (name !== "+") {
      const register = this.#registers.get(name)
      if (register) this.#put(ctx, following, register, name)
      return
    }
    let batch = this.#putBatch
    if (!batch || batch.buffer !== buffer || batch.generation !== this.#generation) {
      batch = {
        buffer,
        generation: this.#generation,
        revision: buffer.revision,
        snapshot: buffer.snapshot(),
        tail: Promise.resolve(),
      }
      this.#putBatch = batch
    }
    const target = batch
    const read = this.#registers.read(name, this.#view)
    const pending = target.tail
      .then(async () => {
        const register = await read
        const current = buffer.snapshot()
        const snapshot = target.snapshot
        if (
          !register ||
          this.#generation !== target.generation ||
          buffer.revision !== target.revision ||
          current.lines !== snapshot.lines ||
          current.cursor !== snapshot.cursor ||
          current.selection?.anchor !== snapshot.selection?.anchor ||
          current.selection?.head !== snapshot.selection?.head ||
          current.nextObjectId !== snapshot.nextObjectId
        )
          return
        this.#put(
          { ...ctx, cursor: buffer.positionAt(buffer.cursor), offset: buffer.cursor },
          following,
          register,
          name
        )
        target.revision = buffer.revision
        target.snapshot = buffer.snapshot()
      })
      .catch((error: unknown) => {
        if (this.#onError) this.#onError(error)
        else {
          // oxlint-disable-next-line no-console
          console.error("Vim clipboard paste failed:", error)
        }
      })
      .finally(() => {
        this.#pendingOperations.delete(pending)
        if (!this.#pendingOperations.size) this.#putBatch = undefined
      })
    target.tail = pending
    this.#pendingOperations.add(pending)
    this.#track(pending)
  }

  #replaceSelection(
    buffer: TextBuffer,
    fragment: BufferFragment,
    saveReplaced: boolean,
    linewise: boolean
  ): void {
    const selection = buffer.selection
    if (!selection) return
    this.#rememberVisual(buffer)
    const start = Math.min(selection.anchor, selection.head)
    const end = Math.max(selection.anchor, selection.head)
    const selectedLine = this.#visualLine
    const finalEmpty =
      selectedLine &&
      buffer.text.endsWith("\n") &&
      Math.max(this.#visualAnchor ?? buffer.cursor, buffer.cursor) === buffer.length
    const followingLine = end < buffer.length || (buffer.text.endsWith("\n") && !finalEmpty)
    const removed = buffer.extract(start, end)
    const replaced: VimRegister = {
      fragment: finalEmpty ? joinFragments(removed, textFragment("\n")) : removed,
      linewise: selectedLine,
      text: this.#view.fragmentText(buffer.extract(start, end)) + (finalEmpty ? "\n" : ""),
    }
    let contentStart = start
    if (linewise) {
      if (selectedLine && !followingLine) {
        fragment = sliceFragment(fragment.lines, 0, Math.max(0, fragmentLength(fragment) - 1))
      } else if (!selectedLine) {
        fragment = joinFragments(textFragment("\n"), fragment)
        contentStart++
      }
    } else if (selectedLine && followingLine) {
      fragment = joinFragments(fragment, textFragment("\n"))
    }
    const multiline = documentText(fragment.lines).includes("\n")
    // Undo returns to the start of the replaced range, not the Visual head.
    buffer.cursor = start
    buffer.transaction(() => {
      if (saveReplaced) this.#registers.write(this.#registers.defaultName(), replaced)
      buffer.replaceFragment(start, end, fragment)
      let position = start
      if (selectedLine || linewise) {
        const line = lineRange(buffer.text, contentStart)
        position = line.start + (buffer.text.slice(line.start).match(/^[ \t]*/)?.[0].length ?? 0)
      } else if (!multiline && fragmentLength(fragment)) {
        position = buffer.before(start + fragmentLength(fragment))
      }
      buffer.cursor = normalPosition(buffer, position)
      this.#cancel(buffer)
    })
    const length = fragmentLength(fragment)
    const contentEnd =
      start + length - Number(length > 0 && buffer.text[start + length - 1] === "\n")
    const head =
      contentEnd <= contentStart || buffer.text[contentEnd - 1] === "\n"
        ? contentEnd
        : buffer.before(contentEnd)
    this.#storeVisual(buffer, {
      anchor: visualPoint(buffer, Math.min(buffer.length, contentStart)),
      head: visualPoint(buffer, Math.max(0, head)),
      linewise: selectedLine,
    })
  }

  #put(ctx: VimContext, following: boolean, register: Readonly<VimRegister>, name: string): void {
    const { buf: buffer, count, offset: cursor } = ctx
    const before = buffer.lines
    const visual = this.mode === "visual" ? this.#visualTarget(ctx) : undefined
    const record = () => {
      if (!this.#replaying && buffer.lines !== before)
        this.#changes.last = { count, following, kind: "put", register: name, visual }
    }
    let payload = register.fragment ?? textFragment(register.text)
    if (register.linewise && !documentText(payload.lines).endsWith("\n"))
      payload = joinFragments(payload, textFragment("\n"))
    let fragment = joinFragments(...Array.from({ length: count }, () => payload))
    if (this.mode === "visual") {
      this.#replaceSelection(buffer, fragment, following, register.linewise)
      record()
      return
    }
    if (!fragmentLength(payload)) return
    let at = following ? buffer.after(cursor) : cursor
    if (register.linewise) {
      const line = lineRange(buffer.text, cursor)
      at = following ? line.end : line.start
      if (at === buffer.length && at > 0 && !buffer.text.endsWith("\n"))
        fragment = joinFragments(
          textFragment("\n"),
          sliceFragment(fragment.lines, 0, fragmentLength(fragment) - 1)
        )
    }
    const length = fragmentLength(fragment)
    const leadingNewline = documentText(fragment.lines).startsWith("\n")
    buffer.replaceFragment(at, at, fragment)
    buffer.cursor = normalPosition(
      buffer,
      register.linewise ? at + Number(leadingNewline) : buffer.before(at + length)
    )
    record()
  }
}
