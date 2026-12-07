import type { Reactive } from "../core/reactive.ts"

import { stringWidth, truncateAnsi } from "@zaly/shared/ansi"
import { effect, memo, unwrap } from "../core/reactive.ts"
import { box } from "./box.ts"
import { text } from "./text.ts"
import { widget } from "./widget.ts"

export type ButtonProps = {
  content: Reactive<string>
  active?: Reactive<boolean>
  /** Preferred minimum outer width. Grows to fit the label when space permits. */
  width?: number
}

/** A bordered button label. The containing control owns focus and activation. */
export const button = widget((props: ButtonProps) => {
  const width = memo(() => Math.max(props.width ?? 10, stringWidth(unwrap(props.content)) + 4))
  const borderStyle = memo(() => (unwrap(props.active) ? "accent" : "borderTitle"))
  const ret = box(
    {
      border: "rounded",
      borderStyle,
      maxWidth: "100%",
      padding: [0, 1],
      style: "ui",
      width: width(),
    },
    text(
      (ctx) => {
        const label = truncateAnsi(unwrap(props.content), ctx.width, "…")
        const padding = Math.max(0, ctx.width - stringWidth(label))
        const left = Math.floor(padding / 2)
        return ctx.style.borderTitle.bold(" ".repeat(left) + label + " ".repeat(padding - left))
      },
      { wrap: "none" }
    )
  )
  effect(() => {
    ret.state.width = width()
  })
  return ret
})
