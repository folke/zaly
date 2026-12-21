import type { MountCtx } from "../core/ctx.ts"
import type { Overlay } from "../widgets/overlay.ts"
import type { RenderFrame } from "./frame.ts"
import type { Point } from "./surface.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { createNode, untrack, withOwner } from "../core/reactive.ts"
import { Surface } from "./surface.ts"

export type OverlayRenderState = {
  x: number
  y: number
  width: number
  height: number
  zIndex: number
  node: Overlay
}

export type OverlaySurfaceEvents = {
  /** Runs before rendering overlays, so services can measure and place their content. */
  layout: {}
  "render-node": OverlayRenderState
}

/**
 * Overlay surface — paints absolute-positioned `Overlay` nodes on top
 * of the stream and UI surfaces after each tick.
 *
 * Open/close is explicit. While an overlay is open, mutations on its
 * state (or its subtree) bubble through `invalidate` → this surface's
 * `dirty` → Renderer's scheduler, same as the other surfaces. On
 * close, the covered area is overdrawn by asking the stream and UI
 * to invalidate so the next flush repaints them in full.
 *
 * v1 is intentionally minimal:
 *   - Overlays are painted top-to-bottom in z-order on every flush; we
 *     don't track per-overlay dirty flags, just paint all active ones.
 *   - No clipping against the viewport — callers are responsible for
 *     sizing / positioning sensibly. The stream lives inside DECSTBM,
 *     so overlays that touch row 0 can disrupt scrollback.
 */
export class OverlaySurface extends Surface<OverlaySurfaceEvents> {
  readonly type = "overlay"
  readonly #overlays: Overlay[] = []
  /** Cached render state for each active overlay, in z-order (low -> high). */
  #state: OverlayRenderState[] = []

  get state(): readonly OverlayRenderState[] {
    return [...this.#state]
  }

  get bounds(): { top: number; bottom: number } {
    return { bottom: this.$r.terminal.rows, top: 1 }
  }

  override get dirty(): boolean {
    return this.active.length > 0 || super.dirty
  }

  /** Active overlays in paint order (low → high z-index). */
  get active(): readonly Overlay[] {
    return this.#overlays.filter((o) => o.visible && o.ctx !== undefined)
  }

  /** Return the topmost overlay at the given `(row, col)`, if any. */
  at({ row, col }: Point): OverlayRenderState | undefined {
    return this.#state.findLast((s) => {
      if (row < s.y || row >= s.y + s.height) return false
      if (col < s.x || col >= s.x + s.width) return false
      return true
    })
  }

  override contains(point: Point): boolean {
    return this.at(point) !== undefined
  }

  /** Register an overlay with the surface. Function form runs `fn`
   *  inside a fresh Owner scope and adopts the returned Overlay. */
  add<O extends Overlay>(overlay: () => O): O {
    const resolved = withOwner(this.$r.rootOwner, () => createNode(overlay))
    if (this.#overlays.includes(resolved)) return resolved
    this.#overlays.push(resolved)
    this.#overlays.sort((a, b) => (a.state.zIndex ?? 0) - (b.state.zIndex ?? 0))
    resolved.on("invalidate", this.invalidate)
    resolved.on("unmount", () => this.remove(resolved))
    const ctx = this.mountCtx
    if (this.running && ctx) resolved.mount(ctx)
    if (resolved.visible) this.invalidate()
    return resolved
  }

  remove(overlay: Overlay): this {
    const i = this.#overlays.indexOf(overlay)
    if (i === -1) return this
    this.#overlays.splice(i, 1)
    void overlay.emit("close")
    if (overlay.mounted) overlay.unmount()
    overlay.off("invalidate", this.invalidate)
    this.invalidate()
    return this
  }

  open<T extends Overlay = Overlay>(overlay: () => T): T {
    return this.add(overlay).show()
  }

  close(overlay: Overlay): this {
    overlay.hide()
    this.remove(overlay)
    return this
  }

  protected mountAll(ctx: MountCtx): void {
    for (const o of this.#overlays) if (!o.mounted) o.mount(ctx)
  }

  protected unmountAll(): void {
    // Active set is preserved so a subsequent `onStart()` remounts the
    // same stack in z-order.
    for (const o of this.#overlays) if (o.mounted) o.unmount()
  }

  /**
   * Render pass: compute rows for each active overlay, then paint them
   * at their absolute `(y, x)` inside the outer sync block. Matches the
   * `render(sync?)` shape used by Stream and UI so the Renderer can
   * capture all three paints and emit them in one atomic frame.
   */
  async _render(frame: RenderFrame): Promise<void> {
    await untrack(() => this.emit("layout"))
    const painted: { x: number; y: number; rows: string[] }[] = []
    const ctx = this.$r.ctx
    // Finish measuring every overlay before coordinates read renderHeight.
    const rendered = await Promise.all(
      this.active.map(async (node) => ({ node, rows: await node.render(ctx) }))
    )
    this.#state = rendered.map(({ node, rows }) => {
      // Width and height are honoured by the box layout itself.
      const height = rows.length
      const width = Math.max(...rows.map((r) => stringWidth(r)))

      let x = untrack(() => {
        const value = node.state.x
        return typeof value === "function" ? value() : value
      })
      let y = untrack(() => {
        const value = node.state.y
        return typeof value === "function" ? value() : value
      })
      if (x < 1 && x > 0) x = Math.floor(this.$r.terminal.cols * x)
      if (x < 0) x = this.$r.terminal.cols + x // Allow negative x to position relative to right edge

      let refY = 1
      let refHeight = this.$r.terminal.rows

      if (node.state.relative === "ui") {
        refHeight = this.$r.ui.height
        refY = this.$r.terminal.footerTop
      } else if (node.state.relative === "stream") {
        refHeight = this.$r.stream.liveHeight
      }

      if (y < 1 && y > 0) y = Math.floor(refHeight * y)

      const anchorY = y < 0 ? refY + refHeight + y : refY + y - 1

      const va = node.state.verticalAnchor ?? "top"
      if (va === "bottom") y = anchorY - height + 1
      else if (va === "center") y = anchorY - Math.floor(height / 2)
      else y = anchorY

      const ha = node.state.horizontalAnchor ?? "left"
      if (ha === "right") x = x - width + 1
      else if (ha === "center") x -= Math.floor(width / 2)

      painted.push({ rows, x, y })
      const s: OverlayRenderState = { height, node, width, x, y, zIndex: node.state.zIndex ?? 0 }
      void this.emit("render-node", s)
      return s
    })
    for (const { rows, x, y } of painted) {
      for (let r = 0; r < rows.length; r++) frame.overlay(y + r, x, rows[r])
    }
  }
}
