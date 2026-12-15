import type { CustomWidget, CustomWidgetType, WidgetKindProps } from "./types.ts"

import { Emitter } from "@zaly/shared"

export type WidgetCollectionEvents = {
  register: { widget: CustomWidget }
  unregister: { widget: CustomWidget }
  changed: { widget: CustomWidget }
}

const DEFAULT_PRIORITY = 10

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

  /** List all registered widgets of a given type, from highest to lowest priority. */
  list<T extends CustomWidgetType>(type: T): CustomWidget<T>[] {
    const widgets = (this.#widgets.get(type) ?? []) as CustomWidget<T>[]
    return widgets
      .map((w, i) => ({ i, w }))
      .toSorted((a, b) => {
        const pa = a.w.priority ?? DEFAULT_PRIORITY
        const pb = b.w.priority ?? DEFAULT_PRIORITY
        return pb - pa || b.i - a.i
      })
      .map((x) => x.w)
  }

  get<T extends CustomWidgetType>(type: T, props: WidgetKindProps<T>): CustomWidget<T> | undefined {
    return this.list(type).find((widget) => {
      if (typeof widget.kind === "string") return widget.kind === props.kind
      if (widget.kind instanceof RegExp) {
        widget.kind.lastIndex = 0
        return widget.kind.test(props.kind)
      }
      const matches = widget.kind as (props: WidgetKindProps<T>) => boolean
      return matches(props)
    })
  }
}
