import type { MountCtx } from "../core/ctx.ts"
import type { Node } from "../core/node.ts"
import type { SuspenseBoundary } from "../core/reactive.ts"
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
import { bumpPlacements as bumpKittyPlacements } from "../image/kitty.ts"
import { formatText } from "../layout/text.ts"
import { Surface } from "./surface.ts"

export type StreamEvents = {
  idle: void
  scroll: { offset: number; total: number; below: number }
}

type StreamSnapshot = {
  bottom: number
  deleteVirtualPlacements?: () => string
  historyLength: number
  rows: string[]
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
  dirty: boolean
  live: boolean
  node: Node
  /** Per-state Suspense boundary. Installed at `append` time inside
   *  the appended subtree's Owner scope, so descendant `createAsync`
   *  calls find it via `useContext(SuspenseContext)`. Passed to
   *  `createRender` on each render pass — its drain loop awaits
   *  `whenIdle()` so rows promoted to scrollback reflect resolved
   *  async values. */
  boundary: SuspenseBoundary
  /** Undefined until the first render pass populates it. */
  rows?: string[]
  width?: number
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
 * We keep previously-appended nodes in `#state` as long as any of their
 * rows are still on-screen, so `rows` (the getter) can report the full
 * visible slice, and so the overlay surface can reconstruct what was
 * underneath it. Only the current tail is `live` — committed nodes are
 * frozen.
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
    rows: [],
    scrollTop: 0,
    top: 1,
    virtual: false,
    visible: [],
  }
  #opts: StreamOptions
  #scrollback: string[] = []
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
      state.dirty = true
      this.invalidate()
    }

    const state = {
      boundary,
      commit: 0,
      dirty: true,
      freeze: () => {
        if (state.node.mounted) state.node.unmount()
        state.node.off("invalidate", invalidate)
      },
      get live() {
        return this.boundary.active() || this.dirty || !!this.node.state.sticky
      },
      node: resolved,
    }

    this.#state.push(state)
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

  /** Tracked nodes (oldest first). Used by renderer traversals. */
  get nodes(): readonly Node[] {
    return this.#state.map((s) => s.node)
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
    return this.#snapshot.rows[row - 1]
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
      this.#state.map(async (s) => {
        const prev = s.rows ?? []
        const width = s.commit === 0 ? ctx.width : (s.width ?? ctx.width)
        const frozen = prev.slice(0, s.commit)
        s.dirty = false
        const rendered = await s.node.render(width === ctx.width ? ctx : { ...ctx, width })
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
    for (const s of this.#state) {
      if (s.node.state.sticky) sticky.push(s)
      else states.push(s)
    }
    states.push(...sticky)
    this.#state = [...states]

    const rows: string[] = []
    const ends: number[] = []
    let commitLimit: number | undefined
    for (const s of this.#state) {
      if (commitLimit === undefined && s.live) commitLimit = rows.length
      const narrow = (s.width ?? ctx.width) > ctx.width
      for (const row of s.rows?.slice(s.commit) ?? []) {
        if (narrow) rows.push(...formatText(row.trimEnd(), { width: ctx.width, wrap: "char" }))
        else rows.push(row)
        ends.push(rows.length)
      }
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
    this.#scrollback.push(...commit)
    const liveRows = allRows.slice(liveStart)
    const historyLength = this.#scrollback.length + liveRows.length
    const maxTop = Math.max(1, historyLength - liveHeight + 1)
    if (this.#scrollTop > maxTop) this.#scrollTop = 0

    const rows = [...this.#scrollback, ...liveRows]
    // Fullscreen can backfill from retained history when reflow or a taller
    // viewport leaves room. Normal-screen mode must not repeat committed rows
    // that already exist in the terminal's physical scrollback.
    let newVisible = (this.terminal.altScreen ? rows : liveRows).slice(-liveHeight)
    const historyChanged = this.#historyLength !== historyLength

    let deleteImages: (() => string) | undefined

    if (this.#scrollTop > 0) {
      if (historyChanged) this.emitScroll()
      const start = this.#scrollTop - 1
      const sbl = this.#scrollback.length
      // Slice starts in the live region
      if (start >= sbl) newVisible = liveRows.slice(start - sbl, start - sbl + liveHeight)
      else {
        // Slice overlaps with scrollback
        newVisible = this.#scrollback.slice(start, start + liveHeight)
        if (newVisible.length < liveHeight)
          newVisible.push(...liveRows.slice(0, liveHeight - newVisible.length))
      }
    }

    // Relocate kitty placements for virtual scrolling or alt-screen.
    if (this.#scrollTop > 0 || this.terminal.altScreen) {
      const kittyPlacements = bumpKittyPlacements(newVisible)
      if (kittyPlacements) {
        newVisible = kittyPlacements.rows
        deleteImages = kittyPlacements.delete
      }
    }

    const next: StreamSnapshot = {
      bottom: liveHeight,
      deleteVirtualPlacements: deleteImages,
      historyLength,
      rows,
      scrollTop: this.#scrollTop === 0 ? maxTop : this.#scrollTop,
      top: liveHeight - newVisible.length + 1,
      virtual: this.#scrollTop > 0,
      visible: newVisible,
    }

    const plan: StreamRenderPlan = {
      commit,
      frame,
      next,
      old,
    }

    this.#paint(plan)

    this.#snapshot = next
    this.#advanceCommits(count)
    this.#dropCommittedStates()

    if (!this.pending) void this.emit("idle")
  }

  #paint(plan: StreamRenderPlan): void {
    if (plan.old.deleteVirtualPlacements)
      plan.frame.queue((terminal) => terminal.write(plan.old.deleteVirtualPlacements!()))

    // In normal screen mode, committed rows are promoted to the terminal's
    // native scrollback. In alt-screen mode, zaly's internal #scrollback is
    // the only history, so there is nothing useful to promote.
    if (!this.terminal.altScreen) this.#commitToScrollback(plan)

    this.#clearAboveVisible(plan)
    this.#paintVirtualScroll(plan)
    this.#paintVisible(plan)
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

  #paintVirtualScroll(plan: StreamRenderPlan): void {
    if (plan.commit.length > 0) return
    if (!plan.old.virtual || !plan.next.virtual) return
    if (plan.old.bottom !== plan.next.bottom) return
    if (plan.old.visible.length !== plan.next.visible.length) return
    if (plan.next.visible.length === 0) return

    const delta = plan.next.scrollTop - plan.old.scrollTop
    const lines = Math.abs(delta)
    if (lines === 0 || lines >= plan.next.visible.length) return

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
  }

  #paintVisible(plan: StreamRenderPlan): void {
    // Paint the visible region. In the steady streaming case this skips
    // every write except the last row.
    for (let k = 0; k < plan.next.visible.length; k++) {
      const row = plan.next.top + k
      plan.frame.set(row, plan.next.visible[k])
    }
  }

  #advanceCommits(commitCount: number): void {
    // Mark newly-promoted rows on their owning states. This keeps the
    // immutable scrollback boundary local to each retained node, so later
    // mutations above the boundary can't shift already-promoted rows and
    // make us write the same semantic row to scrollback again.
    let remaining = commitCount
    for (const s of this.#state) {
      if (remaining <= 0) break
      const len = s.rows?.length ?? 0
      const n = Math.min(remaining, Math.max(0, len - s.commit))
      s.commit += n
      remaining -= n
    }
  }

  #dropCommittedStates(): void {
    // Drop states whose rows have entirely entered scrollback. Their
    // committed rows leave `allRows` on the next tick; the global committed
    // count is derived from retained states, so no separate adjustment is
    // needed.
    while (this.#state.length > 0) {
      const first = this.#state[0]
      const len = first.rows?.length ?? 0
      if (first.live || first.commit < len) break
      this.#state.shift()
      first.freeze()
    }
  }

  get pending() {
    return this.active
  }

  get active() {
    return this.#state.some((s) => s.boundary.active())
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
      rows: [],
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
    this.#scrollback = []
    this.#snapshot.historyLength = 0
    this.#scrollTop = 0
    for (const s of this.#state) s.commit = 0
    if (!opts.keepNodes) {
      for (const s of this.#state) s.freeze()
      this.#state = []
    }
  }

  protected mountAll(ctx: MountCtx): void {
    for (const s of this.#state) if (!s.node.mounted) s.node.mount(ctx)
  }

  protected unmountAll(): void {
    // Tracked state (`#state`) is preserved so a subsequent `onStart()`
    // finds the same tree and remounts it.
    for (const s of this.#state) if (s.node.mounted) s.node.unmount()
  }
}
