import type { ResolvedConfig } from "@zaly/config"
import type { AppState, LayoutWidget } from "@zaly/plugin"
import type { Node } from "@zaly/tui"
import type { WidgetFactory } from "@zaly/tui/widgets/widget"
import type { App, InternalAppState } from "../app.ts"

import { memo, onCleanup, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { widget } from "@zaly/tui/widgets/widget"

export type LayoutItem = { id: string; widget: (props: AppState) => Node }
type Revs = Map<string, { widget: LayoutWidget; rev: number }>

export type LayoutWidgets = Record<string, WidgetFactory<AppState> & { desc?: string }>

export abstract class WidgetLayout<T extends "footer" | "header" = "footer" | "header"> {
  #type: T
  #builtin = new Map<string, LayoutWidget>()
  #revs: Revs = new Map()
  #state: InternalAppState
  #app: App
  #gen = signal(0)

  abstract defaults: string[]

  constructor(type: T, app: App, builtin: LayoutWidgets = {}) {
    this.#app = app
    this.#type = type
    this.#state = app.state
    for (const [kind, factory] of Object.entries(builtin)) {
      const w = typeof factory === "function" ? { widget: factory } : factory
      this.#builtin.set(kind, {
        kind,
        type,
        ...w,
      })
    }
  }

  attach() {
    const ac = new AbortController()
    this.#app.ctx.widgets.on(
      "changed",
      (ev) => ev.widget.type === this.#type && this.#gen.set((v) => v + 1),
      { signal: ac.signal }
    )
    this.#app.ctx.config.on("refresh", () => this.update(this.#app.$), { signal: ac.signal })
    onCleanup(() => ac.abort())
  }

  abstract update(config: ResolvedConfig): void

  get app() {
    return this.#app
  }

  get registered() {
    return this.#app.ctx.widgets.list(this.#type) as LayoutWidget[]
  }

  get state() {
    return this.#state
  }

  get all() {
    const registered = new Map<string, LayoutWidget>()
    for (const w of this.registered) {
      if (!registered.has(w.kind)) registered.set(w.kind, w)
    }
    return new Map([...this.#builtin, ...registered])
  }

  #widget(spec: readonly LayoutWidget[]) {
    const nodes = spec.map((w) => widget(w)(this.#state))
    return nodes.length === 1
      ? nodes[0]
      : box(
          {
            flexDirection: "row",
            gap: 1,
            visible: memo(() => nodes.some((node) => node.visible)),
            width: "fit",
          },
          ...nodes
        )
  }

  protected $resolve(config: string[][]): LayoutItem[][] {
    this.#gen.get() // subscribe to changes
    const registered = this.registered.map((w) => w.kind)

    const all = this.all
    const revs = this.#revs

    // Update widget versions
    for (const [name, w] of all.entries()) {
      const rev = revs.get(name)?.rev ?? 0
      if (w !== revs.get(name)?.widget) revs.set(name, { rev: rev + 1, widget: w })
    }

    const parse = (spec: string[]) =>
      spec
        .map((s) => s.split(/\s+/).filter((w) => w === "*" || all.has(w)))
        .filter((g) => g.length > 0)

    const parsed = config.map((group) => parse(group))

    const used = new Set(parsed.flat(2))
    const extra = new Set(registered).difference(used)
    extra.delete("sep")

    const items = (spec: string[][]): LayoutItem[] => {
      const groups: string[][] = []

      // Resolve any `*` groups in the spec to the extra registered widgets
      for (const group of spec) {
        let pending: string[] = []
        for (const name of group) {
          if (name !== "*") {
            pending.push(name)
            continue
          }
          if (pending.length) groups.push(pending)
          pending = []
          groups.push(...[...extra].map((w) => [w]))
          extra.clear()
        }
        if (pending.length) groups.push(pending)
      }

      // Map to FooterItem objects with unique IDs and widget factories
      return groups.map((group) => ({
        id: JSON.stringify(group.map((name) => [name, revs.get(name)?.rev ?? 0])),
        widget: () => this.#widget(group.map((w) => all.get(w)!)),
      }))
    }
    return parsed.map((group) => items(group))
  }
}
