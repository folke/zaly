import type { BufferFragment, BufferLine, BufferObject } from "./document.ts"

import { createStore } from "../core/reactive.ts"
import {
  bufferLines,
  documentText,
  fragmentLength,
  joinFragments,
  projectText,
  sliceFragment,
  textFragment,
  sameDocument,
} from "./document.ts"

export type {
  BufferFragment,
  BufferLine,
  BufferObject,
  BufferSegment,
  BufferText,
} from "./document.ts"

export type BufferSelection = { anchor: number; head: number }
export type TextBufferState<T = unknown> = {
  lines: readonly BufferLine<T>[]
  cursor: number
  selection?: BufferSelection
}
export interface TextBufferStore<T = unknown> extends TextBufferState<T> {
  // oxlint-disable-next-line typescript/method-signature-style -- Preserve covariance for opaque object data in controllers.
  set(patch: Partial<TextBufferState<T>>): void
}
export type BufferInitial<T = unknown> = {
  text?: string
  lines?: readonly BufferLine<T>[]
  cursor?: number
  selection?: BufferSelection
}
export type EditKind = "typing" | "backspace" | "delete"
export type BufferSnapshot<T = unknown> = {
  lines: readonly BufferLine<T>[]
  cursor: number
  selection?: BufferSelection
  nextObjectId: number
}
export type BufferHistory<T = unknown> = {
  snapshot: BufferSnapshot<T>
  undo: BufferSnapshot<T>[]
  redo: BufferSnapshot<T>[]
}

export const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const UNDO_LIMIT = 100

function snapshotPoint<T>(snapshot: BufferSnapshot<T>): { line: number; column: number } {
  let offset = 0
  for (let line = 0; line < snapshot.lines.length; line++) {
    const length = snapshot.lines[line].reduce(
      (n, part) => n + (part.type === "text" ? part.text.length : 1),
      0
    )
    if (snapshot.cursor <= offset + length) return { column: snapshot.cursor - offset, line }
    offset += length + 1
  }
  return { column: 0, line: 0 }
}

/** Text editing and history, independent of focus, rendering, wrapping, and key bindings.
 * Inline objects are atomic document units and participate in undo with their opaque payloads. */
export type BufferPosition = { line: number; column: number }
export type BufferChangeReason = "edit" | "undo" | "redo" | "load"
/** Internal commit notification supplied by the owning input. */
export type BufferUpdate = {
  text: boolean
  cursor?: BufferPosition
  selection: boolean
  reason: BufferChangeReason
}

export class TextBuffer<T = unknown> {
  readonly #events?: (update: BufferUpdate) => void
  readonly #lifetime = new AbortController()
  get signal(): AbortSignal {
    return this.#lifetime.signal
  }
  remove(): void {
    if (this.signal.aborted) return
    this.#lifetime.abort()
  }
  #assertActive(): void {
    if (this.signal.aborted) throw new Error("Buffer has been removed")
  }
  readonly #state: TextBufferStore<T>
  get state(): {
    cursor: number
    selection?: BufferSelection
    set: (patch: { cursor?: number; selection?: BufferSelection }) => void
  } {
    return this.#state
  }
  #nextObjectId = 1
  #depth = 0
  #revision = 0
  #undoSessionDepth = 0
  #undoSessionRecorded = false
  #undo: BufferSnapshot<T>[] = []
  #redo: BufferSnapshot<T>[] = []
  #head?: BufferSnapshot<T>
  #observed?: BufferSnapshot<T>
  #group?: { kind: EditKind; start: number; at: number; cursor: number }

  constructor(initial: string | BufferInitial<T> = "", events?: (update: BufferUpdate) => void) {
    this.#events = events
    const opts = typeof initial === "string" ? { text: initial } : initial
    const lines = opts.lines
      ? bufferLines(
          opts.lines.map((line) =>
            line.map((part) =>
              part.type === "object" ? { ...part, id: this.#nextObjectId++ } : part
            )
          )
        )
      : textFragment<T>(opts.text ?? "").lines
    this.#state = createStore<TextBufferState<T>>({
      cursor: opts.cursor ?? documentText(lines).length,
      lines,
      selection: opts.selection,
    })
    this.#nextObjectId = Math.max(0, ...this.objects.map(({ object }) => object.id)) + 1
    this.resetUndo()
  }

  get lines(): readonly BufferLine<T>[] {
    return this.#state.lines
  }
  get text(): string {
    return documentText(this.lines)
  }
  get length(): number {
    return this.text.length
  }
  positionAt(offset: number): BufferPosition {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.length)
      throw new RangeError("Invalid buffer offset")
    let start = 0
    for (let line = 0; line < this.lines.length; line++) {
      const length = this.lines[line].reduce(
        (n, part) => n + (part.type === "text" ? part.text.length : 1),
        0
      )
      if (offset <= start + length) return { column: offset - start, line }
      start += length + 1
    }
    throw new RangeError("Invalid buffer offset")
  }
  offsetAt(position: { line: number; column: number }): number {
    const { line, column } = position
    if (
      !Number.isInteger(line) ||
      !Number.isInteger(column) ||
      line < 0 ||
      line >= this.lines.length ||
      column < 0
    )
      throw new RangeError("Invalid buffer position")
    let offset = 0
    for (let i = 0; i <= line; i++) {
      const length = this.lines[i].reduce(
        (n, part) => n + (part.type === "text" ? part.text.length : 1),
        0
      )
      if (i === line) {
        if (column > length) throw new RangeError("Invalid buffer position")
        return offset + column
      }
      offset += length + 1
    }
    throw new RangeError("Invalid buffer position")
  }
  toText(object: (part: BufferObject<T>) => string = () => ""): string {
    return projectText(this.lines, object)
  }
  get objects(): { object: BufferObject<T>; offset: number }[] {
    const objects: { object: BufferObject<T>; offset: number }[] = []
    let offset = 0
    for (const [i, line] of this.lines.entries()) {
      if (i) offset++
      for (const part of line) {
        if (part.type === "object") objects.push({ object: part, offset })
        offset += part.type === "text" ? part.text.length : 1
      }
    }
    return objects
  }
  objectAt(position: number): BufferObject<T> | undefined {
    return this.objects.find(({ offset }) => offset === position)?.object
  }
  extract(start = 0, end = this.length): BufferFragment<T> {
    const range = this.#range(start, end)
    return sliceFragment(this.lines, range.start, range.end)
  }
  /** Replace the document without recording history (initialization/submitted-history loading). */
  load(content: string | BufferFragment<T>, cursor?: number): void {
    this.#assertActive()
    this.#nextObjectId = 1
    const lines =
      typeof content === "string"
        ? textFragment<T>(content).lines
        : bufferLines(
            content.lines.map((line) =>
              line.map((part) =>
                part.type === "object" ? { ...part, id: this.#nextObjectId++ } : part
              )
            )
          )
    this.#nextObjectId =
      Math.max(
        0,
        ...lines.flatMap((line) =>
          line.flatMap((part) => (part.type === "object" ? [part.id] : []))
        )
      ) + 1
    this.#state.set({ cursor: cursor ?? documentText(lines).length, lines, selection: undefined })
    this.resetUndo()
  }

  /** Changes made through buffer editing/navigation/history APIs invalidate pending operations. */
  get revision(): number {
    return this.#revision
  }

  get cursor(): number {
    const offset = Math.max(0, Math.min(this.text.length, this.state.cursor))
    return this.snap(offset)
  }

  set cursor(offset: number) {
    this.#assertActive()
    this.#revision++
    this.breakUndoGroup()
    this.state.cursor = offset
    this.state.set({ cursor: this.cursor, selection: undefined })
    this.#notify()
  }

  get selection(): BufferSelection | undefined {
    return this.state.selection
  }

  select(anchor: number, head: number, cursor = head): void {
    this.#assertActive()
    this.#revision++
    const snap = (offset: number) => this.snap(offset)

    this.breakUndoGroup()
    this.state.set({ cursor: snap(cursor), selection: { anchor: snap(anchor), head: snap(head) } })
    this.#notify()
  }

  snap(offset: number): number {
    const position = Math.max(0, Math.min(this.length, offset))
    let at = 0
    for (const [i, line] of this.lines.entries()) {
      if (i) {
        if (position === at) return at
        at++
      }
      for (const part of line) {
        const length = part.type === "text" ? part.text.length : 1
        if (position < at + length)
          return part.type === "object"
            ? at
            : at + (graphemes.segment(part.text).containing(position - at)?.index ?? 0)
        at += length
      }
    }
    return position
  }
  before(position: number): number {
    return position > 0 ? this.snap(position - 1) : 0
  }
  after(position: number): number {
    const at = this.snap(position)
    if (at >= this.length) return this.length
    if (this.objectAt(at) || this.text[at] === "\n") return at + 1
    let offset = 0
    for (const [i, line] of this.lines.entries()) {
      if (i) offset++
      for (const part of line) {
        const length = part.type === "text" ? part.text.length : 1
        if (part.type === "text" && at < offset + length) {
          const cluster = graphemes.segment(part.text).containing(at - offset)!
          return offset + cluster.index + cluster.segment.length
        }
        offset += length
      }
    }
    return this.length
  }
  moveLeft(): void {
    this.cursor = this.before(this.cursor)
  }
  moveRight(): void {
    this.cursor = this.after(this.cursor)
  }

  moveLineStart(): void {
    this.cursor = this.text.slice(0, this.cursor).lastIndexOf("\n") + 1
  }

  moveLineEnd(): void {
    let end = this.cursor
    while (end < this.text.length && this.text[end] !== "\n") end++
    this.cursor = end
  }

  insert(text: string, kind?: EditKind): void {
    const selection = this.selection
    const start = selection ? Math.min(selection.anchor, selection.head) : this.cursor
    const end = selection ? Math.max(selection.anchor, selection.head) : this.cursor
    this.replaceRange(start, end, text, kind)
  }

  replace(text: string, cursor = text.length): void {
    this.transaction(() => {
      this.setRange(0, this.text.length, text)
      this.cursor = cursor
    })
  }

  replaceRange(start: number, end: number, text: string, kind?: EditKind): void {
    this.transaction(() => this.setRange(start, end, text), kind)
  }

  /** Low-level text edit inside a transaction. Text never turns labels into objects. */
  setRange(start: number, end: number, text: string): void {
    this.setFragment(start, end, textFragment<T>(text))
  }

  insertFragment(fragment: BufferFragment<T>, kind?: EditKind): void {
    const selection = this.selection
    this.replaceFragment(
      selection ? Math.min(selection.anchor, selection.head) : this.cursor,
      selection ? Math.max(selection.anchor, selection.head) : this.cursor,
      fragment,
      kind
    )
  }
  replaceFragment(start: number, end: number, fragment: BufferFragment<T>, kind?: EditKind): void {
    this.transaction(() => this.setFragment(start, end, fragment), kind)
  }
  insertObject(data: T): BufferObject<T> {
    const id = this.#nextObjectId
    this.insertFragment({ lines: [[{ data, id: 0, type: "object" }]] })
    return this.objects.find(({ object }) => object.id === id)!.object
  }
  /** Replace the document while preserving identities already present in the fragment (external editor round-trip). */
  editDocument(fragment: BufferFragment<T>): void {
    this.transaction(() => this.setFragment(0, this.length, fragment, false))
  }
  setFragment(start: number, end: number, fragment: BufferFragment<T>, fresh = true): void {
    this.#revision++
    const range = this.#range(start, end)
    const seen = new Set<number>()
    if (!fresh)
      this.#nextObjectId = Math.max(
        this.#nextObjectId,
        ...fragment.lines.flatMap((line) =>
          line.flatMap((part) => (part.type === "object" ? [part.id + 1] : []))
        )
      )
    const inserted: BufferFragment<T> = {
      lines: bufferLines(
        fragment.lines.map((line) =>
          line.map((part) => {
            if (part.type === "text") return part
            const id = fresh || seen.has(part.id) ? this.#nextObjectId++ : part.id
            seen.add(id)
            return { ...part, id }
          })
        )
      ),
    }
    const lines = joinFragments(
      sliceFragment(this.lines, 0, range.start),
      inserted,
      sliceFragment(this.lines, range.end, this.length)
    ).lines
    const cursor = range.start + fragmentLength(inserted)
    this.#state.set({ cursor, lines, selection: undefined })
    const clusterStart = this.snap(cursor)
    if (clusterStart < cursor) this.state.cursor = this.after(clusterStart)
  }
  #range(start: number, end: number): { start: number; end: number } {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > this.length
    )
      throw new RangeError("Invalid buffer range")
    const from = this.snap(start)
    if (start === end) return { end: from, start: from }
    const to = this.snap(end)
    return { end: to < Math.min(this.length, end) ? this.after(to) : to, start: from }
  }
  deleteRange(start: number, end: number, kind?: EditKind): void {
    this.replaceRange(start, end, "", kind)
  }
  deleteBack(): void {
    if (this.#deleteSelection()) return
    if (this.cursor) this.deleteRange(this.before(this.cursor), this.cursor, "backspace")
  }
  deleteForward(): void {
    if (this.#deleteSelection()) return
    if (this.cursor < this.length) this.deleteRange(this.cursor, this.after(this.cursor), "delete")
  }

  deleteWordBack(): void {
    if (this.#deleteSelection()) return
    const cursor = this.cursor
    const segments = graphemes.segment(this.text)
    let start = cursor
    while (start > 0) {
      const part = segments.containing(start - 1)!
      if (!/^[ \t\r\n]+$/.test(part.segment)) break
      start = part.index
    }
    while (start > 0) {
      const part = segments.containing(start - 1)!
      if (/^[ \t\r\n]+$/.test(part.segment)) break
      start = part.index
    }
    if (start !== cursor) this.deleteRange(start, cursor)
  }

  insertNewline(): void {
    const cursor = this.cursor
    const start = this.text.slice(0, cursor).lastIndexOf("\n") + 1
    const indent = this.text.slice(start, cursor).match(/^[ \t]*/)?.[0] ?? ""
    this.insert(`\n${indent}`)
  }

  /** Group edits across multiple key events until the returned function is called. */
  beginUndoGroup(): () => void {
    this.#syncUndo()
    if (!this.#undoSessionDepth) this.#undoSessionRecorded = false
    this.#undoSessionDepth++
    this.breakUndoGroup()
    let ended = false
    return () => {
      if (ended) return
      ended = true
      this.#undoSessionDepth--
      if (!this.#undoSessionDepth) this.#undoSessionRecorded = false
      this.breakUndoGroup()
    }
  }

  breakUndoGroup(): void {
    this.#revision++
    this.#group = undefined
  }

  snapshot(): BufferSnapshot<T> {
    return {
      cursor: this.cursor,
      lines: this.lines,
      nextObjectId: this.#nextObjectId,
      selection: this.selection ? { ...this.selection } : undefined,
    }
  }

  #sameContent(a: BufferSnapshot<T>, b: BufferSnapshot<T>): boolean {
    return sameDocument(a.lines, b.lines) && a.nextObjectId === b.nextObjectId
  }

  resetUndo(): void {
    this.#revision++
    this.#undo = []
    this.#redo = []
    this.#group = undefined
    this.#head = this.snapshot()
    this.#undoSessionRecorded = false
    this.#notify("load")
  }

  #syncUndo(): void {
    // Loading a different document establishes a new baseline; edits use transactions.
    if (this.#head && !this.#sameContent(this.#head, this.snapshot())) this.resetUndo()
  }

  transaction<R>(fn: () => R, kind?: EditKind): R {
    this.#assertActive()
    if (this.#depth) return fn()
    this.#syncUndo()
    const before = this.snapshot()
    this.#depth++
    try {
      return fn()
    } finally {
      this.#depth--
      this.#recordChange(before, kind)
      this.#notify()
    }
  }

  #recordChange(before: BufferSnapshot<T>, kind?: EditKind): void {
    const after = this.snapshot()
    if (this.#sameContent(before, after)) {
      this.#group = undefined
      this.#head = after
      return
    }
    const now = Date.now()
    const group = this.#group
    const merge =
      (this.#undoSessionDepth > 0 && this.#undoSessionRecorded) ||
      (kind &&
        group?.kind === kind &&
        before.cursor === group.cursor &&
        now - group.at < 750 &&
        now - group.start < 1000)
    if (!merge) {
      this.#undo.push(before)
      if (this.#undo.length > UNDO_LIMIT) this.#undo.shift()
    }
    if (this.#undoSessionDepth) this.#undoSessionRecorded = true
    this.#redo = []
    this.#group = kind
      ? { at: now, cursor: after.cursor, kind, start: merge && group ? group.start : now }
      : undefined
    this.#head = after
  }

  restore(snapshot: BufferSnapshot<T>, reason: BufferChangeReason = "load"): void {
    this.#assertActive()
    this.#revision++
    this.#nextObjectId = snapshot.nextObjectId
    this.#state.set({
      cursor: snapshot.cursor,
      lines: snapshot.lines,
      selection: snapshot.selection ? { ...snapshot.selection } : undefined,
    })
    this.#head = this.snapshot()
    this.#group = undefined
    this.#notify(reason)
  }

  saveHistory(): BufferHistory<T> {
    this.#syncUndo()
    return { redo: this.#redo, snapshot: this.snapshot(), undo: this.#undo }
  }

  restoreHistory(history: BufferHistory<T>): void {
    this.restore(history.snapshot)
    this.#undo = history.undo
    this.#redo = history.redo
  }

  undo(): void {
    this.#syncUndo()
    this.#group = undefined
    const previous = this.#undo.pop()
    if (!previous) return
    this.#redo.push(this.snapshot())
    this.restore(previous, "undo")
  }

  redo(): void {
    this.#syncUndo()
    this.#group = undefined
    const next = this.#redo.pop()
    if (!next) return
    this.#undo.push(this.snapshot())
    this.restore(next, "redo")
  }

  #notify(reason: BufferChangeReason = "edit"): void {
    if (this.#depth) return
    const current = this.snapshot()
    const previous = this.#observed
    this.#observed = current
    if (!previous) return
    const before = snapshotPoint(previous)
    const after = snapshotPoint(current)
    this.#events?.({
      cursor: before.line !== after.line || before.column !== after.column ? after : undefined,
      reason,
      selection:
        previous.selection?.anchor !== current.selection?.anchor ||
        previous.selection?.head !== current.selection?.head,
      text: !this.#sameContent(previous, current),
    })
  }

  #deleteSelection(): boolean {
    const selection = this.selection
    if (!selection || selection.anchor === selection.head) return false
    this.deleteRange(
      Math.min(selection.anchor, selection.head),
      Math.max(selection.anchor, selection.head)
    )
    return true
  }
}
