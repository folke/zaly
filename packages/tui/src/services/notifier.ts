import type { LogLevel } from "@zaly/shared/logger"
import type { RenderCtx } from "../core/ctx.ts"
import type { Node } from "../core/node.ts"
import type { OverlaySurface } from "../renderer/overlay.ts"
import type { LogState } from "../widgets/log.ts"
import type { Overlay } from "../widgets/overlay.ts"
import type { TextContent } from "../widgets/text.ts"

import { LOG_PRIORITY } from "@zaly/shared/logger"
import { createRoot, effect, untrack } from "../core/reactive.ts"
import { log } from "../widgets/log.ts"
import { overlay } from "../widgets/overlay.ts"

export type NotifProps = Omit<LogState, "content" | "level"> & {
  /** Replace the notification with this ID, preserving its original append order. */
  id?: string
  level?: LogLevel
  /** Visible time in milliseconds. Queued notifications retain their remaining time. */
  timeout?: number
  keep?: () => boolean
  /** Called once after dismissal and any closing animation finish. */
  onClose?: () => void
}

export type NotifHandle = {
  /** Dismiss this notification. Repeated calls are harmless. */
  close: () => void
}

type Notif = {
  node?: Overlay
  content?: Node
  opts: NotifProps
  handle: NotifHandle
  order: number
  phase: "queued" | "visible" | "closing" | "closed"
  y: number
  height: number
  remaining: number
  deadline?: number
  kept?: boolean
  closing?: { started: number; height: number }
  dispose?: () => void
}

const TOP = 2
const WIDTH = 40
const GAP = 1
const CLOSE_DURATION = 120

export class Notifier {
  #ui: OverlaySurface
  #stack: Notif[] = []
  #ids = new Map<string, Notif>()
  #order = 0
  #expiry?: ReturnType<typeof setTimeout>
  #expiryAt?: number
  #animation?: ReturnType<typeof setInterval>

  constructor(ui: OverlaySurface) {
    this.#ui = ui
    ui.on("layout", () => this.#layout())
    ui.$r.on("stop", () => {
      clearTimeout(this.#expiry)
      clearInterval(this.#animation)
      this.#expiry = undefined
      this.#expiryAt = undefined
      this.#animation = undefined
      const pending = [...this.#stack]
      for (const notif of pending) this.#finish(notif)
    })
  }

  #create(notif: Notif, msg: TextContent) {
    const node = this.#ui.add(() =>
      createRoot((dispose) => {
        notif.dispose = dispose
        const content = log({ level: "info", ...notif.opts, content: msg, style: "notif" })
        notif.content = content
        if (notif.opts.keep)
          effect(() => {
            notif.kept = this.#kept(notif)
            untrack(() => this.#schedule())
          })
        return overlay(
          {
            padding: [0, 0],
            visible: false,
            width: WIDTH,
            x: () => Math.max(1, this.#ui.$r.terminal.cols - WIDTH),
            y: () => notif.y,
            zIndex: 1000,
          },
          content
        )
      })
    )
    notif.node = node
    node.once("close", () => {
      if (notif.node === node) this.#close(notif)
    })
  }

  #removeNode(notif: Notif) {
    const node = notif.node
    const dispose = notif.dispose
    notif.node = undefined
    notif.content = undefined
    notif.dispose = undefined
    if (node) this.#ui.close(node)
    // Also release scopes for notifications dismissed before the renderer starts.
    dispose?.()
  }

  #pause(notif: Notif, now: number) {
    if (notif.deadline !== undefined) notif.remaining = Math.max(0, notif.deadline - now)
    notif.deadline = undefined
  }

  async #layout() {
    if (!this.#stack.length) return
    // Measure content directly: queued/hidden overlays have zero renderHeight,
    // while content still needs its natural height for admission and clipping.
    const ctx: RenderCtx = { ...this.#ui.$r.ctx, width: Math.min(WIDTH, this.#ui.$r.terminal.cols) }
    const heights = new Map(
      await Promise.all(
        this.#stack.flatMap((notif) => {
          const node = notif.node
          const content = notif.content
          return node && content
            ? [content.render(ctx).then((rows) => [node, rows.length] as const)]
            : []
        })
      )
    )
    const now = performance.now()
    const available = Math.max(0, this.#ui.$r.terminal.rows - TOP)
    let y = TOP
    let blocked = false
    for (const notif of this.#stack) {
      notif.y = y
      if (notif.phase === "closing") {
        const closing = notif.closing!
        const progress = Math.min(1, (now - closing.started) / CLOSE_DURATION)
        y += Math.ceil(closing.height * (1 - progress))
        continue
      }
      const node = notif.node!
      const natural = heights.get(node)
      const height = Math.min(natural ?? 0, available)
      const visible: boolean =
        !blocked && natural !== undefined && height > 0 && y + height <= TOP + available
      blocked ||= !visible
      if (visible) {
        notif.height = height
        node.state.height = height
        if (notif.phase !== "visible") {
          notif.phase = "visible"
          if (Number.isFinite(notif.remaining)) notif.deadline = now + notif.remaining
        }
        y += height + GAP
      } else {
        this.#pause(notif, now)
        notif.phase = "queued"
      }
      if (node.visible !== visible) node.state.visible = visible
    }
    this.#schedule()
  }

  #kept(notif: Notif): boolean {
    try {
      return notif.opts.keep?.() ?? false
    } catch (error) {
      this.#ui.$r.logger.error("Notification keep callback failed:", error)
      return false
    }
  }

  #schedule() {
    const now = performance.now()
    let delay = Infinity
    for (const notif of this.#stack) {
      if (notif.phase !== "visible" || notif.deadline === undefined) continue
      const remaining = notif.deadline - now
      // Only poll arbitrary keep predicates after their timeout has elapsed.
      let wait = remaining
      if (remaining <= 0) wait = notif.kept ? 100 : 0
      delay = Math.min(delay, wait)
    }
    if (Number.isFinite(delay) && this.#expiryAt !== undefined && this.#expiryAt <= now + delay)
      return
    clearTimeout(this.#expiry)
    this.#expiry = undefined
    this.#expiryAt = undefined
    if (!Number.isFinite(delay)) return
    this.#expiryAt = now + delay
    this.#expiry = setTimeout(
      () => {
        this.#expiry = undefined
        this.#expiryAt = undefined
        const wake = performance.now()
        const pending = [...this.#stack]
        for (const notif of pending) {
          if (notif.phase === "visible" && notif.deadline !== undefined && notif.deadline <= wake) {
            notif.kept = this.#kept(notif)
            if (!notif.kept) this.#close(notif)
          }
        }
        this.#schedule()
      },
      Math.max(0, Math.ceil(delay))
    )
    this.#expiry.unref()
  }

  #close(notif: Notif) {
    if (notif.phase === "closing" || notif.phase === "closed") return
    const index = this.#stack.indexOf(notif)
    const animate =
      notif.phase === "visible" && this.#stack.slice(index + 1).some((n) => n.phase === "visible")
    notif.phase = "closing"
    notif.deadline = undefined
    this.#removeNode(notif)
    if (!animate) {
      this.#finish(notif)
    } else {
      notif.closing = { height: notif.height + GAP, started: performance.now() }
      this.#animation ??= setInterval(() => {
        const now = performance.now()
        const pending = [...this.#stack]
        for (const current of pending) {
          if (current.closing && now - current.closing.started >= CLOSE_DURATION)
            this.#finish(current)
        }
        if (!this.#stack.some((n) => n.phase === "closing")) {
          clearInterval(this.#animation)
          this.#animation = undefined
        }
        this.#ui.invalidate()
      }, 16)
      this.#animation.unref()
    }
    this.#ui.invalidate()
    this.#schedule()
  }

  #finish(notif: Notif) {
    if (notif.phase === "closed") return
    notif.phase = "closed"
    notif.deadline = undefined
    this.#removeNode(notif)
    this.#stack = this.#stack.filter((n) => n !== notif)
    if (notif.opts.id !== undefined && this.#ids.get(notif.opts.id) === notif)
      this.#ids.delete(notif.opts.id)
    try {
      notif.opts.onClose?.()
    } catch (error) {
      this.#ui.$r.logger.error("Notification close callback failed:", error)
    }
  }

  notify(msg: TextContent, opts: NotifProps = {}): NotifHandle {
    let notif = opts.id === undefined ? undefined : this.#ids.get(opts.id)
    if (notif) {
      this.#pause(notif, performance.now())
      notif.phase = "queued"
      notif.closing = undefined
      this.#removeNode(notif)
      notif.opts = { ...opts }
      notif.remaining = Math.max(0, opts.timeout ?? 3000)
      notif.kept = undefined
    } else {
      const created: Notif = {
        handle: { close: () => this.#close(created) },
        height: 0,
        opts: { ...opts },
        order: this.#order++,
        phase: "queued",
        remaining: Math.max(0, opts.timeout ?? 3000),
        y: TOP,
      }
      notif = created
      this.#stack.push(notif)
      if (opts.id !== undefined) this.#ids.set(opts.id, notif)
    }
    this.#stack.sort(
      (a, b) =>
        LOG_PRIORITY[b.opts.level ?? "info"] - LOG_PRIORITY[a.opts.level ?? "info"] ||
        a.order - b.order
    )
    this.#create(notif, msg)
    this.#ui.invalidate()
    this.#schedule()
    return notif.handle
  }
}
