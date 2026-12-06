import type { CustomWidget, CustomWidgetType } from "./types.ts"

import { Emitter } from "@zaly/shared"

export type WidgetCollectionEvents = {
  register: { widget: CustomWidget }
  unregister: { widget: CustomWidget }
  changed: { widget: CustomWidget }
}

export class WidgetCollection extends Emitter<WidgetCollectionEvents> {
  #widgets = new Map<CustomWidgetType, CustomWidget[]>()

  register(widget: CustomWidget): () => void {
    let widgets = this.#widgets.get(widget.type)
    if (!widgets) this.#widgets.set(widget.type, (widgets = []))
    widgets.push(widget)
    void this.emit("register", { widget })
    void this.emit("changed", { widget })
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      this.unregister(widget)
    }
  }

  unregister(widget: CustomWidget): void {
    const widgets = this.#widgets.get(widget.type)
    if (!widgets) return
    const idx = widgets.indexOf(widget)
    if (idx !== -1) {
      widgets.splice(idx, 1)
      void this.emit("unregister", { widget })
      void this.emit("changed", { widget })
    }
  }

  list<T extends CustomWidgetType>(type: T): CustomWidget<T>[]
  list(): CustomWidget[]
  list(type?: CustomWidgetType): CustomWidget[] {
    const buckets = type ? [this.#widgets.get(type) ?? []] : [...this.#widgets.values()]
    // oxlint-disable-next-line oxc/no-map-spread
    return buckets.flatMap((widgets) => {
      const winners = new Map<string, CustomWidget>()
      for (const widget of widgets) winners.set(widget.kind, widget)
      return [...winners.values()]
    })
  }

  get<T extends CustomWidgetType>(type: T, kind: string): CustomWidget<T> | undefined {
    const widgets = this.#widgets.get(type) as CustomWidget<T>[] | undefined
    return widgets?.findLast((widget) => widget.kind === kind)
  }
}
