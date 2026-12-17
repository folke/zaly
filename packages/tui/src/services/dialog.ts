import type { Node } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"
import type { OverlaySurface } from "../renderer/overlay.ts"
import type { Overlay, OverlayState } from "../widgets/overlay.ts"
import type { NodeOf, WidgetFactory } from "../widgets/widget.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { memo, signal, unwrap } from "../core/reactive.ts"
import { box } from "../widgets/box.ts"
import { button } from "../widgets/button.ts"
import { input } from "../widgets/input.ts"
import { markdown } from "../widgets/markdown.ts"
import { overlay } from "../widgets/overlay.ts"
import { show } from "../widgets/show.ts"
import { text } from "../widgets/text.ts"
import { widget } from "../widgets/widget.ts"

type PromptProps = {
  details?: Reactive<string>
  prompt: Reactive<string>
}

export type InputProps = PromptProps & {
  placeholder?: Reactive<string>
  icon?: string
  default?: string
}

export type ConfirmProps = PromptProps & {
  default?: boolean
  yes?: string
  no?: string
  signal?: AbortSignal
}

export class Dialog {
  #surface: OverlaySurface

  constructor(surface: OverlaySurface) {
    this.#surface = surface
  }

  #content(props: PromptProps) {
    return [
      text(props.prompt, { style: "title" }),
      show({
        children: () => markdown(memo(() => unwrap(props.details) ?? "")),
        when: props.details,
      }),
    ]
  }

  #overlay<T extends Node[] = Node[]>(state: Partial<OverlayState>, ...children: T): Overlay<T> {
    return overlay(
      {
        border: "rounded",
        gap: 1,
        horizontalAnchor: "center",
        maxWidth: "80%",
        padding: [1, 2, 1, 2],
        style: "overlay",
        verticalAnchor: "center",
        width: 80,
        x: 0.5,
        y: 0.5,
        ...(state.borderTitle !== undefined
          ? {}
          : { borderTitle: "esc", borderTitleAlign: "right", borderTitleStyle: "accent" }),
        ...state,
        removeOnClose: true,
      },
      ...children
    )
  }

  #confirm(props: ConfirmProps, resolve: (value?: boolean) => void) {
    const yes = signal(props.default ?? true)
    const ret = this.#overlay(
      { padding: [1, 2, 0, 2] },
      ...this.#content(props),
      box(
        { flexDirection: "row", flexWrap: "wrap", gap: 1, style: "ui", width: "fill" },
        button({ active: yes.get, content: props.yes ?? "Yes" }),
        button({ active: memo(() => !yes.get()), content: props.no ?? "No" })
      )
    )
      .on("unmount", () => resolve(undefined))
      .withActions({
        "confirm.submit": {
          desc: "Submit input",
          fn: () => resolve(yes.get()),
          keys: ["enter"],
        },
        "confirm.toggle": {
          desc: "Toggle selection",
          fn: () => yes.set((prev) => !prev),
          keys: ["right", "left", "tab"],
        },
      })
      .focus()
    return ret
  }

  #input(props: InputProps, resolve: (value?: string) => void) {
    const icon = props.icon ?? "❯"
    const iw = stringWidth(icon)
    const ret = this.#overlay(
      {},
      ...this.#content(props),
      box(
        { flexDirection: "row", gap: 1, style: "ui" },
        text(({ style }) => style.primary(icon), { width: iw }),
        input({ maxHeight: 8, placeholder: props.placeholder, value: props.default })
          .focus()
          .on("submit", (ev) => resolve(ev.value))
      )
    ).on("unmount", () => resolve(undefined))
    return ret
  }

  async input(props: InputProps | string): Promise<string | undefined> {
    props = typeof props === "string" ? { prompt: props } : props
    const submit = Promise.withResolvers<string | undefined>()
    const node = this.#surface.open(() => this.#input(props, submit.resolve))
    void submit.promise.finally(() => this.#surface.close(node))
    return submit.promise
  }

  async confirm(props: ConfirmProps | string): Promise<boolean | undefined> {
    props = typeof props === "string" ? { prompt: props } : props
    const abortSignal = props.signal
    if (abortSignal?.aborted) return
    const submit = Promise.withResolvers<boolean | undefined>()
    const node = this.#surface.open(() => this.#confirm(props, submit.resolve))
    const abort = () => submit.resolve(undefined)
    abortSignal?.addEventListener("abort", abort, { once: true })
    if (abortSignal?.aborted) abort()
    try {
      return await submit.promise
    } finally {
      abortSignal?.removeEventListener("abort", abort)
      this.#surface.close(node)
    }
  }

  overlay<T extends WidgetFactory>(w: T, opts: Partial<OverlayState> = {}): Overlay<[NodeOf<T>]> {
    return this.#surface.open(() => this.#overlay(opts, widget(w)({})).focus()) as Overlay<
      [NodeOf<T>]
    >
  }
}
