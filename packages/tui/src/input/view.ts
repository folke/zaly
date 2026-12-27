import type { WrapMode } from "../layout/text.ts"
import type { StyleBuilder } from "../style/builder.ts"
import type { TextBuffer, BufferPosition } from "./buffer.ts"
import type { BufferLine, BufferObject, BufferFragment } from "./document.ts"

import { stringWidth, stripAnsi } from "@zaly/shared/ansi"
import { createRoot, effect, signal } from "../core/reactive.ts"
import { expandTabs, formatText } from "../layout/text.ts"
import { graphemes } from "./buffer.ts"
import { projectText } from "./document.ts"

export type BufferViewOptions<T = unknown> = {
  width?: number
  wrap?: WrapMode
  tabWidth?: number
  expandTab?: boolean
  shiftWidth?: number
  shiftRound?: boolean
  autoIndent?: boolean
  objectText?: (object: BufferObject<T>) => string
}
// oxlint-disable-next-line typescript/method-signature-style -- Rendering is covariant at the controller boundary.
type ObjectText<T> = { render(object: BufferObject<T>): string }["render"]

export type BufferCellPart = {
  start: number
  end: number
  displayStart: number
  displayEnd: number
}
export type BufferRow = {
  line: string
  lineStart: number
  start: number
  text: string
  displayLine: string
  parts: readonly BufferCellPart[]
}
export type BufferPoint = { row: number; column: number }
export type BufferCellRange = { row: number; from: number; to: number; empty: boolean }
export type BufferViewport = {
  top: number
  height: number
  above: number
  below: number
  indicator: boolean
}
export type BufferViewMotion = { position: number; column: number }
export type BufferHighlightRange = {
  readonly start: Readonly<BufferPosition>
  readonly end: Readonly<BufferPosition>
}
export type BufferHighlightOptions = {
  /** Resolve the overlay against the current render theme. Defaults to accent.inverse. */
  style?: (style: StyleBuilder) => StyleBuilder
  /** Expire after this many milliseconds; omitted highlights last until disposed or edited. */
  duration?: number
}
export type BufferHighlight = Readonly<BufferHighlightOptions & { range: BufferHighlightRange }>

/** Layout and navigation projection of a text buffer, independent of focus and terminal output. */
export class BufferView<T = unknown> {
  readonly #lifetime = new AbortController()
  get signal(): AbortSignal {
    return this.#lifetime.signal
  }
  remove(): void {
    if (this.signal.aborted) return
    this.#clearHighlights()
    this.#lifetime.abort()
  }
  readonly buffer: TextBuffer<T>
  readonly #highlights = signal<readonly BufferHighlight[]>([])
  readonly #highlightDisposers = new Set<() => void>()
  #highlightTracking = false
  readonly #opts: Omit<BufferViewOptions, "objectText">
  readonly #overrides: Omit<BufferViewOptions<T>, "objectText"> = {}
  #defaults?: Omit<BufferViewOptions<T>, "objectText">
  readonly #configuration = signal(0)
  #layout?: { width: number; wrap: WrapMode; tabWidth: number }
  #rows?: { lines: readonly BufferLine<T>[]; rows: BufferRow[] }
  readonly #objectText: ObjectText<T>
  #top = 0
  #preferredColumn?: number
  #columnSpace?: "logical" | "visual"

  get preferredColumn(): number | undefined {
    this.#syncLayout()
    return this.#preferredColumn
  }
  set preferredColumn(column: number | undefined) {
    this.#syncLayout()
    this.#preferredColumn = column
    if (column === undefined) this.#columnSpace = undefined
  }

  constructor(buffer: TextBuffer<T>, opts: BufferViewOptions<T> = {}) {
    if (buffer.signal.aborted) throw new Error("Buffer has been removed")
    this.buffer = buffer
    this.#opts = opts
    buffer.signal.addEventListener("abort", () => this.remove(), {
      once: true,
      signal: this.signal,
    })
    this.#objectText = (object) =>
      stripAnsi(opts.objectText?.(object) ?? "[object]").replace(/[\r\n]/g, " ")
  }

  /** Readonly reactive overlays for a renderer; selection remains a separate layer. */
  get highlights(): readonly BufferHighlight[] {
    return this.#highlights.get()
  }

  /** Add a document-range overlay. The returned disposer is idempotent. */
  highlight(range: BufferHighlightRange, opts: BufferHighlightOptions = {}): () => void {
    if (this.signal.aborted) throw new Error("View has been removed")
    const start = this.buffer.offsetAt(range.start)
    const end = this.buffer.offsetAt(range.end)
    if (end < start || this.buffer.snap(start) !== start || this.buffer.snap(end) !== end)
      throw new Error("Invalid highlight range")
    if (opts.duration !== undefined && (!Number.isFinite(opts.duration) || opts.duration < 0))
      throw new Error("Invalid highlight duration")
    if (start === end || opts.duration === 0) return () => {}
    if (!this.#highlightTracking) {
      this.#highlightTracking = true
      const dispose = createRoot((cleanup) => {
        let lines = this.buffer.lines
        effect(() => {
          const next = this.buffer.lines
          if (lines !== next) {
            lines = next
            this.#clearHighlights()
          }
        })
        return cleanup
      })
      this.signal.addEventListener("abort", dispose, { once: true })
    }
    const item: BufferHighlight = Object.freeze({
      ...opts,
      range: Object.freeze({
        end: Object.freeze({ ...range.end }),
        start: Object.freeze({ ...range.start }),
      }),
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      if (timer !== undefined) clearTimeout(timer)
      this.#highlightDisposers.delete(dispose)
      this.#highlights.set((items) => items.filter((entry) => entry !== item))
    }
    this.#highlightDisposers.add(dispose)
    this.#highlights.set((items) => [...items, item])
    if (opts.duration !== undefined) {
      timer = setTimeout(dispose, opts.duration)
      timer.unref()
    }
    return dispose
  }

  #clearHighlights(): void {
    for (const dispose of this.#highlightDisposers) dispose()
  }

  get #width(): number {
    void this.#configuration.get()
    const width = this.#overrides.width ?? this.#opts.width ?? this.#defaults?.width ?? Infinity
    return Number.isNaN(width) ? 1 : Math.max(1, width)
  }
  get #wrap(): WrapMode {
    void this.#configuration.get()
    return this.#overrides.wrap ?? this.#opts.wrap ?? this.#defaults?.wrap ?? "word"
  }
  get #tabWidth(): number {
    void this.#configuration.get()
    const width = this.#overrides.tabWidth ?? this.#opts.tabWidth ?? this.#defaults?.tabWidth ?? 4
    return Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1
  }
  get width(): number {
    return this.#width
  }
  get wrap(): WrapMode {
    return this.#wrap
  }
  get tabWidth(): number {
    return this.#tabWidth
  }
  get expandTab(): boolean {
    void this.#configuration.get()
    return this.#overrides.expandTab ?? this.#opts.expandTab ?? this.#defaults?.expandTab ?? true
  }
  get autoIndent(): boolean {
    void this.#configuration.get()
    return this.#overrides.autoIndent ?? this.#opts.autoIndent ?? this.#defaults?.autoIndent ?? true
  }
  get shiftRound(): boolean {
    void this.#configuration.get()
    return (
      this.#overrides.shiftRound ?? this.#opts.shiftRound ?? this.#defaults?.shiftRound ?? false
    )
  }
  get shiftWidth(): number {
    void this.#configuration.get()
    const width =
      this.#overrides.shiftWidth ?? this.#opts.shiftWidth ?? this.#defaults?.shiftWidth ?? 0
    return Number.isFinite(width) && width > 0 ? Math.max(1, Math.floor(width)) : this.#tabWidth
  }
  get viewportTop(): number {
    return this.#top
  }

  /** Set persistent explicit overrides; undefined resumes the live option source. */
  configure(opts: Omit<BufferViewOptions<T>, "objectText">): void {
    if (this.signal.aborted) throw new Error("View has been removed")
    let changed = false
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(opts))) {
      const previous = Object.getOwnPropertyDescriptor(this.#overrides, key)
      if (
        key !== "width" &&
        (!previous ||
          previous.value !== descriptor.value ||
          previous.get !== descriptor.get ||
          previous.set !== descriptor.set)
      )
        changed = true
      Object.defineProperty(this.#overrides, key, { ...descriptor, configurable: true })
    }
    this.#syncLayout()
    if (changed) this.#configuration.set((value) => value + 1)
  }

  /** Bind a live fallback source without replacing explicit view options. */
  setDefaults(opts: Omit<BufferViewOptions<T>, "objectText">): () => void {
    if (this.signal.aborted) throw new Error("View has been removed")
    this.#defaults = opts
    this.#syncLayout()
    this.#configuration.set((value) => value + 1)
    let removed = false
    const dispose = () => {
      if (removed) return
      removed = true
      this.signal.removeEventListener("abort", dispose)
      if (this.#defaults !== opts) return
      this.#defaults = undefined
      if (!this.signal.aborted) {
        this.#syncLayout()
        this.#configuration.set((value) => value + 1)
      }
    }
    this.signal.addEventListener("abort", dispose, { once: true })
    return dispose
  }

  #syncLayout(): void {
    const width = this.#width
    const tabWidth = this.#tabWidth
    const wrap = this.#wrap
    if (
      this.#layout?.width === width &&
      this.#layout.tabWidth === tabWidth &&
      this.#layout.wrap === wrap
    )
      return
    this.#layout = { tabWidth, width, wrap }
    this.#rows = undefined
    this.#preferredColumn = undefined
    this.#columnSpace = undefined
  }

  resetColumn(): void {
    this.#preferredColumn = undefined
    this.#columnSpace = undefined
  }

  get rows(): readonly BufferRow[] {
    this.#syncLayout()
    const lines = this.buffer.lines
    if (this.#rows?.lines === lines) return this.#rows.rows
    let lineStart = 0
    const rows = lines.flatMap((segments) => {
      let line = ""
      let expanded = ""
      let column = 0
      const parts: BufferCellPart[] = []
      for (const segment of segments) {
        const pieces =
          segment.type === "object"
            ? [this.#objectText(segment).replace(/\r?\n/g, " ")]
            : [...graphemes.segment(segment.text)].map((part) => part.segment)
        for (const piece of pieces) {
          const start = line.length
          const displayStart = expanded.length
          line += segment.type === "object" ? "\uFFFC" : piece
          let text = piece
          if (segment.type === "object")
            text = expandTabs(" ".repeat(column) + piece, this.#tabWidth).slice(column)
          else if (piece === "\t") text = " ".repeat(this.#tabWidth - (column % this.#tabWidth))
          expanded += text
          column += stringWidth(text)
          parts.push({ displayEnd: expanded.length, displayStart, end: line.length, start })
        }
      }
      let end = 0
      const lineRows = formatText(expanded, { width: this.#width, wrap: this.#wrap }).map(
        (text) => {
          const start = Math.max(end, expanded.indexOf(text, end))
          end = start + text.length
          return { displayLine: expanded, line, lineStart, parts, start, text }
        }
      )
      lineStart += line.length + 1
      return lineRows
    })
    this.#rows = { lines, rows }
    return rows
  }

  /** Format styled content using exactly the layout policy used for position mapping. */
  get text(): string {
    return projectText(this.buffer.lines, this.#objectText)
  }
  fragmentText(fragment: BufferFragment<T>): string {
    return projectText(fragment.lines, this.#objectText)
  }
  formatObjects(format: (label: string, object: BufferObject<T>) => string): string {
    return projectText(this.buffer.lines, (object) => format(this.#objectText(object), object))
  }
  render(content = this.text): string[] {
    this.#syncLayout()
    return formatText(expandTabs(content, this.#tabWidth), { width: this.#width, wrap: this.#wrap })
  }

  /** Document UTF-16 offset to a zero-based visual row/cell column. */
  point(position = this.buffer.cursor): BufferPoint {
    const value = this.buffer.text
    position = Math.max(0, Math.min(value.length, position))
    position = this.buffer.snap(position)
    const rows = this.rows
    let row = rows.length - 1
    while (rows[row].lineStart > position) row--
    const { lineStart } = rows[row]
    const offset = this.#displayOffset(rows[row], position - lineStart)
    while (row > 0 && rows[row - 1].lineStart === lineStart && rows[row].start > offset) row--
    const current = rows[row]
    return { column: stringWidth(current.text.slice(0, offset - current.start)), row }
  }

  /** Visual row/cell column to a document offset, snapped to a grapheme boundary. */
  position({ row, column }: BufferPoint): number {
    const rows = this.rows
    row = Math.max(0, Math.min(rows.length - 1, row))
    const target = rows[row]
    const display = target.start + this.#displayOffsetAtColumn(target.text, column)
    let offset = target.line.length
    for (const part of target.parts) {
      if (display < part.displayEnd) {
        offset = part.start
        break
      }
      if (display === part.displayEnd) {
        offset = part.end
        break
      }
    }
    const next = rows.at(row + 1)
    if (next?.lineStart === target.lineStart && this.#displayOffset(target, offset) >= next.start)
      offset = this.buffer.before(target.lineStart + offset) - target.lineStart
    return target.lineStart + offset
  }

  /** Resolve a screen-row motion without mutating cursor or selection. */
  visualMotion(position: number, delta: number, column?: number): BufferViewMotion {
    this.#syncLayout()
    if (this.#columnSpace === "logical") column = undefined
    this.#columnSpace = "visual"
    const point = this.point(position)
    column ??= point.column
    let target = this.position({ column, row: point.row + delta })
    // An inline object can occupy multiple display rows but has no interior caret stops.
    if (delta > 0 && target === position && this.buffer.objectAt(position))
      target = this.buffer.after(position)
    return { column, position: target }
  }

  /** Resolve a logical-line motion using terminal-cell columns, independent of wrapping. */
  logicalMotion(position: number, delta: number, column?: number): BufferViewMotion {
    this.#syncLayout()
    // A zero-delta request can specify an absolute logical cell column (Vim |).
    if (this.#columnSpace === "visual" && delta !== 0) column = undefined
    this.#columnSpace = "logical"
    const value = this.buffer.text
    position = Math.max(0, Math.min(value.length, position))
    position = this.buffer.snap(position)
    const lines = value.split("\n")
    const starts: number[] = []
    let start = 0
    for (const line of lines) {
      starts.push(start)
      start += line.length + 1
    }
    let index = starts.length - 1
    while (starts[index] > position) index--
    const currentRow = this.rows.find((row) => row.lineStart === starts[index])!
    column ??= stringWidth(
      currentRow.displayLine.slice(0, this.#displayOffset(currentRow, position - starts[index]))
    )
    const target = Math.max(0, Math.min(lines.length - 1, index + delta))
    const targetRow = this.rows.find((row) => row.lineStart === starts[target])!
    const display = this.#displayOffsetAtColumn(targetRow.displayLine, column)
    const part = targetRow.parts.find((item) => display < item.displayEnd)
    const offset = part?.start ?? targetRow.line.length
    return { column, position: starts[target] + offset }
  }

  /** Move one visual row. False means the host may fall back to submitted-history navigation. */
  moveVertical(delta: -1 | 1): boolean {
    this.buffer.breakUndoGroup()
    const point = this.point()
    const row = point.row + delta
    if (row < 0 || row >= this.rows.length) return false
    if (this.#columnSpace === "logical") this.resetColumn()
    this.#columnSpace = "visual"
    this.preferredColumn ??= point.column
    this.buffer.cursor = this.visualMotion(this.buffer.cursor, delta, this.preferredColumn).position
    return true
  }

  /** Project a document selection onto visual row/cell spans. */
  selection(anchor: number, head: number): BufferCellRange[] {
    const start = Math.min(anchor, head)
    const end = Math.max(anchor, head)
    const spans: BufferCellRange[] = []
    for (const [row, item] of this.rows.entries()) {
      const expanded = item.displayLine
      const from = Math.max(
        item.start,
        this.#displayOffset(item, Math.max(0, start - item.lineStart))
      )
      const to = Math.min(
        item.start + item.text.length,
        this.#displayOffset(item, Math.max(0, end - item.lineStart))
      )
      if (to > from)
        spans.push({
          empty: false,
          from: stringWidth(expanded.slice(item.start, from)),
          row,
          to: stringWidth(expanded.slice(item.start, to)),
        })
      else if (!item.text && start <= item.lineStart && end > item.lineStart)
        spans.push({ empty: true, from: 0, row, to: 1 })
    }
    return spans
  }

  /** Reveal a row and reserve the overflow indicator within the available height. */
  reveal(cursorRow: number, totalRows: number, maxHeight = Infinity): BufferViewport {
    maxHeight = Math.max(1, Math.floor(maxHeight))
    if (totalRows <= maxHeight) {
      if (this.#top !== 0) {
        this.#top = 0
      }
      return { above: 0, below: 0, height: totalRows, indicator: false, top: 0 }
    }
    const height = maxHeight > 1 ? maxHeight - 1 : maxHeight
    const top = Math.max(cursorRow - height + 1, Math.min(this.#top, cursorRow, totalRows - height))
    if (this.#top !== top) {
      this.#top = top
    }
    return { above: top, below: totalRows - top - height, height, indicator: maxHeight > 1, top }
  }

  /** Apply the viewport to rendered rows, leaving indicator styling to the widget. */
  visible(
    rows: readonly string[],
    cursorRow: number,
    maxHeight = Infinity
  ): { rows: string[]; viewport: BufferViewport } {
    const viewport = this.reveal(cursorRow, rows.length, maxHeight)
    return { rows: rows.slice(viewport.top, viewport.top + viewport.height), viewport }
  }

  #displayOffset(row: BufferRow, position: number): number {
    const part = row.parts.find((item) => position < item.end)
    return part?.displayStart ?? row.displayLine.length
  }
  #displayOffsetAtColumn(text: string, column: number): number {
    let cells = 0
    let offset = 0
    for (const { segment } of graphemes.segment(text)) {
      cells += stringWidth(segment)
      if (cells > column) break
      offset += segment.length
    }
    return offset
  }
}
