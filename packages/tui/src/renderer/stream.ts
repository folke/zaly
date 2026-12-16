import type { MountCtx, RenderCtx } from "../core/ctx.ts"
import type { SuspenseBoundary } from "../core/reactive.ts"
import type { DirectKittySupport, EntryPlacement } from "../image/kitty.ts"
import type { RenderFrame } from "./frame.ts"
import type { Renderer } from "./renderer.ts"
import type { HistoryCursor } from "./stream-history.ts"
import type { Point } from "./surface.ts"
import type { Terminal } from "./terminal.ts"

import { throttle } from "@zaly/shared/throttle"
import { Node } from "../core/node.ts"
import {
  createNode,
  createSuspenseBoundary,
  provideContext,
  SuspenseContext,
  withOwner,
} from "../core/reactive.ts"
import {
  allocatePlacementId,
  cropDirectPlacement,
  deleteDirectPlacement,
  encodeDirectPlacement,
  getKitty,
  parsePlacementRows,
} from "../image/kitty.ts"
import { formatText } from "../layout/text.ts"
import { fragment } from "../widgets/show.ts"
import { entryAt, historyBottom, indexHistory, measureViewport } from "./stream-history.ts"
import { Surface } from "./surface.ts"

export type StreamEvents = {
  idle: void
  scroll: { offset: number; total: number; below: number }
}

type StreamSnapshot = {
  bottom: number
  placements?: Map<string, ScreenPlacement>
  historyLength: number
  scrollTop: number
  top: number
  virtual: boolean
  visible: string[]
}

type StreamRenderPlan = {
  commit: string[]
  frame: RenderFrame
  next: StreamSnapshot
  old: StreamSnapshot
  rebased: number
}

/** One keyed item in fullscreen history, created only when needed. */
export type DeferredEntry = { key: string; create: () => Node | readonly Node[] }

type HistoryEntry = DeferredEntry & { state?: RenderState; index: number }
type HistoryAnchor = {
  entry?: HistoryEntry
  offset: number
  block?: { index: number; offset: number }
}
type DeferredScroll = {
  delta: number
  immediate?: boolean
  edge?: "top" | "bottom"
  done: PromiseWithResolvers<void>
}

type RenderState = {
  /** Rows from this state that have already entered terminal scrollback.
   *  Scrollback is immutable, so later renders may only replace rows after
   *  this committed prefix. */
  commit: number
  id: number
  committedRows: string[]
  visibleRows: string[]
  live?: LiveState
  rows?: string[]
  width?: number
  empty?: boolean
  grouped?: boolean
  blocks?: number[]
  graphics?: ReturnType<typeof parsePlacementRows>
}

type ScreenPlacement = EntryPlacement & { row: number; screenId: string }

type LiveState = {
  dirty: boolean
  node: Node
  /** Per-state Suspense boundary. Installed at `append` time inside
   *  the appended subtree's Owner scope, so descendant `createAsync`
   *  calls find it via `useContext(SuspenseContext)`. Passed to
   *  `createRender` on each render pass — its drain loop awaits
   *  `whenIdle()` so rows promoted to scrollback reflect resolved
   *  async values. */
  boundary: SuspenseBoundary
  freeze: () => void
}

export type StreamOptions = {
  maxLive: number
  /** Baseline ("steady state") footer height in rows. The commit-to-
   *  scrollback threshold uses `terminal.rows - fixedFooterHeight`
   *  instead of `terminal.rows`. With this set to the natural footer
   *  size (e.g. 2 for an input bar), scrollback is exactly contiguous
   *  with the visible region in steady state — no rows hidden behind
   *  the footer. Footer growth past this size (autocomplete) still
   *  hides rows temporarily; they reappear when the footer returns
   *  to baseline.
   *
   *  Default `0`: commit at full `terminal.rows` (old behavior).
   */
  fixedFooterHeight: number
}

/**
 * Stream surface — append-only list of nodes that render into the bottom
 * of the terminal's scroll region and commit to scrollback as newer
 * content arrives.
 *
 * Rendered entries outlive their nodes. Committed rows retain the exact
 * projection written to native scrollback, even after the viewport resizes.
 *
 * Scrollback commits happen via `\n` at `scrollBottom`: the only
 * guaranteed-portable way to move a row into scrollback (xterm.js and
 * ghostty-web's WASM parser both ignore `CSI S` for scrollback
 * promotion). So growth of the stream always flows through the bottom
 * row with a `\n`-prefix write per new row.
 */
function findFrozenPrefixEnd(rendered: string[], frozen: string[]): number {
  if (frozen.length === 0) return 0
  for (let start = 0; start <= rendered.length - frozen.length; start++) {
    let match = true
    for (let i = 0; i < frozen.length; i++) {
      if (rendered[start + i] !== frozen[i]) {
        match = false
        break
      }
    }
    if (match) return start + frozen.length
  }
  return frozen.length
}

const SCROLL_DURATION = 120
const FAST_SCROLL_DURATION = 60

export class Stream extends Surface<StreamEvents> {
  readonly type = "stream"
  #state: RenderState[] = []
  // Fullscreen history has its own ordered index. Only visited entries
  // have a render state; unvisited entries contribute estimated rows.
  #history: HistoryEntry[] = []
  #historyLayout: { ends: number[]; entries: HistoryEntry[] } = { ends: [], entries: [] }
  #historyBlocks = new Map<HistoryEntry, readonly number[]>()
  #historyLive = new Set<RenderState>()
  #historyMeasured = 0
  #historyRows = 0
  #historyDirty = false
  #deferredScroll?: DeferredScroll
  #snapshot: StreamSnapshot = {
    bottom: 0,
    historyLength: 0,
    scrollTop: 0,
    top: 1,
    virtual: false,
    visible: [],
  }
  #opts: StreamOptions
  #rowEnds: number[] = []
  #retained = 0
  /** 0 = follow live bottom; otherwise 1-based top row inside history. */
  #scrollTop = 0
  #scrollAnim?: { cancel: () => void }
  #scrollSequence = 0
  #pageScrollDirection = 0
  #pageScrollTimes: number[] = []

  constructor(renderer: Renderer, opts: Partial<StreamOptions> = {}) {
    super(renderer)
    this.#opts = {
      fixedFooterHeight: opts.fixedFooterHeight ?? 0,
      maxLive: opts.maxLive ?? 3,
    }
    this.emitScroll = throttle(this.emitScroll.bind(this), 1000 / 60)
  }

  get bounds(): { top: number; bottom: number } {
    return { bottom: this.terminal.scrollBottom, top: 1 }
  }

  get terminal(): Terminal {
    return this.$r.terminal
  }

  /**
   * Append `node` as the new live tail. The previous tail is frozen —
   * it stops receiving re-renders even if its state mutates.
   *
   * Function form: `append(() => node)` runs the function inside a
   * fresh Owner scope (so `signal` / `effect` / `onCleanup` /
   * `provideContext` inside `fn` attach to that scope) and appends the
   * returned Node. The Owner disposes when the Node unmounts.
   */
  append<N extends Node>(node: () => N): N {
    const state = this.#createState(node)
    this.#state.push(state)
    this.#mountLive(state.live)
    this.invalidate()
    return state.live.node
  }

  /**
   * Register older entries (oldest first) without creating their nodes.
   * A factory can return multiple nodes to render in order under one key;
   * an empty array contributes no rows.
   * Fullscreen history caches projections on demand, leaving gaps between
   * visited ranges. Gaps use the average measured entry height for document
   * coordinates and scroll events, but are never painted.
   */
  prependDeferred(entries: readonly DeferredEntry[]): void {
    if (!this.terminal.altScreen) throw new Error("Deferred stream entries require fullscreen")
    if (entries.length === 0) return
    this.#history = [...entries.map((entry) => ({ ...entry, index: 0 })), ...this.#history]
    this.#historyDirty = true
    this.invalidate()
  }

  #createState<N extends Node>(node: () => N): RenderState & { live: LiveState & { node: N } } {
    // Each appended subtree gets its own Suspense boundary so
    // `createRender` (called per state during render) can drain
    // pending `createAsync` work before its rows commit to scrollback.
    // The boundary is provided inside the new Owner scope so
    // descendants find it via `useContext(SuspenseContext)`.
    const boundary = createSuspenseBoundary()
    const resolved = withOwner(this.$r.rootOwner, () =>
      createNode(() => {
        provideContext(SuspenseContext, boundary)
        return node()
      })
    )

    const invalidate = () => {
      live.dirty = true
      this.invalidate()
    }

    const live = {
      boundary,
      dirty: true,
      freeze: () => {
        if (resolved.mounted) resolved.unmount()
        resolved.off("invalidate", invalidate)
      },
      node: resolved,
    }
    resolved.on("invalidate", invalidate)
    return { commit: 0, committedRows: [], id: resolved.id, live, visibleRows: [] }
  }

  #mountLive(live: LiveState): void {
    const ctx = this.mountCtx
    if (this.running && ctx) live.node.mount(ctx)
  }

  /** How many rows the live region may occupy. */
  get liveHeight(): number {
    return this.terminal.scrollBottom
  }

  /** Wait for pending stream work, or until the renderer stops. */
  async waitIdle(): Promise<void> {
    if (!this.running || !this.pending) return
    await new Promise<void>((resolve) => {
      const done = () => {
        this.off("idle", done)
        this.$r.off("stop", done)
        resolve()
      }
      this.on("idle", done)
      this.$r.on("stop", done)
    })
  }

  /**
   * Rows currently painted in the live region, top-to-bottom. Bottom
   * of the returned array aligns with `terminal.scrollBottom`. Exposed
   * so the overlay surface can restore what it drew over.
   */
  get rows(): readonly string[] {
    return this.#snapshot.visible
  }

  getRow(row: number): string | undefined {
    if (!Number.isInteger(row) || row < 1) return
    const result = this.#entries(row - 1, row).next().value
    if (!result?.state) return
    return this.#stateRow(result.state, row - 1 - result.base, false)
  }

  #stateRow(state: RenderState, offset: number, managed: boolean): string {
    if (managed && state.graphics) return state.graphics.rows[offset]
    if (offset < state.committedRows.length) return state.committedRows[offset]
    return state.visibleRows[offset - state.committedRows.length]
  }

  #sliceRows(start: number, count: number, managed: boolean): string[] {
    const rows: string[] = []
    const last = start + count
    for (const { base, end, state } of this.#entries(start, last)) {
      for (let row = Math.max(start, base); row < Math.min(end, last); row++) {
        rows.push(state ? this.#stateRow(state, row - base, managed) : "")
      }
    }
    return rows
  }

  *#entries(start: number, last: number) {
    const { entries, ends } = this.#historyLayout
    for (let i = entryAt(ends, start); i < entries.length; i++) {
      const base = ends[i - 1] ?? 0
      if (base >= last) return
      if (ends[i] > base) yield { base, end: ends[i], state: entries[i].state }
    }
    const prefix = ends.at(-1) ?? 0
    for (let i = entryAt(this.#rowEnds, start - prefix); i < this.#rowEnds.length; i++) {
      const base = prefix + (this.#rowEnds[i - 1] ?? 0)
      if (base >= last) return
      const end = prefix + this.#rowEnds[i]
      if (end > base) yield { base, end, state: this.#state[i] }
    }
  }

  #projectPlacements(start: number, length: number, top: number): Map<string, ScreenPlacement> {
    const placements = new Map<string, ScreenPlacement>()
    const end = start + length
    for (const { base, state } of this.#entries(start, end)) {
      if (!state) continue
      for (const p of state.graphics?.placements ?? []) {
        const anchor = base + p.offset
        const first = Math.max(anchor, start)
        const last = Math.min(anchor + Math.max(1, p.height), end)
        if (first >= last) continue
        const placement =
          first === anchor && last === anchor + Math.max(1, p.height)
            ? p
            : cropDirectPlacement(p, first - anchor, last - first)
        if (!placement) continue
        const key = `${state.id}:${p.image}:${p.id}`
        // Virtual copies must not relocate placements in native scrollback.
        const screenId = this.terminal.altScreen
          ? p.id
          : (this.#snapshot.placements?.get(key)?.screenId ?? String(allocatePlacementId()))
        placements.set(key, { ...placement, row: top + first - start, screenId })
      }
    }
    return placements
  }

  fromScreen(point: Point): Point | undefined {
    const { top, visible, scrollTop } = this.#snapshot
    if (point.row < top || point.row >= top + visible.length) return
    return { col: point.col, row: scrollTop + point.row - top }
  }

  toScreen(point: Point): Point | undefined {
    const { top, scrollTop } = this.#snapshot
    const offset = point.row - scrollTop
    return { col: point.col, row: top + offset }
  }

  get #historyLength(): number {
    return this.#snapshot.historyLength
  }

  emitScroll(): void {
    setImmediate(() => {
      void this.emit("scroll", {
        below:
          this.#scrollTop === 0
            ? 0
            : Math.max(0, this.#historyLength - this.#scrollTop - this.liveHeight + 1),
        offset: this.#scrollTop === 0 ? this.#historyLength : this.#scrollTop,
        total: this.#historyLength,
      })
    })
  }

  scroll(lines = 0.5): Promise<void> {
    const sequence = ++this.#scrollSequence
    const amount = Math.trunc(Math.abs(lines) < 1 ? lines * this.liveHeight : lines)
    if (this.#history.length && Math.abs(lines) < 1 && Math.abs(amount) > 1) {
      const direction = Math.sign(amount)
      const now = performance.now()
      if (direction !== this.#pageScrollDirection) this.#pageScrollTimes = []
      this.#pageScrollDirection = direction
      this.#pageScrollTimes.push(now)
      this.#pageScrollTimes = this.#pageScrollTimes.filter((time) => now - time < 1000).slice(-3)
      const duration = this.#pageScrollTimes.length === 3 ? FAST_SCROLL_DURATION : SCROLL_DURATION
      return this.#scrollRows(amount, sequence, duration)
    }
    return this.#scroll(amount)
  }

  async #scrollRows(amount: number, sequence: number, duration: number): Promise<void> {
    const direction = Math.sign(amount)
    const count = Math.abs(amount)
    const start = performance.now()
    const interval = duration / (count - 1)
    for (let i = 0; i < count && sequence === this.#scrollSequence; i++) {
      // Pace the whole gesture; time spent rendering counts toward the next step.
      const delay = start + i * interval - performance.now()
      if (delay > 0) {
        // oxlint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve) => setTimeout(resolve, delay))
        if (sequence !== this.#scrollSequence) return
      }
      // oxlint-disable-next-line no-await-in-loop
      await this.#scroll(direction, true)
      // oxlint-disable-next-line no-await-in-loop
      await this.$r.render()
    }
  }

  #scroll(amount: number, immediate = false): Promise<void> {
    if (amount === 0) return Promise.resolve()

    const maxTop = Math.max(1, this.#historyLength - this.liveHeight + 1)
    const current = this.#scrollTop === 0 ? maxTop : this.#scrollTop
    const target = Math.max(1, Math.min(maxTop, current + amount))
    if (this.#history.length > 0) {
      if (this.#deferredScroll || this.#historyDirty)
        return this.#scrollDeferred(amount, undefined, immediate)
      // Only animate through measured rows. Crossing a gap first resolves
      // the movement in actual rows, not in the gap's estimated height.
      if (!this.#canAnimate(current, target))
        return this.#scrollDeferred(amount, undefined, immediate)
    }
    if (!immediate) return this.#animateScroll(current, target)
    this.#scrollAnim?.cancel()
    if (target !== current) {
      this.#scrollTop = target >= maxTop ? 0 : target
      this.emitScroll()
      this.invalidate()
    }
    return Promise.resolve()
  }

  #canAnimate(from: number, to: number): boolean {
    const start = Math.min(from, to) - 1
    const end = Math.max(from, to) - 1 + this.liveHeight
    for (const { state } of this.#entries(start, end)) {
      if (!state) return false
    }
    return true
  }

  #animateScroll(current: number, target: number): Promise<void> {
    if (target === current) return Promise.resolve()

    this.#scrollAnim?.cancel()

    const ret = Promise.withResolvers<void>()

    const delta = Math.abs(target - current)
    const dir = Math.sign(target - current)
    const stepTime = Math.max(8, Math.min(16, SCROLL_DURATION / delta))
    const stepAmount = Math.max(1, Math.ceil(delta / Math.ceil(SCROLL_DURATION / stepTime)))

    const tick = () => {
      const lastTop = Math.max(1, this.#historyLength - this.liveHeight + 1)
      const top = this.#scrollTop === 0 ? lastTop : this.#scrollTop
      const destination = this.#history.length ? Math.min(target, lastTop) : target
      const remaining = Math.abs(destination - top)
      if (remaining === 0) {
        this.#scrollTop = destination >= lastTop ? 0 : destination
        this.emitScroll()
        ret.resolve()
        this.#scrollAnim = undefined
        return
      }

      const step = Math.min(stepAmount, remaining)
      const next = top + (this.#history.length ? Math.sign(destination - top) : dir) * step
      this.#scrollTop = next >= lastTop ? 0 : next
      this.emitScroll()
      this.invalidate()

      const t = setTimeout(tick, stepTime)
      t.unref()
      this.#scrollAnim = {
        cancel: () => {
          clearTimeout(t)
          ret.resolve()
          this.#scrollAnim = undefined
        },
      }
    }

    tick()
    return ret.promise
  }

  #scrollDeferred(delta: number, edge?: DeferredScroll["edge"], immediate = false): Promise<void> {
    this.#scrollAnim?.cancel()
    if (edge) this.#cancelDeferredScroll()
    const request = this.#deferredScroll ?? { delta: 0, done: Promise.withResolvers<void>(), edge }
    this.#deferredScroll = request
    request.delta += delta
    request.immediate = immediate
    this.invalidate()
    return request.done.promise
  }

  #cancelDeferredScroll(): void {
    this.#deferredScroll?.done.resolve()
    this.#deferredScroll = undefined
  }

  async scrollBottom(): Promise<void> {
    this.#scrollSequence++
    if (this.#history.length > 0) {
      if (this.#scrollTop !== 0 || this.#deferredScroll) await this.#scrollDeferred(0, "bottom")
      return
    }
    this.#cancelDeferredScroll()
    if (this.#scrollTop === 0) return
    await this.scroll(Math.max(1, this.#historyLength - this.liveHeight + 1))
    if (this.#scrollTop === 0) return // Already at target
    if (this.#scrollAnim) return // Another scroll started during the scroll-bottom animation; don't override it with a hard jump
    this.#scrollTop = 0
    this.emitScroll()
    this.invalidate()
  }

  scrollTop(): Promise<void> {
    this.#scrollSequence++
    if (this.#history.length > 0) return this.#scrollDeferred(0, "top")
    return this.scroll(-this.#historyLength + 1)
  }

  scrollUp(lines = 0.5): Promise<void> {
    return this.scroll(-lines)
  }

  scrollDown(lines = 0.5): Promise<void> {
    return this.scroll(lines)
  }

  async #renderState(s: RenderState, ctx: RenderCtx): Promise<void> {
    const live = s.live
    if (!live) return
    // Once rows have committed, keep their original layout width so row
    // offsets still apply to the uncommitted part of the node.
    const prev = s.rows ?? []
    const width = s.commit === 0 ? ctx.width : (s.width ?? ctx.width)
    const frozen = prev.slice(0, s.commit)
    live.dirty = false
    const rendered = await live.node.render(width === ctx.width ? ctx : { ...ctx, width })
    if (s.grouped) {
      let end = 0
      const blocks = live.node.children.map((child) => (end += child.renderHeight ?? 0))
      if (
        end === rendered.length &&
        (blocks.length !== s.blocks?.length || blocks.some((value, i) => value !== s.blocks?.[i]))
      ) {
        s.blocks = blocks
        this.#historyDirty = true
      }
    }
    const mutableStart = s.commit === 0 ? 0 : findFrozenPrefixEnd(rendered, frozen)
    s.width = width
    s.rows = [...frozen, ...rendered.slice(mutableStart)]
  }

  #project(ctx: RenderCtx): { commitLimit: number; rows: string[]; ends: number[] } {
    // Push sticky nodes to the end so they paint last and end up at the bottom
    const states: RenderState[] = []
    const sticky: RenderState[] = []
    for (const s of this.#state.slice(this.#retained)) {
      if (s.live?.node.state.sticky) sticky.push(s)
      else states.push(s)
    }
    this.#state.splice(this.#retained, states.length + sticky.length, ...states, ...sticky)

    const rows: string[] = []
    const ends: number[] = []
    let commitLimit: number | undefined
    let total = this.#rowEnds[this.#retained - 1] ?? 0
    this.#rowEnds.length = this.#retained
    for (const s of this.#state.slice(this.#retained)) {
      const live = s.live
      if (
        commitLimit === undefined &&
        live &&
        (live.boundary.active() || live.dirty || live.node.state.sticky)
      )
        commitLimit = rows.length
      const start = rows.length
      const narrow = (s.width ?? ctx.width) > ctx.width
      for (const row of s.rows?.slice(s.commit) ?? []) {
        if (narrow) rows.push(...formatText(row.trimEnd(), { width: ctx.width, wrap: "char" }))
        else rows.push(row)
        ends.push(rows.length)
      }
      s.visibleRows = rows.slice(start)
      this.#projectGraphics(s)
      total += s.committedRows.length + s.visibleRows.length
      this.#rowEnds.push(total)
    }
    return { commitLimit: commitLimit ?? rows.length, ends, rows }
  }

  #projectGraphics(state: RenderState): void {
    const support = getKitty()?.support
    if (!support || support.inline) return
    const source = [...state.committedRows, ...state.visibleRows]
    if (
      !state.graphics ||
      source.length !== state.graphics.source.length ||
      source.some((row, i) => row !== state.graphics?.source[i])
    )
      state.graphics = parsePlacementRows(source)
  }

  #historyAnchor(row: number): HistoryAnchor {
    const { ends, entries } = this.#historyLayout
    const index = entryAt(ends, row)
    const entry = entries[index]
    const offset = row - (ends[index - 1] ?? 0)
    const blocks = index < entries.length ? this.#historyBlocks.get(entry) : undefined
    const block = blocks ? entryAt(blocks, offset) : 0
    return {
      block:
        blocks && block < blocks.length
          ? { index: block, offset: offset - (blocks[block - 1] ?? 0) }
          : undefined,
      entry,
      offset,
    }
  }

  #historyCoordinate(anchor: HistoryAnchor): number {
    const { ends } = this.#historyLayout
    const index = anchor.entry?.index ?? ends.length
    const base = ends[index - 1] ?? 0
    const height = ends[index] - base
    return (
      base +
      (anchor.entry
        ? Math.min(this.#historyOffset(anchor), Math.max(0, height - 1))
        : anchor.offset)
    )
  }

  #historyOffset(anchor: HistoryAnchor): number {
    const blocks = anchor.entry?.state?.blocks
    const block = anchor.block
    if (!blocks || !block || block.index >= blocks.length) return anchor.offset
    const start = blocks[block.index - 1] ?? 0
    return start + Math.min(block.offset, Math.max(0, blocks[block.index] - start - 1))
  }

  #cacheHistoryRows(state: RenderState): void {
    const height = state.visibleRows.length
    state.visibleRows = state.rows ?? []
    this.#historyRows += state.visibleRows.length - height
    this.#historyDirty ||= state.visibleRows.length !== height
    this.#projectGraphics(state)
  }

  #releaseHistoryOutside(start: number, height: number): void {
    // Keep nearby instances around during small scrolls without preloading them.
    const keep = new Set<RenderState>()
    for (const { state } of this.#entries(Math.max(0, start - 2), start + height + 2)) {
      if (state) keep.add(state)
    }
    for (const state of this.#historyLive) {
      if (keep.has(state) && !state.empty) continue
      this.#releaseHistoryState(state)
    }
  }

  #releaseHistoryState(state: RenderState): void {
    state.live?.freeze()
    state.live = undefined
    state.rows = undefined
    this.#historyLive.delete(state)
  }

  async #loadHistoryEntry(
    entry: HistoryEntry,
    ctx: RenderCtx,
    current: () => boolean
  ): Promise<number> {
    const previous = entry.state
    if (previous && (previous.live || previous.empty)) return previous.visibleRows.length
    let grouped = false
    let empty = false
    const state = this.#createState(() => {
      const nodes = entry.create()
      if (nodes instanceof Node) return nodes
      grouped = true
      empty = nodes.length === 0
      return fragment(...nodes)
    })
    state.empty = empty
    state.grouped = grouped
    try {
      this.#mountLive(state.live)
      await this.#renderState(state, ctx)
    } catch (error) {
      state.live.freeze()
      throw error
    }
    await Promise.resolve()
    if (!current()) {
      state.live.freeze()
      return 0
    }
    entry.state = state
    if (previous) state.visibleRows = previous.visibleRows
    else {
      this.#historyMeasured++
      this.#historyDirty = true
    }
    this.#historyLive.add(state)
    this.#cacheHistoryRows(state)
    if (this.$r.debug) this.$r.stats.inc("stream-materialized")
    return state.visibleRows.length
  }

  async #fillHistory(
    ctx: RenderCtx,
    old: StreamSnapshot,
    current: () => boolean
  ): Promise<
    | { anchor?: HistoryAnchor; cursor?: HistoryCursor; inset?: number; request?: DeferredScroll }
    | undefined
  > {
    // Follow the tail by measuring backwards. Other viewports use an
    // entry+row anchor, so measuring a gap cannot move the visible content.
    const tailRows = this.#rowEnds.at(-1) ?? 0
    const height = this.liveHeight

    while (current()) {
      const history = this.#history
      const tail = history.length
      const top = this.#scrollTop
      const request = this.#deferredScroll
      // Animation can advance the document coordinate before a frame paints.
      // Rebase that movement from the painted viewport when the layout changes.
      const reflow = this.#historyDirty && old.virtual && top > 0 && !request?.edge
      const baseTop = reflow ? old.scrollTop : top
      let anchor = baseTop ? this.#historyAnchor(baseTop - 1) : undefined
      let inset = 0
      if (!request?.edge && old.virtual && baseTop === old.scrollTop) {
        // A partly visible entry may grow after paint (e.g. an attachment).
        // Keep the next visible entry start at its previous screen row.
        const { ends } = this.#historyLayout
        const start = baseTop - 1
        const index = entryAt(ends, start)
        const next = ends[index]
        const oldHeight = next - (ends[index - 1] ?? 0)
        const grew = (anchor?.entry?.state?.visibleRows.length ?? 0) > oldHeight
        if (next > start && next < start + old.visible.length && (anchor?.offset || grew)) {
          anchor = this.#historyAnchor(next)
          inset = next - start
        }
      }
      const requestedDelta = request?.delta ?? 0
      const delta = requestedDelta + top - baseTop
      const stable = () =>
        current() &&
        history === this.#history &&
        top === this.#scrollTop &&
        request === this.#deferredScroll &&
        requestedDelta === (request?.delta ?? 0)
      const viewport = {
        height,
        load: (index: number) => this.#loadHistoryEntry(history[index], ctx, current),
        stable,
        tail,
        tailRows,
      }

      const follow = request?.edge === "bottom" || (!request?.edge && !anchor)
      let cursor: HistoryCursor
      if (follow) {
        if (delta >= 0) {
          // oxlint-disable-next-line no-await-in-loop
          await historyBottom(viewport)
          if (stable()) return { anchor, request }
          continue
        }
        // oxlint-disable-next-line no-await-in-loop
        cursor = await historyBottom(viewport)
      } else if (request?.edge === "top") cursor = { index: 0, offset: 0 }
      else {
        let index = tail
        if (anchor?.entry) {
          index =
            history === this.#historyLayout.entries
              ? anchor.entry.index
              : history.indexOf(anchor.entry)
        }
        // Resolve the anchor against the revived layout, not its cached rows.
        // An image can add rows above the anchored block during this load.
        if (index < tail) {
          // oxlint-disable-next-line no-await-in-loop
          await viewport.load(index)
          if (!stable()) continue
        }
        cursor = { index, offset: anchor ? this.#historyOffset(anchor) : 0 }
        const state = history[cursor.index]?.state
        if (state)
          cursor.offset = Math.min(cursor.offset, Math.max(0, state.visibleRows.length - 1))
      }

      cursor.offset += delta - inset
      // oxlint-disable-next-line no-await-in-loop
      const destination = await measureViewport(viewport, cursor)
      if (stable()) return { anchor, cursor: destination, inset, request }
    }
  }

  async #prepareHistory(ctx: RenderCtx, old: StreamSnapshot, current: () => boolean) {
    let rebased = 0
    let request: DeferredScroll | undefined
    let animation: { from: number; to: number } | undefined
    if (this.#history.length > 0) {
      const historyLive = [...this.#historyLive]
      await Promise.all(historyLive.map((s) => this.#renderState(s, ctx)))
      if (!current()) return
      for (const s of historyLive) this.#cacheHistoryRows(s)

      const result = await this.#fillHistory(ctx, old, current)
      if (!result || !current()) return
      request = result.request
      if (this.#historyDirty) {
        const oldTop = this.#historyAnchor(Math.max(0, old.scrollTop - 1))
        const selection = this.$r.selection.selection
        const from =
          selection?.surface === "stream" ? this.#historyAnchor(selection.from.row - 1) : undefined
        const to = from && selection ? this.#historyAnchor(selection.to.row - 1) : undefined
        this.#scrollAnim?.cancel()
        this.#historyLayout = indexHistory(this.#history, this.#historyRows, this.#historyMeasured)
        this.#historyBlocks.clear()
        for (const entry of this.#history) {
          if (entry.state?.blocks) this.#historyBlocks.set(entry, entry.state.blocks)
        }
        this.#historyDirty = false
        rebased = this.#historyCoordinate(oldTop) + 1 - old.scrollTop
        if (selection && from && to)
          this.$r.selection.selection = {
            ...selection,
            from: { ...selection.from, row: this.#historyCoordinate(from) + 1 },
            to: { ...selection.to, row: this.#historyCoordinate(to) + 1 },
          }
      }
      const { anchor, cursor, inset = 0 } = result
      const { ends } = this.#historyLayout
      const max = Math.max(
        1,
        (ends.at(-1) ?? 0) + (this.#rowEnds.at(-1) ?? 0) - this.liveHeight + 1
      )
      const to = cursor ? (ends[cursor.index - 1] ?? 0) + cursor.offset + 1 : max
      const from = anchor
        ? Math.max(1, Math.min(max, this.#historyCoordinate(anchor) + 1 - inset))
        : max
      if (
        request &&
        !request.edge &&
        !request.immediate &&
        from !== to &&
        this.#canAnimate(from, to)
      ) {
        animation = { from, to }
        this.#scrollTop = from
      } else this.#scrollTop = to
      if (this.#scrollTop >= max) this.#scrollTop = 0
    }

    return { animation, rebased, request }
  }

  #planCommits({
    commitLimit,
    ends,
    rows: allRows,
  }: {
    commitLimit: number
    ends: number[]
    rows: string[]
  }) {
    // Commit threshold = the *full terminal minus the baseline footer
    // height*. Steady state (footer == fixedFooterHeight) keeps
    // scrollback exactly contiguous with the visible region — no
    // hidden rows. Footer growth above baseline (autocomplete) still
    // hides rows temporarily but they're recoverable when the footer
    // shrinks back. `fixedFooterHeight = 0` reduces to "commit at the
    // full terminal" (old behavior).
    const commitThreshold = Math.max(1, this.terminal.rows - this.#opts.fixedFooterHeight)
    const target = Math.min(commitLimit, allRows.length - commitThreshold)
    // Never commit only half of a source row after projecting it to a narrower screen.
    const firstUncommitted = ends.findIndex((end) => end > target)
    const count = firstUncommitted === -1 ? ends.length : firstUncommitted
    const liveStart = count > 0 ? ends[count - 1] : 0
    const commit = allRows.slice(0, liveStart)
    return { commit, count, liveStart }
  }

  async _render(frame: RenderFrame): Promise<void> {
    const ctx = this.$r.ctx
    const state = this.#state
    const mountCtx = this.mountCtx
    const current = () => state === this.#state && mountCtx === this.mountCtx
    // Node.render() owns invalidation; clean nodes return their cached rows.
    await Promise.all(state.slice(this.#retained).map((s) => this.#renderState(s, ctx)))
    if (!current()) return
    // Allow synchronously-resolved async resources to invalidate fallback
    // rows before deciding which rows can commit.
    await Promise.resolve()
    if (!current()) return
    const projection = this.#project(ctx)
    const old = this.#snapshot
    const viewport = await this.#prepareHistory(ctx, old, current)
    if (!viewport || !current()) return
    const { animation, rebased, request } = viewport

    const historyLength = (this.#historyLayout.ends.at(-1) ?? 0) + (this.#rowEnds.at(-1) ?? 0)
    if (this.$r.debug) {
      const stats = this.$r.stats
      stats.set("stream-deferred", this.#history.length - this.#historyMeasured)
      stats.set("stream-loaded", this.#state.length + this.#historyMeasured)
      stats.set("stream-rows", historyLength)
    }

    const { ends, rows: allRows } = projection
    const liveHeight = this.liveHeight

    const { commit, count, liveStart } = this.#planCommits(projection)
    const maxTop = Math.max(1, historyLength - liveHeight + 1)
    if (this.#scrollTop > maxTop) this.#scrollTop = 0

    const historyChanged = this.#historyLength !== historyLength
    const managed = this.#scrollTop > 0 || this.terminal.altScreen
    const support = getKitty()?.support
    const direct = support?.inline ? undefined : support
    const start = (this.#scrollTop || maxTop) - 1
    if (request || (historyChanged && (this.#scrollTop > 0 || this.#history.length > 0)))
      this.emitScroll()
    const newVisible = managed
      ? this.#sliceRows(start, liveHeight, !!direct)
      : allRows.slice(Math.max(liveStart, allRows.length - liveHeight))
    const top = liveHeight - newVisible.length + 1
    const placements =
      managed && direct ? this.#projectPlacements(start, newVisible.length, top) : undefined

    const next: StreamSnapshot = {
      bottom: liveHeight,
      historyLength,
      placements,
      scrollTop: this.#scrollTop === 0 ? maxTop : this.#scrollTop,
      top,
      virtual: this.#scrollTop > 0,
      visible: newVisible,
    }

    const plan: StreamRenderPlan = {
      commit,
      frame,
      next,
      old,
      rebased,
    }

    this.#paint(plan, direct)

    this.#snapshot = next
    this.#advanceCommits(count, ends)
    this.#releaseCommittedNodes()
    if (this.#historyLive.size) this.#releaseHistoryOutside(start, liveHeight)

    if (request && request === this.#deferredScroll) {
      this.#deferredScroll = undefined
      if (animation)
        void this.#animateScroll(animation.from, animation.to).then(request.done.resolve)
      else request.done.resolve()
    }
    if (!this.pending) void this.emit("idle")
  }

  #paint(plan: StreamRenderPlan, support?: DirectKittySupport): void {
    const stats = this.$r.debug ? this.$r.stats : undefined
    stats?.set("kgp-visible", plan.next.placements?.size ?? 0)
    for (const [key, p] of plan.old.placements ?? []) {
      const next = plan.next.placements?.get(key)
      if (next && !(support?.needsPlacementDelete && p.seq !== next.seq)) continue
      stats?.inc("kgp-delete")
      plan.frame.queue((terminal) => terminal.write(deleteDirectPlacement(p, p.screenId)))
    }

    // In normal screen mode, committed rows are promoted to the terminal's
    // native scrollback. In alt-screen mode the stream retains its own
    // history, so there is nothing to promote.
    if (!this.terminal.altScreen) this.#commitToScrollback(plan)

    this.#clearAboveVisible(plan)
    const delta = this.#paintVirtualScroll(plan, support?.nativeScroll === true)
    this.#paintVisible(plan)
    for (const [key, p] of plan.next.placements ?? []) {
      const old = plan.old.placements?.get(key)
      if (
        (this.terminal.altScreen || plan.commit.length === 0) &&
        plan.old.visible.length > 0 &&
        plan.old.bottom === plan.next.bottom &&
        old?.row === p.row + delta &&
        (delta === 0 || p.nativeScroll) &&
        old.col === p.col &&
        old.seq === p.seq
      ) {
        stats?.inc(delta === 0 ? "kgp-unchanged" : "kgp-native-scroll")
        continue
      }
      stats?.inc(old ? "kgp-update" : "kgp-place")
      plan.frame.flush()
      const seq = encodeDirectPlacement(p, p.screenId)
      plan.frame.queue((terminal) =>
        terminal.write(`\x1b7${terminal.moveTo(p.row, p.col)}${seq}\x1b8`)
      )
    }
  }

  #commitToScrollback(plan: StreamRenderPlan): void {
    // Paint each batch of to-be-committed rows at the top of the scroll
    // region, then \n them off. Batched because the scroll region only has
    // `liveHeight` rows.
    let i = 0
    while (i < plan.commit.length) {
      const batch = Math.min(plan.commit.length - i, plan.next.bottom)
      for (let j = 0; j < batch; j++) {
        const row = 1 + j
        const content = plan.commit[i + j]
        plan.frame.set(row, content)
      }
      plan.frame.scrollUp(1, plan.next.bottom, batch, (terminal) => {
        terminal.write(terminal.moveTo(plan.next.bottom, 1))
        for (let j = 0; j < batch; j++) terminal.write("\n")
      })
      i += batch
    }
  }

  #clearAboveVisible(plan: StreamRenderPlan): void {
    // Layout shifts and \n commits can leave ghost content above the new
    // bottom-anchored stream paint area. Clear it explicitly.
    const clearTop =
      plan.old.bottom !== plan.next.bottom ? Math.max(1, Math.min(plan.old.top, plan.next.top)) : 1
    for (let r = clearTop; r < plan.next.top; r++) {
      if (r < 1 || r > plan.next.bottom) continue
      plan.frame.clear(r)
    }
  }

  #paintVirtualScroll(plan: StreamRenderPlan, nativeImageScroll: boolean): number {
    if (!nativeImageScroll && (plan.old.placements?.size || plan.next.placements?.size)) return 0
    if (plan.commit.length > 0) return 0
    if (!plan.old.virtual || !plan.next.virtual) return 0
    if (plan.old.bottom !== plan.next.bottom) return 0
    if (plan.old.visible.length !== plan.next.visible.length) return 0
    if (plan.next.visible.length === 0) return 0

    const delta = plan.next.scrollTop - plan.old.scrollTop - plan.rebased
    const lines = Math.abs(delta)
    if (lines === 0 || lines >= plan.next.visible.length) return 0

    if (delta > 0) {
      plan.frame.scrollUp(1, plan.next.bottom, lines, (terminal) => {
        terminal.write(terminal.scrollUp(lines))
      })
    } else {
      plan.frame.scrollDown(1, plan.next.bottom, lines, (terminal) => {
        // Zellij ignores SD when the cursor is outside the scroll region.
        terminal.write(terminal.moveTo(1, 1) + terminal.scrollDown(lines))
      })
    }
    return delta
  }

  #paintVisible(plan: StreamRenderPlan): void {
    // Paint the visible region. In the steady streaming case this skips
    // every write except the last row.
    for (let k = 0; k < plan.next.visible.length; k++) {
      const row = plan.next.top + k
      plan.frame.set(row, plan.next.visible[k])
    }
  }

  #advanceCommits(count: number, ends: number[]): void {
    let committed = 0
    for (const s of this.#state.slice(this.#retained)) {
      if (committed >= count) break
      const n = Math.min(count - committed, Math.max(0, (s.rows?.length ?? 0) - s.commit))
      if (n === 0) continue
      const projected = ends[committed + n - 1] - (ends[committed - 1] ?? 0)
      s.committedRows.push(...s.visibleRows.splice(0, projected))
      s.commit += n
      committed += n
    }
  }

  #releaseCommittedNodes(): void {
    while (this.#retained < this.#state.length) {
      const state = this.#state[this.#retained]
      const live = state.live
      if (live && (live.boundary.active() || live.dirty || live.node.state.sticky)) break
      if (state.commit < (state.rows?.length ?? 0)) break
      live?.freeze()
      state.live = undefined
      state.rows = undefined
      this.#retained++
    }
  }

  get pending() {
    return this.active
  }

  get active() {
    return (
      this.#state.slice(this.#retained).some((s) => s.live?.boundary.active()) ||
      [...this.#historyLive].some((s) => s.live?.boundary.active())
    )
  }

  /**
   * Terminal was resized. Forget only the paint mirror that mapped stream
   * rows onto the old screen geometry. App scrollback and per-state commit
   * boundaries are preserved. Nodes that haven't committed reflow at the
   * new width; partially committed nodes retain their original layout.
   *
   * Paired with a screen-clear in the Renderer's resize handler — this
   * method only resets our mirror of what's on screen; the actual wipe
   * and re-establishment of DECSTBM lives in the terminal-level handler.
   */
  onResize(): void {
    this.resetPaint()
  }

  resetPaint(): void {
    this.#scrollSequence++
    this.#snapshot = {
      ...this.#snapshot,
      bottom: this.terminal.scrollBottom,
      scrollTop: 0,
      top: 1,
      virtual: false,
      visible: [],
    }
    this.#scrollAnim?.cancel()
    this.#cancelDeferredScroll()
    this.invalidate()
  }

  reset(opts: { keepNodes?: boolean } = {}): void {
    this.resetPaint()
    for (const s of this.#historyLive) s.live?.freeze()
    this.#history = []
    this.#historyLive.clear()
    this.#historyBlocks.clear()
    this.#historyLayout = { ends: [], entries: [] }
    this.#historyMeasured = 0
    this.#historyRows = 0
    this.#historyDirty = false
    this.#rowEnds = []
    this.#state = this.#state.slice(this.#retained)
    this.#retained = 0
    this.#snapshot.historyLength = 0
    this.#scrollTop = 0
    for (const s of this.#state) {
      s.commit = 0
      s.committedRows = []
    }
    if (!opts.keepNodes) {
      for (const s of this.#state) s.live?.freeze()
      this.#state = []
    }
  }

  protected mountAll(ctx: MountCtx): void {
    for (const s of this.#state) if (s.live && !s.live.node.mounted) s.live.node.mount(ctx)
    for (const s of this.#historyLive) if (s.live && !s.live.node.mounted) s.live.node.mount(ctx)
  }

  protected unmountAll(): void {
    this.#scrollSequence++
    this.#scrollAnim?.cancel()
    this.#cancelDeferredScroll()
    // Tracked state (`#state`) is preserved so a subsequent `onStart()`
    // finds the same tree and remounts it.
    for (const s of this.#state) if (s.live?.node.mounted) s.live.node.unmount()
    for (const s of this.#historyLive) if (s.live?.node.mounted) s.live.node.unmount()
  }
}
