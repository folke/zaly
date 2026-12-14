import type { MountCtx } from "../core/ctx.ts"
import type { Node } from "../core/node.ts"
import type { SuspenseBoundary } from "../core/reactive.ts"
import type { DirectKittySupport, EntryPlacement } from "../image/kitty.ts"
import type { RenderFrame } from "./frame.ts"
import type { Renderer } from "./renderer.ts"
import type { Point } from "./surface.ts"
import type { Terminal } from "./terminal.ts"

import { throttle } from "@zaly/shared/throttle"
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

export class Stream extends Surface<StreamEvents> {
  readonly type = "stream"
  #state: RenderState[] = []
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

    const live: LiveState = {
      boundary,
      dirty: true,
      freeze: () => {
        if (resolved.mounted) resolved.unmount()
        resolved.off("invalidate", invalidate)
      },
      node: resolved,
    }
    this.#state.push({ commit: 0, committedRows: [], id: resolved.id, live, visibleRows: [] })
    const ctx = this.mountCtx
    if (this.running && ctx) resolved.mount(ctx)

    resolved.on("invalidate", invalidate)

    this.invalidate()
    return resolved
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
    return this.#sliceRows(row - 1, 1)[0]
  }

  #sliceRows(start: number, count: number, managed = false): string[] {
    if (!Number.isInteger(start) || start < 0 || count <= 0) return []
    const lo = this.#entryAt(start)
    const rows: string[] = []
    for (let i = lo; i < this.#rowEnds.length && rows.length < count; i++) {
      const state = this.#state[i]
      const base = this.#rowEnds[i - 1] ?? 0
      for (let row = Math.max(start, base); row < this.#rowEnds[i] && rows.length < count; row++) {
        const offset = row - base
        if (managed && state.graphics) rows.push(state.graphics.rows[offset])
        else if (offset < state.committedRows.length) rows.push(state.committedRows[offset])
        else rows.push(state.visibleRows[offset - state.committedRows.length])
      }
    }
    return rows
  }

  #entryAt(start: number): number {
    let lo = 0
    let hi = this.#rowEnds.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (this.#rowEnds[mid] <= start) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  #projectPlacements(start: number, length: number, top: number): Map<string, ScreenPlacement> {
    const placements = new Map<string, ScreenPlacement>()
    const end = start + length
    for (let i = this.#entryAt(start); i < this.#rowEnds.length; i++) {
      const base = this.#rowEnds[i - 1] ?? 0
      if (base >= end) break
      const state = this.#state[i]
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
          this.#scrollTop === 0 ? 0 : this.#historyLength - this.#scrollTop - this.liveHeight + 1,
        offset: this.#scrollTop === 0 ? this.#historyLength : this.#scrollTop,
        total: this.#historyLength,
      })
    })
  }

  scroll(lines = 0.5): Promise<void> {
    const amount = Math.trunc(Math.abs(lines) < 1 ? lines * this.liveHeight : lines)
    if (amount === 0) return Promise.resolve()

    const total = this.#historyLength
    const maxTop = Math.max(1, total - this.liveHeight + 1)
    const current = this.#scrollTop === 0 ? maxTop : this.#scrollTop
    const target = Math.max(1, Math.min(maxTop, current + amount))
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
      const remaining = Math.abs(target - top)
      if (remaining === 0) {
        this.#scrollTop = target >= lastTop ? 0 : target
        this.emitScroll()
        ret.resolve()
        this.#scrollAnim = undefined
        return
      }

      const step = Math.min(stepAmount, remaining)
      const next = top + dir * step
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

  async scrollBottom(): Promise<void> {
    if (this.#scrollTop === 0) return
    await this.scroll(Math.max(1, this.#historyLength - this.liveHeight + 1))
    if (this.#scrollTop === 0) return // Already at target
    if (this.#scrollAnim) return // Another scroll started during the scroll-bottom animation; don't override it with a hard jump
    this.#scrollTop = 0
    this.emitScroll()
    this.invalidate()
  }

  scrollTop(): Promise<void> {
    return this.scroll(-this.#historyLength + 1)
  }

  scrollUp(lines = 0.5): Promise<void> {
    return this.scroll(-lines)
  }

  scrollDown(lines = 0.5): Promise<void> {
    return this.scroll(lines)
  }

  async #render(): Promise<{ commitLimit: number; rows: string[]; ends: number[] }> {
    const ctx = this.$r.ctx

    // Render tracked nodes. Node.render() owns cache invalidation, so clean
    // nodes return cached rows immediately. Once a node has committed
    // rows, keep its layout width: offsets into that layout cannot be
    // applied to a fresh wrap at a different width.
    await Promise.all(
      this.#state.slice(this.#retained).map(async (s) => {
        const live = s.live
        if (!live) return
        const prev = s.rows ?? []
        const width = s.commit === 0 ? ctx.width : (s.width ?? ctx.width)
        const frozen = prev.slice(0, s.commit)
        live.dirty = false
        const rendered = await live.node.render(width === ctx.width ? ctx : { ...ctx, width })
        const mutableStart = s.commit === 0 ? 0 : findFrozenPrefixEnd(rendered, frozen)
        s.width = width
        s.rows = [...frozen, ...rendered.slice(mutableStart)]
      })
    )

    // Let promise callbacks scheduled by createAsync during render run before
    // deciding what can enter scrollback. If a resource resolved immediately,
    // its setValue() invalidates the node here, keeping this state live for
    // one more frame instead of committing initial/fallback rows.
    await Promise.resolve()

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
    const support = getKitty()?.support
    const directGraphics = support && !support.inline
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
      if (directGraphics) {
        const source = [...s.committedRows, ...s.visibleRows]
        if (
          !s.graphics ||
          source.length !== s.graphics.source.length ||
          source.some((row, i) => row !== s.graphics?.source[i])
        )
          s.graphics = parsePlacementRows(source)
      }
      total += s.committedRows.length + s.visibleRows.length
      this.#rowEnds.push(total)
    }
    return { commitLimit: commitLimit ?? rows.length, ends, rows }
  }

  async _render(frame: RenderFrame): Promise<void> {
    const { commitLimit, ends, rows: allRows } = await this.#render()
    const old = this.#snapshot
    const liveHeight = this.liveHeight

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
    const liveRows = allRows.slice(liveStart)
    const historyLength = this.#rowEnds.at(-1) ?? 0
    const maxTop = Math.max(1, historyLength - liveHeight + 1)
    if (this.#scrollTop > maxTop) this.#scrollTop = 0

    const historyChanged = this.#historyLength !== historyLength
    const managed = this.#scrollTop > 0 || this.terminal.altScreen
    const support = getKitty()?.support
    const direct = support?.inline ? undefined : support
    const start = (this.#scrollTop || maxTop) - 1
    if (this.#scrollTop > 0 && historyChanged) this.emitScroll()
    const newVisible = managed
      ? this.#sliceRows(start, liveHeight, !!direct)
      : liveRows.slice(-liveHeight)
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
    }

    this.#paint(plan, direct)

    this.#snapshot = next
    this.#advanceCommits(count, ends)
    this.#releaseCommittedNodes()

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
    // native scrollback. In alt-screen mode, zaly's internal #scrollback is
    // the only history, so there is nothing useful to promote.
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

    const delta = plan.next.scrollTop - plan.old.scrollTop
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
    return this.#state.slice(this.#retained).some((s) => s.live?.boundary.active())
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
    this.#snapshot = {
      ...this.#snapshot,
      bottom: this.terminal.scrollBottom,
      scrollTop: 0,
      top: 1,
      virtual: false,
      visible: [],
    }
    this.#scrollAnim?.cancel()
    this.invalidate()
  }

  reset(opts: { keepNodes?: boolean } = {}): void {
    this.resetPaint()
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
  }

  protected unmountAll(): void {
    // Tracked state (`#state`) is preserved so a subsequent `onStart()`
    // finds the same tree and remounts it.
    for (const s of this.#state) if (s.live?.node.mounted) s.live.node.unmount()
  }
}
