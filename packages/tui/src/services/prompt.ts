import type { Reactive } from "../core/reactive.ts"
import type { State } from "../core/state.ts"
import type { OverlaySurface } from "../renderer/overlay.ts"
import type { BoxStyle } from "../widgets/box.ts"
import type { OverlayState } from "../widgets/overlay.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { memo, signal, unwrap } from "../core/reactive.ts"
import { box } from "../widgets/box.ts"
import { button } from "../widgets/button.ts"
import { input } from "../widgets/input.ts"
import { markdown } from "../widgets/markdown.ts"
import { overlay } from "../widgets/overlay.ts"
import { show } from "../widgets/show.ts"
import { text } from "../widgets/text.ts"

const defaults: State<OverlayState & BoxStyle> = {
  border: "rounded",
  borderTitle: "esc",
  borderTitleAlign: "right",
  borderTitleStyle: "accent",
  gap: 1,
  horizontalAnchor: "center",
  maxWidth: "80%",
  style: "overlay",
  verticalAnchor: "center",
  width: 80,
  x: 0.5,
  y: 0.5,
}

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
}

export class Prompt {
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

  #confirm(props: ConfirmProps, resolve: (value?: boolean) => void) {
    const yes = signal(props.default ?? true)
    const ret = overlay(
      { ...defaults, padding: [1, 2, 0, 2] },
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
    const ret = overlay(
      { ...defaults, padding: [1, 2, 1, 2] },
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
    const submit = Promise.withResolvers<boolean | undefined>()
    const node = this.#surface.open(() => this.#confirm(props, submit.resolve))
    void submit.promise.finally(() => this.#surface.close(node))
    return submit.promise
  }
}
