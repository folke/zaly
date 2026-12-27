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
  unwrap,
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
import { entryAt, historyBottom, measureViewport } from "./stream-history.ts"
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

type StreamFactory = () => Node | readonly Node[]

export type StreamAppendOptions = {
  scrollback?: boolean
  revive?: boolean
}

interface StreamEntry {
  readonly appendIndex: number
  create?: StreamFactory
  scrollback: boolean
  revive: boolean
  state?: RenderState
  index: number
  indexedBlocks?: readonly number[]
  measuredHeight?: number
  groups?: StreamGroup[]
  groupTail?: { group?: string; index: number }
}

type StreamGroup = {
  group?: string
  visible: boolean
  index: number
}
type HistoryAnchor = {
  entry?: StreamEntry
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
const SCROLLBACK_BATCH = 8

export class Stream extends Surface<StreamEvents> {
  readonly type = "stream"
  #ordered: StreamEntry[] = []
  #appendIndex = 0
  #groupDirty = 0
  #groupDirtyEnd = 0
  #live = new Set<StreamEntry>()
  #rowEnds: number[] = []
  #moved = new Map<number, StreamEntry>()
  #indexDirty = 0
  #estimatedHeight = 1
  #measured = 0
  #measuredRows = 0
  #gaps = 0
  #commitIndex = 0
  #nativeCursor?: { entry: StreamEntry; rows: number }
  #catchUpIndex?: number
  #catchUpTimer?: ReturnType<typeof setImmediate>
  #catchUpReady = false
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

  /** Append one entry. The factory runs when the viewport or native scrollback needs it.
   * Revivable entries can recreate their widgets when revisited; native scrollback is immutable. */
  append(
    create: () => Node | readonly Node[],
    { scrollback = true, revive = false }: StreamAppendOptions = {}
  ): void {
    const entry: StreamEntry = {
      appendIndex: this.#appendIndex++,
      create,
      index: this.#ordered.length,
      revive,
      scrollback,
    }
    if (scrollback && !this.terminal.altScreen) this.#catchUpIndex ??= entry.index
    this.#ordered.push(entry)
    this.invalidate()
  }

  #createState(create: StreamFactory): RenderState & { live: LiveState } {
    let grouped = false
    let empty = false
    const boundary = createSuspenseBoundary()
    const resolved: Node = withOwner(this.$r.rootOwner, () =>
      createNode(() => {
        provideContext(SuspenseContext, boundary)
        const nodes = create()
        if (nodes instanceof Node) return nodes
        grouped = true
        empty = nodes.length === 0
        return fragment(...nodes)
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
        resolved.setGroupIdx(0)
        if (grouped) for (const child of resolved.children) child.setGroupIdx(0)
      },
      node: resolved,
    }
    resolved.on("invalidate", invalidate)
    return { commit: 0, committedRows: [], empty, grouped, id: resolved.id, live, visibleRows: [] }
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
    const ends = this.#rowEnds
    for (let i = entryAt(ends, start); i < ends.length; i++) {
      const base = ends[i - 1] ?? 0
      if (base >= last) return
      if (ends[i] > base) yield { base, end: ends[i], state: this.#ordered[i].state }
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
    if (this.#ordered.length && Math.abs(lines) < 1 && Math.abs(amount) > 1) {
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
      await this.$r.waitForPaint()
    }
  }

  #scroll(amount: number, immediate = false): Promise<void> {
    if (amount === 0) return Promise.resolve()

    const maxTop = Math.max(1, this.#historyLength - this.liveHeight + 1)
    const current = this.#scrollTop === 0 ? maxTop : this.#scrollTop
    const target = Math.max(1, Math.min(maxTop, current + amount))
    if (this.#ordered.length > 0) {
      if (this.#deferredScroll || this.#indexDirty < this.#ordered.length)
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
      const destination = this.#ordered.length ? Math.min(target, lastTop) : target
      const remaining = Math.abs(destination - top)
      if (remaining === 0) {
        this.#scrollTop = destination >= lastTop ? 0 : destination
        this.emitScroll()
        ret.resolve()
        this.#scrollAnim = undefined
        return
      }

      const step = Math.min(stepAmount, remaining)
      const next = top + (this.#ordered.length ? Math.sign(destination - top) : dir) * step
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
    if (this.#ordered.length > 0) {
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
    if (this.#ordered.length > 0) return this.#scrollDeferred(0, "top")
    return this.scroll(-this.#historyLength + 1)
  }

  scrollUp(lines = 0.5): Promise<void> {
    return this.scroll(-lines)
  }

  scrollDown(lines = 0.5): Promise<void> {
    return this.scroll(lines)
  }

  #captureGroups(entry: StreamEntry, state: RenderState): void {
    const live = state.live
    if (!live) return
    const nodes = state.grouped ? live.node.children : [live.node]
    const groups = nodes.map((node) =>
      node.with(() => ({
        group: unwrap(node.state.group),
        index: 0,
        visible: node.visible,
      }))
    )
    const previous = entry.groups
    if (
      previous?.length === groups.length &&
      groups.every(
        (group, i) => group.group === previous[i].group && group.visible === previous[i].visible
      )
    )
      return
    entry.groups = groups
    this.#groupDirty = Math.min(this.#groupDirty, entry.index)
    this.#groupDirtyEnd = Math.max(this.#groupDirtyEnd, entry.index)
  }

  #applyGroups(entry: StreamEntry, state: RenderState): void {
    const live = state.live
    if (!live) return
    const nodes = state.grouped ? live.node.children : [live.node]
    for (const [i, node] of nodes.entries()) node.setGroupIdx(entry.groups?.[i]?.index ?? 0)
  }

  #indexGroups(): void {
    let tail = this.#ordered[this.#groupDirty - 1]?.groupTail
    for (let i = this.#groupDirty; i < this.#ordered.length; i++) {
      const entry = this.#ordered[i]
      const previous = entry.groupTail
      // Unseen entries are boundaries. Do not materialize history just to find groups.
      if (!entry.groups) tail = { index: 0 }
      for (const group of entry.groups ?? []) {
        group.index = 0
        if (!group.visible) continue
        if (group.group !== undefined && group.group === tail?.group) group.index = tail.index + 1
        tail = { group: group.group, index: group.index }
      }
      entry.groupTail = tail
      if (entry.state) this.#applyGroups(entry, entry.state)
      // A boundary or unchanged tail stops propagation through the remaining history.
      if (
        i >= this.#groupDirtyEnd &&
        previous &&
        previous.group === tail?.group &&
        previous.index === tail?.index
      )
        break
    }
    this.#groupDirty = this.#ordered.length
    this.#groupDirtyEnd = 0
  }

  async #renderState(entry: StreamEntry, s: RenderState, ctx: RenderCtx): Promise<void> {
    const live = s.live
    if (!live) return
    this.#captureGroups(entry, s)
    this.#indexGroups()
    this.#applyGroups(entry, s)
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
      }
    }
    const mutableStart = s.commit === 0 ? 0 : findFrozenPrefixEnd(rendered, frozen)
    s.width = width
    s.rows = [...frozen, ...rendered.slice(mutableStart)]
  }

  #sticky(state?: RenderState): boolean {
    const node = state?.live?.node
    return (
      !!node &&
      (state.grouped ? node.children.some((child) => child.state.sticky) : !!node.state.sticky)
    )
  }

  #sortSticky(): boolean {
    // The partially committed entry is pinned along with the finalized prefix.
    const start = this.#commitIndex + (this.#ordered[this.#commitIndex]?.state?.commit ? 1 : 0)
    // Keep unclassified entries in append order with sticky entries until loaded.
    // Otherwise a full-height sticky tail can hide a new pending entry forever.
    const held = new Set<StreamEntry>()
    for (const entry of this.#live) {
      if (entry.scrollback && entry.index >= start && this.#sticky(entry.state)) held.add(entry)
    }
    if (!held.size) return false
    const isHeld = (entry: StreamEntry) => held.has(entry) || (entry.scrollback && !entry.state)
    // A stable tie keeps non-sticky output in display/completion order.
    const compare = (a: StreamEntry, b: StreamEntry) => {
      const first = isHeld(a)
      const second = isHeld(b)
      return Number(first) - Number(second) || (first ? a.appendIndex - b.appendIndex : 0)
    }
    let sorted = true
    for (let i = start + 1; i < this.#ordered.length; i++) {
      if (compare(this.#ordered[i - 1], this.#ordered[i]) <= 0) continue
      sorted = false
      break
    }
    if (sorted) return false
    const tail = this.#ordered.slice(start)
    const ordered = tail.toSorted(compare)
    for (let i = 0; i < tail.length; i++) {
      if (tail[i] === ordered[i]) continue
      if (start + i < this.#rowEnds.length && !this.#moved.has(start + i))
        this.#moved.set(start + i, tail[i])
      this.#ordered[start + i] = ordered[i]
      ordered[i].index = start + i
      this.#indexDirty = Math.min(this.#indexDirty, start + i)
      this.#groupDirty = Math.min(this.#groupDirty, start + i)
      this.#groupDirtyEnd = Math.max(this.#groupDirtyEnd, start + i)
    }
    return true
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
    const ends = this.#rowEnds
    const index = entryAt(ends, row)
    const entry = index < ends.length ? (this.#moved.get(index) ?? this.#ordered[index]) : undefined
    const offset = row - (ends[index - 1] ?? 0)
    const blocks = entry?.indexedBlocks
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
    const ends = this.#rowEnds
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

  #cacheRows(entry: StreamEntry, ctx: RenderCtx): void {
    const state = entry.state!
    const rows = state.rows?.slice(state.commit) ?? []
    state.visibleRows =
      (state.width ?? ctx.width) > ctx.width
        ? rows.flatMap((row) => formatText(row.trimEnd(), { width: ctx.width, wrap: "char" }))
        : rows
    const height = this.#height(entry)
    const previousHeight = entry.measuredHeight
    entry.measuredHeight = height
    if (previousHeight === undefined) this.#measured++
    this.#measuredRows += height - (previousHeight ?? 0)
    if (height !== previousHeight || state.blocks !== entry.indexedBlocks)
      this.#indexDirty = Math.min(this.#indexDirty, entry.index)
    this.#projectGraphics(state)
  }

  #height(entry: StreamEntry): number {
    return (entry.state?.committedRows.length ?? 0) + (entry.state?.visibleRows.length ?? 0)
  }

  #release(entry: StreamEntry): void {
    const state = entry.state
    if (!state?.live) return
    const live = state.live
    state.live = undefined
    state.rows = undefined
    this.#live.delete(entry)
    live.freeze()
    if (!entry.revive || state.empty) entry.create = undefined
  }

  async #loadEntry(entry: StreamEntry, ctx: RenderCtx, current: () => boolean): Promise<number> {
    const previous = entry.state
    if (previous?.live || !entry.create) return this.#height(entry)
    let state: RenderState & { live: LiveState }
    try {
      state = this.#createState(entry.create)
    } catch (error) {
      if (!current()) return 0
      // Keep the failure in the transcript without retrying the factory on every paint.
      entry.create = undefined
      entry.groups = [{ index: 0, visible: true }]
      this.#groupDirty = Math.min(this.#groupDirty, entry.index)
      this.#groupDirtyEnd = Math.max(this.#groupDirtyEnd, entry.index)
      this.#indexGroups()
      entry.state = {
        commit: 0,
        committedRows: [],
        id: previous?.id ?? 0,
        rows: [ctx.style.error("[Widget creation failed]".slice(0, ctx.width))],
        visibleRows: [],
        width: ctx.width,
      }
      this.#cacheRows(entry, ctx)
      this.$r.logger.error("Stream widget creation failed:", error)
      return this.#height(entry)
    }
    try {
      this.#mountLive(state.live)
      await this.#renderState(entry, state, ctx)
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
    this.#live.add(entry)
    this.#cacheRows(entry, ctx)
    if (this.$r.debug) this.$r.stats.inc("stream-materialized")
    return this.#height(entry)
  }

  async #renderLive(ctx: RenderCtx, current: () => boolean): Promise<void> {
    const live = [...this.#live]
    for (const entry of live) this.#captureGroups(entry, entry.state!)
    this.#indexGroups()
    await Promise.all(
      live.map(async (entry) => {
        await this.#renderState(entry, entry.state!, ctx)
        if (current()) this.#cacheRows(entry, ctx)
      })
    )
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
    const tailRows = 0
    const height = this.liveHeight

    while (current()) {
      const tail = this.#ordered.length
      const top = this.#scrollTop
      const request = this.#deferredScroll
      // Animation can advance the document coordinate before a frame paints.
      // Rebase that movement from the painted viewport when the layout changes.
      const reflow =
        this.#indexDirty < this.#ordered.length && old.virtual && top > 0 && !request?.edge
      const baseTop = reflow ? old.scrollTop : top
      let anchor = baseTop ? this.#historyAnchor(baseTop - 1) : undefined
      let inset = 0
      if (anchor?.offset && !request?.edge && old.virtual && baseTop === old.scrollTop) {
        // A partly visible entry may grow after paint (e.g. an attachment).
        // Keep the next visible entry start at its previous screen row.
        const ends = this.#rowEnds
        const start = baseTop - 1
        const index = entryAt(ends, start)
        const next = ends[index]
        if (next > start && next < start + old.visible.length) {
          anchor = this.#historyAnchor(next)
          inset = next - start
        }
      }
      const requestedDelta = request?.delta ?? 0
      const delta = requestedDelta + top - baseTop
      const stable = () =>
        current() &&
        tail === this.#ordered.length &&
        top === this.#scrollTop &&
        request === this.#deferredScroll &&
        requestedDelta === (request?.delta ?? 0)
      const viewport = {
        height,
        load: (index: number) => this.#loadEntry(this.#ordered[index], ctx, current),
        stable,
        tail,
        tailRows,
      }

      const follow = request?.edge === "bottom" || (!request?.edge && !anchor)
      let cursor: HistoryCursor | undefined
      if (follow) {
        // oxlint-disable-next-line no-await-in-loop
        const bottom = await historyBottom(viewport)
        if (!stable()) continue
        if (delta < 0) cursor = bottom
      } else if (request?.edge === "top") cursor = { index: 0, offset: 0 }
      else {
        const index = anchor?.entry?.index ?? tail
        // Resolve the anchor against the revived layout, not its cached rows.
        // An image can add rows above the anchored block during this load.
        if (index < tail) {
          // oxlint-disable-next-line no-await-in-loop
          await viewport.load(index)
          if (!stable()) continue
        }
        cursor = { index, offset: anchor ? this.#historyOffset(anchor) : 0 }
        if (index < tail)
          cursor.offset = Math.min(
            cursor.offset,
            Math.max(0, this.#height(this.#ordered[index]) - 1)
          )
      }

      let destination: HistoryCursor | undefined
      if (cursor) {
        cursor.offset += delta - inset
        // oxlint-disable-next-line no-await-in-loop
        destination = await measureViewport(viewport, cursor)
      }
      if (!stable()) continue
      // Newly materialized entries can now be classified. Settle their order before paint.
      if (this.#sortSticky()) {
        // oxlint-disable-next-line no-await-in-loop
        await this.#renderLive(ctx, current)
        continue
      }
      return { anchor, cursor: destination, inset, request }
    }
  }

  #indexHistory(): void {
    const average = Math.max(1, this.#measuredRows / (this.#measured || 1))
    const gaps = this.#ordered.length - this.#measured
    // Estimates affect every gap, but a fully measured prefix need not be rebuilt.
    if (gaps && (average !== this.#estimatedHeight || gaps !== this.#gaps)) this.#indexDirty = 0
    this.#estimatedHeight = average
    this.#gaps = gaps
    let end = this.#rowEnds[this.#indexDirty - 1] ?? 0
    for (let i = this.#indexDirty; i < this.#ordered.length; i++) {
      const entry = this.#ordered[i]
      entry.indexedBlocks = entry.state?.blocks
      end += entry.state ? this.#height(entry) : Math.round(average)
      this.#rowEnds[i] = end
    }
    this.#moved.clear()
    this.#indexDirty = this.#ordered.length
  }

  async #prepareHistory(ctx: RenderCtx, old: StreamSnapshot, current: () => boolean) {
    let rebased = 0
    let request: DeferredScroll | undefined
    let animation: { from: number; to: number } | undefined
    if (this.#ordered.length > 0) {
      const result = await this.#fillHistory(ctx, old, current)
      if (!result || !current()) return
      request = result.request
      if (this.#indexDirty < this.#ordered.length) {
        const oldTop = this.#historyAnchor(Math.max(0, old.scrollTop - 1))
        const selection = this.$r.selection.selection
        const from =
          selection?.surface === "stream" ? this.#historyAnchor(selection.from.row - 1) : undefined
        const to = from && selection ? this.#historyAnchor(selection.to.row - 1) : undefined
        this.#scrollAnim?.cancel()
        this.#indexHistory()
        rebased = this.#historyCoordinate(oldTop) + 1 - old.scrollTop
        if (selection && from && to)
          this.$r.selection.selection = {
            ...selection,
            from: { ...selection.from, row: this.#historyCoordinate(from) + 1 },
            to: { ...selection.to, row: this.#historyCoordinate(to) + 1 },
          }
      }
      const { anchor, cursor, inset = 0 } = result
      const ends = this.#rowEnds
      const max = Math.max(1, (ends.at(-1) ?? 0) - this.liveHeight + 1)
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

  #commitRows(): string[] {
    const commit: string[] = []
    const fullscreen = this.terminal.altScreen
    const threshold = Math.max(1, this.terminal.rows - this.#opts.fixedFooterHeight)
    let available =
      (this.#rowEnds.at(-1) ?? 0) -
      (this.#rowEnds[this.#commitIndex - 1] ?? 0) -
      threshold -
      (this.#ordered[this.#commitIndex]?.state?.committedRows.length ?? 0)
    // Native capacity excludes virtual-only entries, including unmeasured gaps.
    if (!fullscreen) {
      available = -threshold
      for (let i = this.#commitIndex; i < this.#ordered.length; i++) {
        const entry = this.#ordered[i]
        if (entry.scrollback) available += entry.state?.visibleRows.length ?? 0
      }
    }
    while (this.#commitIndex < this.#ordered.length) {
      const entry = this.#ordered[this.#commitIndex]
      const state = entry.state
      const live = state?.live
      if (
        live &&
        (live.boundary.active() || live.dirty || (entry.scrollback && this.#sticky(state)))
      )
        break
      if (!fullscreen && entry.scrollback) {
        if (!state) break
        const narrow = (state.width ?? this.$r.ctx.width) > this.$r.ctx.width
        let projected = 0
        let count = 0
        for (const row of state.rows?.slice(state.commit) ?? []) {
          const height = narrow
            ? formatText(row.trimEnd(), { width: this.$r.ctx.width, wrap: "char" }).length
            : 1
          if (projected + height > available) break
          projected += height
          count++
        }
        if (projected) {
          const rows = state.visibleRows.splice(0, projected)
          commit.push(...rows)
          state.committedRows.push(...rows)
          state.commit += count
          this.#nativeCursor = { entry, rows: state.committedRows.length }
          available -= projected
        }
        if (state.visibleRows.length) break
      } else if (fullscreen && entry.scrollback) {
        // Unloaded entries have no native rows to write or live work to wait for.
        const height =
          this.#rowEnds[this.#commitIndex] - (this.#rowEnds[this.#commitIndex - 1] ?? 0)
        if (height > available) break
        available -= height
      }
      this.#commitIndex++
      if (!entry.revive || state?.empty) this.#release(entry)
    }
    return commit
  }

  async _render(frame: RenderFrame): Promise<void> {
    const ctx = this.$r.ctx
    const ordered = this.#ordered
    const mountCtx = this.mountCtx
    const current = () => ordered === this.#ordered && mountCtx === this.mountCtx
    const old = this.#snapshot
    const catchUp = this.#catchUpReady
    this.#catchUpReady = false
    this.#sortSticky()
    await this.#renderLive(ctx, current)
    if (!current()) return
    await Promise.resolve()
    if (!current()) return
    this.#sortSticky()
    this.#indexGroups()
    const viewport = await this.#prepareHistory(ctx, old, current)
    if (!viewport || !current()) return
    const { animation, rebased, request } = viewport
    const historyLength = this.#rowEnds.at(-1) ?? 0
    if (this.$r.debug) {
      const stats = this.$r.stats
      stats.set("stream-deferred", ordered.length - this.#measured)
      stats.set("stream-loaded", this.#measured)
      stats.set("stream-rows", historyLength)
    }

    const liveHeight = this.liveHeight
    const commit = this.#commitRows()
    const maxTop = Math.max(1, historyLength - liveHeight + 1)
    if (this.#scrollTop > maxTop) this.#scrollTop = 0

    const historyChanged = this.#historyLength !== historyLength
    const managed = this.#scrollTop > 0 || this.terminal.altScreen
    const support = getKitty()?.support
    const direct = support?.inline ? undefined : support
    const start = (this.#scrollTop || maxTop) - 1
    if (request || (historyChanged && (this.#scrollTop > 0 || this.#ordered.length > 0)))
      this.emitScroll()
    const native = this.#nativeCursor
    const nativeStart = native
      ? (this.#rowEnds[native.entry.index - 1] ?? 0) +
        Math.min(native.rows, this.#height(native.entry))
      : 0
    const visibleStart = managed ? start : Math.max(start, nativeStart)
    const newVisible = this.#sliceRows(visibleStart, liveHeight, managed && !!direct)
    const top = liveHeight - newVisible.length + 1
    const placements =
      managed && direct ? this.#projectPlacements(start, newVisible.length, top) : undefined

    const next: StreamSnapshot = {
      bottom: liveHeight,
      historyLength,
      placements,
      scrollTop: visibleStart + 1,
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
    const first = entryAt(this.#rowEnds, Math.max(0, start - 2))
    const last = entryAt(this.#rowEnds, start + liveHeight + 1)
    for (const entry of this.#live) {
      if (entry.index >= this.#commitIndex) continue
      if (entry.index < first || entry.index > last || entry.state?.empty) this.#release(entry)
    }
    if (this.$r.debug) this.$r.stats.set("stream-mounted", this.#live.size)

    if (request && request === this.#deferredScroll) {
      this.#deferredScroll = undefined
      if (animation)
        void this.#animateScroll(animation.from, animation.to).then(request.done.resolve)
      else request.done.resolve()
    }
    if (!this.pending) void this.emit("idle")

    if (catchUp && current()) await this.#prepareScrollbackBatch(ctx, current)
    if (current()) this.#scheduleScrollback()
  }

  #scheduleScrollback(): void {
    if (this.#catchUpIndex === undefined || this.#catchUpTimer || !this.running) return
    // Don't keep the current render drain (and the first replay paint) open for catch-up.
    this.#catchUpTimer = setImmediate(() => {
      this.#catchUpTimer = undefined
      if (!this.running) return
      this.#catchUpReady = true
      this.invalidate()
    })
  }

  async #prepareScrollbackBatch(ctx: RenderCtx, current: () => boolean): Promise<void> {
    let index = Math.max(this.#catchUpIndex ?? this.#ordered.length, this.#commitIndex)
    const end = Math.min(index + SCROLLBACK_BATCH, this.#ordered.length)
    let loaded = false
    // Capture the batch before awaiting: sticky output may reorder the unfinished suffix
    // on a later frame, but cannot move an as-yet unmounted entry ahead of this batch.
    for (; index < end && current(); index++) {
      const entry = this.#ordered[index]
      if (!entry.scrollback || entry.state) continue
      // oxlint-disable-next-line no-await-in-loop
      await this.#loadEntry(entry, ctx, current)
      loaded = true
    }
    if (!current()) return
    this.#catchUpIndex = index < this.#ordered.length ? index : undefined
    if (loaded) this.invalidate()
  }

  #cancelScrollback(): void {
    if (this.#catchUpTimer) clearImmediate(this.#catchUpTimer)
    this.#catchUpTimer = undefined
    this.#catchUpReady = false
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

  get pending() {
    return this.active
  }

  get active() {
    for (const entry of this.#live) if (entry.state?.live?.boundary.active()) return true
    return false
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
    const live = this.#live
    this.#ordered = opts.keepNodes ? this.#ordered.slice(this.#commitIndex) : []
    this.#groupDirty = 0
    this.#groupDirtyEnd = this.#ordered.length - 1
    this.#live = new Set()
    this.#rowEnds = []
    this.#moved.clear()
    this.#indexDirty = 0
    this.#commitIndex = 0
    this.#nativeCursor = undefined
    this.#cancelScrollback()
    const nextLazy = this.#ordered.findIndex((entry) => entry.scrollback && !entry.state)
    this.#catchUpIndex = nextLazy !== -1 && !this.terminal.altScreen ? nextLazy : undefined
    this.#measured = 0
    this.#measuredRows = 0
    this.#snapshot.historyLength = 0
    this.#scrollTop = 0
    for (const [index, entry] of this.#ordered.entries()) {
      entry.index = index
      if (!entry.state) continue
      entry.state.commit = 0
      entry.state.committedRows = []
      this.#measured++
      entry.measuredHeight = this.#height(entry)
      this.#measuredRows += entry.measuredHeight
      if (live.delete(entry)) this.#live.add(entry)
    }
    for (const entry of live) this.#release(entry)
  }

  protected mountAll(ctx: MountCtx): void {
    for (const { state } of this.#live) {
      const node = state?.live?.node
      if (node && !node.mounted) node.mount(ctx)
    }
  }

  protected unmountAll(): void {
    this.#cancelScrollback()
    this.#scrollSequence++
    this.#scrollAnim?.cancel()
    this.#cancelDeferredScroll()
    for (const { state } of this.#live) {
      const node = state?.live?.node
      if (node?.mounted) node.unmount()
    }
  }
}
