import type { Node } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"
import type { OverlaySurface } from "../renderer/overlay.ts"
import type { Overlay, OverlayState } from "../widgets/overlay.ts"
import type { NodeOf, WidgetFactory } from "../widgets/widget.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { memo, signal, unwrap } from "../core/reactive.ts"
import { overlay } from "../widgets/overlay.ts"
import { widget } from "../widgets/widget.ts"

type PromptProps = {
  details?: Reactive<string>
  prompt: Reactive<string>
}

async function deps() {
  const [{ box }, { button }, { input }, { markdown }, { show }, { text }] = await Promise.all([
    import("../widgets/box.ts"),
    import("../widgets/button.ts"),
    import("../widgets/input.ts"),
    import("../widgets/markdown.ts"),
    import("../widgets/show.ts"),
    import("../widgets/text.ts"),
  ])
  return { box, button, input, markdown, show, text }
}

type DialogDeps = Awaited<ReturnType<typeof deps>>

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
  #deps?: DialogDeps

  constructor(surface: OverlaySurface) {
    this.#surface = surface
  }

  get deps(): DialogDeps {
    if (!this.#deps) throw new Error("Dialog dependencies not loaded yet")
    return this.#deps
  }

  #content(props: PromptProps) {
    return [
      this.deps.text(props.prompt, { style: "title" }),
      this.deps.show({
        children: () => this.deps.markdown(memo(() => unwrap(props.details) ?? "")),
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
      this.deps.box(
        { flexDirection: "row", flexWrap: "wrap", gap: 1, style: "ui", width: "fill" },
        this.deps.button({ active: yes.get, content: props.yes ?? "Yes" }),
        this.deps.button({ active: memo(() => !yes.get()), content: props.no ?? "No" })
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
      this.deps.box(
        { flexDirection: "row", gap: 1, style: "ui" },
        this.deps.text(({ style }) => style.primary(icon), { width: iw }),
        this.deps
          .input({ maxHeight: 8, placeholder: props.placeholder, value: props.default })
          .focus()
          .on("submit", (ev) => resolve(ev.value))
      )
    ).on("unmount", () => resolve(undefined))
    return ret
  }

  async input(props: InputProps | string): Promise<string | undefined> {
    this.#deps ??= await deps()
    props = typeof props === "string" ? { prompt: props } : props
    const submit = Promise.withResolvers<string | undefined>()
    const node = this.#surface.open(() => this.#input(props, submit.resolve))
    void submit.promise.finally(() => this.#surface.close(node))
    return submit.promise
  }

  async confirm(props: ConfirmProps | string): Promise<boolean | undefined> {
    this.#deps ??= await deps()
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
