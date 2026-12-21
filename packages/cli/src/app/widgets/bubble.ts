import type { AnyStyle, Node, Reactive, Ref } from "@zaly/tui"
import type { Box } from "@zaly/tui/widgets/box"

import { createRef, effect, memo, unwrap } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { show } from "@zaly/tui/widgets/show"
import { spinner } from "@zaly/tui/widgets/spinner"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"

export type BubbleStyle = {
  icon: string
  color: AnyStyle
  highlight?: boolean
}

const bubbles = {
  assistant: { color: "fg", icon: "●" },
  default: { color: "fg", icon: "●" },
  error: { color: "error", icon: "●" },
  info: { color: "info", icon: "●" },
  reasoning: { color: "quiet", icon: "∴" },
  success: { color: "success", icon: "●" },
  user: { color: "primary", highlight: true, icon: "❯" },
  warn: { color: "warn", icon: "●" },
} as const satisfies Record<string, BubbleStyle>

export type BubbleType = keyof typeof bubbles

export type BubbleProps = {
  style?: Reactive<BubbleType | Partial<BubbleStyle> | undefined>
  pending?: Reactive<boolean>
  childrenBox?: Ref<Box>
  compact?: Reactive<boolean>
  hidden?: Reactive<boolean>
}

export const bubble = widget((props: BubbleProps, ...children: readonly Node[]) => {
  const b = memo((): BubbleStyle => {
    const s = unwrap(props.style)
    if (typeof s === "object") return { ...bubbles.default, ...s }
    if (typeof s === "string") return bubbles[s]
    return bubbles.default
  })
  const inner = createRef<Box>()
  const ret = box(
    {
      group: props.compact
        ? memo(() => (unwrap(props.compact) ? "compact" : undefined))
        : undefined,
      padding: [1, 0, 0, 0],
      visible: props.hidden ? memo(() => !unwrap(props.hidden)) : undefined,
      width: "fill",
    },
    box(
      {
        flexDirection: "row",
        padding: [0, 0, 0, 1],
        width: "fill",
      },
      show({
        children: () =>
          spinner({
            color: memo(() => b().color),
            frames: "circle",
            running: props.pending,
          }),
        fallback: () => text(({ style }) => style.add(b().color)(b().icon)),
        when: props.pending,
      }),
      box({ flexDirection: "column", padding: [0, 1], width: "fill" }, ...children).ref(
        props.childrenBox
      )
    ).ref(inner)
  )
  effect(() => {
    ret.state.sticky = unwrap(props.pending) ?? false
    const highlight = b().highlight
    const compact = unwrap(props.compact)
    const groupIdx = compact ? ret.groupIdx : 0
    ret.state.padding = groupIdx > 0 ? [0, 0, 0, 0] : [1, 0, 0, 0]
    inner().state.padding = highlight ? [1, 0, 1, 1] : [0, 0, 0, 1]
    inner().state.style = highlight ? "highlight" : undefined
  })
  return ret
})
