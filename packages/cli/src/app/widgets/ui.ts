import type { UiSlot } from "@zaly/plugin"
import type { WidgetCollection } from "@zaly/plugin/widgets"
import type { Accessor, Actions, Ref } from "@zaly/tui"
import type { Input } from "@zaly/tui/widgets/input"
import type { App } from "../app.ts"
import type { Composer } from "../composer.ts"

import { memo, onCleanup, signal, toAccessor } from "@zaly/tui"
import { autocomplete } from "@zaly/tui/widgets/autocomplete"
import { box } from "@zaly/tui/widgets/box"
import { actionsSource, filesSource } from "@zaly/tui/widgets/completions"
import { divider } from "@zaly/tui/widgets/divider"
import { each } from "@zaly/tui/widgets/each"
import { overlay } from "@zaly/tui/widgets/overlay"
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"
import { resolve } from "pathe"
import { previewStatusLine } from "../program-status.ts"
import { footer } from "./footer.ts"

/**
 * Sticky footer tree: statusline, autocomplete popup, composer prompt.
 * Returned `input` is the composer node so `app.ts` can wire its
 * `submit` / `attach` handlers.
 */
export const appUi = ({
  app,
  composer,
  widgets,
}: {
  app: App
  composer: Composer
  widgets: WidgetCollection
}) => {
  const [gen, setGen] = signal(0)
  const ac = new AbortController()
  widgets.on("changed", (event) => event.widget.type === "ui" && setGen((g) => g + 1), {
    signal: ac.signal,
  })
  onCleanup(() => ac.abort())

  const slot = (kind: UiSlot) => {
    const ww = memo(() => {
      gen() // track changes to widgets
      return widgets.list("ui").filter((w) => w.kind === kind)
    })
    return each({
      children: (w) => widget(w)({}),
      items: ww,
    })
  }

  const queued = memo(() => app.queuedStartupSubmits)

  return box(
    { padding: [1, 0, 0, 0] },
    slot("ui:above"),
    box(
      { flexDirection: "column", padding: [0, 1], style: "ui", width: "fill" },
      show({
        children: () =>
          text(({ style }) => {
            const items = queued()
            const preview = previewStatusLine(items[0]?.value, 60) ?? "(message)"
            const extra = items.length > 1 ? ` (+${items.length - 1} more)` : ""
            return `${style.accent("⏳ Queued")} ${style.dim("·")} ${preview}${style.dim(`${extra} · Esc to edit`)}`
          }),
        when: memo(() => queued().length > 0),
      }),
      divider(),
      box(
        { flexDirection: "row", gap: 1 },
        text(({ style }) => style.primary("❯"), { width: 1 }),
        composer.ui.focus()
      ),
      divider(),
      slot("footer:above"),
      footer(app.state, widgets),
      slot("footer:below")
    ),
    slot("ui:below")
  )
}

export const autocompleteOverlay = (props: {
  app: App
  composer: Input | Ref<Input>
  actions: Actions
  enabled: Accessor<boolean>
}) => {
  const ac = autocomplete({
    enabled: props.enabled,
    frecency: async () => {
      if (!props.app.ready || props.app.acp) return () => 0
      const { extractFileUsage } = await import("@zaly/agent")
      const usage = extractFileUsage(props.app.agent.messages)
      const scores = new Map<string, number>()
      for (const u of usage) scores.set(u.path, u.score)
      return (file: string) => scores.get(resolve(file)) ?? 0
    },
    input: props.composer,
    maxHeight: toAccessor(() => props.app.$.ui.listHeight),
    reverse: true,
    sortEmpty: true,
    sources: {
      file: filesSource(),
      slash: actionsSource({ actions: props.actions }),
    },
  })
  const visible = memo(() => ac.visible)
  return overlay(
    {
      padding: [0, 1],
      relative: "ui",
      style: "ui",
      verticalAnchor: "bottom",
      visible,
      x: 0,
      y: 1,
    },
    divider({ style: "accent" }),
    ac
  )
}
