import type { Node } from "../core/node.ts"
import type { Reactive, Ref } from "../core/reactive.ts"
import type { ActionFilter } from "../input/actions.ts"
import type { OverlaySurface } from "../renderer/overlay.ts"
import type { Input } from "../widgets/input.ts"
import type { Overlay } from "../widgets/overlay.ts"
import type { PickerItem, PickerSelectProps, PickerTreeProps } from "../widgets/picker.ts"
import type { Option, Select } from "../widgets/select.ts"
import type { Widget } from "../widgets/widget.ts"

import { createRef, memo, signal, unwrap } from "../core/reactive.ts"
import { isMarkdown } from "../markdown/utils.ts"
import { box } from "../widgets/box.ts"
import { divider } from "../widgets/divider.ts"
import { markdown } from "../widgets/markdown.ts"
import { overlay } from "../widgets/overlay.ts"
import { picker } from "../widgets/picker.ts"
import { text } from "../widgets/text.ts"
import { whichKey } from "../widgets/whichkey.ts"

export type ToggleItem = PickerItem & { enabled?: boolean }

export type PickOpts<T extends Option = Option> = {
  title?: Reactive<string>
  multi?: boolean | { action?: boolean; render?: boolean }
  ref?: Ref<Select<T>>
  details?: Widget | string
  clearInput?: boolean
  restoreInput?: boolean
  /** Cancel this picker and resolve with undefined. */
  signal?: AbortSignal
  whichKey?: boolean | (ActionFilter & { labels?: Record<string, string> })
} & (Omit<PickerSelectProps<T>, "input"> | Omit<PickerTreeProps<T>, "input">)

type ActivePicker = { node: Overlay; close: () => void; restoreInput?: () => void }

export class Picker {
  #ui: OverlaySurface
  #input: Input
  #open = signal(false)
  #active: ActivePicker[] = []

  constructor(ui: OverlaySurface, input: Input) {
    this.#ui = ui
    this.#input = input
  }

  get isOpen() {
    return this.#open.get
  }

  #pick<T extends Option = Option>(
    opts: PickOpts<T> & { input: Input; ref: Ref<Select<T>> }
  ): Overlay {
    const header = box({})

    if (opts.title) header.add(markdown(opts.title, { style: "borderTitle" }))
    if (opts.details) {
      if (typeof opts.details === "string")
        header.add(isMarkdown(opts.details) ? markdown(opts.details) : text(opts.details))
      else header.add(opts.details())
    }

    const maxHeight = memo(() => {
      const mh = unwrap(opts.maxHeight) ?? 10
      const layout = this.#ui.$r.layout
      const available = Math.min(layout.rows - layout.uiHeight, mh)
      const h = available - (header.renderHeight ?? 0)
      return Math.max(3, h)
    })

    const select = picker<T>({
      ...opts,
      maxHeight,
      visible: memo(() => header.renderHeight !== undefined),
    })
    select.ref(opts.ref)
    if (opts.multi)
      this.#multi(select as unknown as Select<ToggleItem>, opts.multi === true ? {} : opts.multi)

    const wk = this.#whichKey(select as unknown as Select, opts.whichKey)
    if (wk) header.add(wk)

    if (header.children.length > 0) header.add(divider({ style: "border" }))
    return overlay(
      {
        padding: [0, 1],
        relative: "ui",
        style: "ui",
        verticalAnchor: "bottom",
        x: 0,
        y: 1,
      },
      divider({ style: "accent" }),
      header,
      select
    )
  }

  #whichKey(select: Select, opts: PickOpts["whichKey"]): Node | undefined {
    if (opts === false || opts === undefined) return
    const filter = opts === true ? { hidden: false } : opts
    const labels = opts === true ? undefined : opts.labels
    return whichKey({ filter, labels, node: select })
  }

  #multi(select: Select<ToggleItem>, opts: { action?: boolean; render?: boolean } = {}) {
    if (opts.render !== false)
      select.extendRenderer((prev) => (item, ctx) => {
        const s = ctx.style
        const row = prev(item, { ...ctx, width: ctx.width - 4 })
        const enabled = item.enabled
        if (enabled === undefined) return row
        return `${enabled ? s.mdListChecked("[x]") : s.mdListUnchecked("[ ]")} ${row}`
      })
    if (opts.action !== false)
      select.withActions({
        "picker.toggle": {
          desc: "Toggle item",
          fn: () => {
            const active = select.item
            if (!active) return
            active.enabled = !active.enabled
            select.invalidate()
          },
          keys: ["tab", "enter"],
          priority: 10,
        },
      })
  }

  close(opts: { all?: boolean } = {}) {
    do {
      this.#active.at(-1)?.close()
    } while (opts.all && this.#active.length > 0)
  }

  get active() {
    return this.#active.at(-1)?.node
  }

  suspend() {
    this.active?.hide()
  }

  resume() {
    this.active?.show()
  }

  async pick<T extends Option = Option>(opts: PickOpts<T>): Promise<T | undefined> {
    const abortSignal = opts.signal
    if (abortSignal?.aborted) return
    this.active?.hide()
    const res = Promise.withResolvers<T | undefined>()
    let settled = false
    const clear = opts.clearInput ?? true
    const restore = opts.restoreInput ?? true
    const history = this.#input.buffer.saveHistory()
    const prevInput = { ...history, redo: [...history.redo], undo: [...history.undo] }
    if (clear) this.#input.consume()
    const ref = opts.ref ?? createRef<Select<T>>()
    const node = this.#ui.open(() => this.#pick({ ...opts, input: this.#input, ref }))
    const select = ref()

    const ac = new AbortController()
    const done = (value?: T) => {
      if (settled) return
      settled = true
      abortSignal?.removeEventListener("abort", entry.close)
      ac.abort()
      const index = this.#active.indexOf(entry)
      const next = this.#active.at(index + 1)
      this.#active.splice(index, 1)
      if (next) {
        // Don't disturb a picker above this one. Restore past this picker's
        // input when the next picker closes instead.
        if (entry.restoreInput) next.restoreInput = entry.restoreInput
      } else {
        entry.restoreInput?.()
      }
      res.resolve(value)
      this.#ui.close(node)
      if (!next) this.active?.show()
      this.#open.set(this.#active.length > 0)
    }
    const entry: ActivePicker = { close: () => done(), node }
    entry.restoreInput = restore
      ? () => this.#input.buffer.restoreHistory(prevInput)
      : () => this.#input.consume()
    this.#active.push(entry)

    node.once("close", () => done(), { signal: ac.signal })
    node.once("unmount", () => done(), { signal: ac.signal })
    select.once("close", () => done(), { signal: ac.signal })
    select.once("accept", ({ item }) => done(item), { signal: ac.signal })
    select.once("complete", ({ item }) => done(item), { signal: ac.signal })
    abortSignal?.addEventListener("abort", entry.close, { once: true })
    if (abortSignal?.aborted) entry.close()
    else this.#open.set(true)

    return res.promise
  }
}
