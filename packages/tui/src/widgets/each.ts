import type { RenderCtx } from "../core/ctx.ts"
import type { Accessor, Reactive, Signal } from "../core/reactive.ts"

import { Node } from "../core/node.ts"
import {
  createRoot,
  effect,
  signal,
  untrack,
  unwrap,
  useActiveOwner,
  withOwner,
} from "../core/reactive.ts"

export type EachProps<T extends readonly unknown[], N extends Node> = {
  items: Reactive<T>
  children: (item: T[number], idx: Accessor<number>) => N | N[]
  key?: (item: T[number]) => unknown
}

type EachItem = { nodes: Node[]; idx: Signal<number>; dispose: () => void }

export type { Each }

class Each<
  T extends readonly unknown[],
  N extends Node,
  E extends EachProps<T, N> = EachProps<T, N>,
> extends Node<E> {
  #owner = useActiveOwner()
  #items = new Map<unknown, EachItem[]>()

  constructor(state: E) {
    super(state)
    const disposeUpdate = effect(() => this.#update())
    this.once("unmount", () => {
      disposeUpdate()
      for (const entries of this.#items.values()) {
        for (const entry of entries) entry.dispose()
      }
      this.#items.clear()
    })
  }

  #create(key: unknown, item: T[number], i: number): EachItem {
    const idx = signal(i)
    const create = () =>
      untrack(() =>
        createRoot((dispose) => {
          try {
            const children = this.state.children(item, idx.get)
            return {
              dispose,
              idx,
              nodes: Array.isArray(children) ? children : [children],
            }
          } catch (error) {
            dispose()
            throw error
          }
        })
      )
    const ret = this.#owner ? withOwner(this.#owner, create) : create()
    const items = this.#items.get(key) ?? []
    items.push(ret)
    this.#items.set(key, items)
    return ret
  }

  #update() {
    const items = unwrap(this.state.items)
    const keys = items.map((it) => (this.state.key ? this.state.key(it) : it))
    const nodes: Node[] = []
    const occurrences = new Map<unknown, number>()
    for (let i = 0; i < items.length; i++) {
      const key = keys[i]
      const occurrence = occurrences.get(key) ?? 0
      occurrences.set(key, occurrence + 1)
      const item = this.#items.get(key)?.[occurrence] ?? this.#create(key, items[i], i)
      item.idx.set(i)
      nodes.push(...item.nodes)
    }

    this.splice(0, this.children.length, ...nodes)

    for (const [key, entries] of this.#items) {
      const keep = occurrences.get(key) ?? 0
      for (const entry of entries.slice(keep)) entry.dispose()
      if (keep === 0) this.#items.delete(key)
      else if (entries.length > keep) {
        this.#items.set(key, entries.slice(0, keep))
      }
    }
  }

  override layoutChildren(): readonly Node[] {
    return this.children
  }

  /** Standalone-render fallback. Box parents go through
   *  `layoutChildren` and bypass this; only fires when `Each` sits
   *  outside a layout container (root, overlay, etc.). */
  protected async _render(ctx: RenderCtx): Promise<string[]> {
    const targets = this.layoutChildren()
    const rows = await Promise.all(targets.map((c) => c.render(ctx)))
    return rows.flat()
  }
}

export function each<T extends readonly unknown[], N extends Node>(
  props: EachProps<T, N>
): Each<T, N> {
  return new Each(props)
}
