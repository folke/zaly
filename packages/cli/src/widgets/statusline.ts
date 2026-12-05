import type { FooterConfig } from "@zaly/config"
import type { ThemeKey } from "@zaly/tui"
import type { WidgetFactory } from "@zaly/tui/widgets/widget"
import type { AppState } from "../types.ts"

import { formatNumber as fmt, prettyPath } from "@zaly/shared"
import { memo } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { each } from "@zaly/tui/widgets/each"
import { spinner } from "@zaly/tui/widgets/spinner"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"

type FooterWidget = WidgetFactory<[props: AppState]>

const widgets = {
  branch: (props) =>
    text((ctx) => ctx.style.muted(`(${props.gitBranch})`), {
      visible: memo(() => !!props.gitBranch),
    }),
  context: (props) =>
    text(
      ({ style: s }) => {
        const u = props.usage
        if (!u) return ""
        const limit = props.model?.spec.contextSize ?? 0
        let pctStyle: ThemeKey = "success"
        const pct = limit > 0 ? Math.round((u.contextSize / limit) * 100) : 0
        if (pct >= 80) pctStyle = "error"
        else if (pct >= 60) pctStyle = "warn"
        const pcts = limit > 0 ? s.add(pctStyle)(` (${pct}%)`) : ""
        return `${s.dim("ctx")} ${fmt(u.contextSize)}${pcts}`
      },
      { visible: memo(() => (props.usage?.contextSize ?? 0) > 0) }
    ),
  cwd: (props) => (ctx) => ctx.style.success(prettyPath(props.cwd, "~")),
  empty: () => text(() => "", { visible: false }),
  model: (props) =>
    text((ctx) => (props.model ? ctx.style.success(props.model.id) : ctx.style.error("no model")), {
      visible: memo(() => props.model !== undefined || props.status !== "loading"),
    }),
  reasoning: (props) =>
    text(
      (ctx) =>
        props.reasoning && props.model?.spec.reasoning
          ? ctx.style.primary(`∴ ${props.reasoning}`)
          : "",
      { visible: memo(() => !!props.reasoning && !!props.model?.spec.reasoning) }
    ),
  scroll: (props) =>
    text(
      (ctx) => {
        if (props.scroll.offset >= props.scroll.total) return ""
        const pct = Math.round((props.scroll.offset / props.scroll.total) * 100)
        const pcts = pct > 0 ? ` (${pct}%)` : ""
        return ctx.style.warn.bold(`↓ ${props.scroll.below} lines${pcts}`)
      },
      { visible: memo(() => props.scroll.offset < props.scroll.total) }
    ),
  sep: () => text((ctx) => ctx.style.dim("·")),
  spinner: (props) => spinner({ color: "accent", idle: "✓", running: memo(() => props.loading) }),
  status: (props) =>
    text((ctx) => ctx.style.accent(props.status), {
      visible: memo(() => props.status !== "ready"),
    }),
  tasks: (props) =>
    text(
      (ctx) => {
        const tasks = props.tasks?.length ?? 0
        const str = tasks > 0 ? `${fmt(tasks)} ${tasks === 1 ? "task" : "tasks"}` : ""
        return props.status === "ready" ? ctx.style.accent(str) : ctx.style.muted(str)
      },
      { visible: memo(() => (props.tasks?.length ?? 0) > 0) }
    ),
  usage: (props) =>
    text(
      ({ style: s }) => {
        const u = props.usage
        if (!u) return ""
        const read = u.cacheRead > 0 ? ` ${s.dim("⚡")}${fmt(u.cacheRead)}` : ""
        const write = u.cacheWrite > 0 ? ` ${s.dim("+")}${fmt(u.cacheWrite)}` : ""
        return `${s.dim("↑")}${fmt(u.input)} ${s.dim("↓")}${fmt(u.output)}${read}${write}`
      },
      { visible: memo(() => (props.usage?.contextSize ?? 0) > 0) }
    ),
  zaly: () => (ctx) => ctx.style.primary.bold("zaly"),
} as const satisfies Record<string, FooterWidget>

type FooterWidgetType = keyof typeof widgets

const footerWidget = (props: AppState, type: FooterWidgetType) => widget(widgets[type])(props)

function createWidgets(props: AppState, spec: string | readonly string[]) {
  spec = Array.isArray(spec) ? spec : [spec]
  spec = spec.filter((w) => w in widgets) as FooterWidgetType[]
  const nodes = spec.map((w) => footerWidget(props, w as FooterWidgetType))
  return nodes.length === 1
    ? nodes[0]
    : box(
        {
          flexDirection: "row",
          gap: 1,
          visible: memo(() => nodes.some((node) => node.visible)),
          width: "fit",
        },
        ...nodes
      )
}

const defaults = {
  left: [["spinner", "zaly"], "status", "scroll", "tasks", ["cwd", "branch"], "context", "usage"],
  right: [["model", "reasoning"]],
} as const satisfies FooterConfig

/**
 * Single-line status: spinner · zaly · model · status · ctx · usage.
 * Each `Reactive<T>` is unwrapped inside the text closure so signals
 * auto-subscribe at render time — change a signal, only this line
 * re-renders. Usage section is suppressed before the first step.
 */
export const statusline = widget((props: AppState) =>
  box(
    { flexDirection: "row", gap: 0, width: "fill" },
    box(
      {
        flexDirection: "row",
        flexGrow: 1,
        flexWrap: "wrap",
        gap: 1,
        rowGap: 0,
        sep: footerWidget(props, "sep"),
      },
      each({
        children: (item) => createWidgets(props, item),
        items: memo(() => props.config.ui.footer?.left ?? defaults.left),
      })
    ),
    box(
      {
        flexDirection: "row",
        flexShrink: 1,
        flexWrap: "wrap",
        gap: 1,
        padding: [0, 0, 0, 1],
        rowGap: 0,
        sep: footerWidget(props, "sep"),
      },
      each({
        children: (item) => createWidgets(props, item),
        items: memo(() => props.config.ui.footer?.right ?? defaults.right),
      })
    )
  )
)
