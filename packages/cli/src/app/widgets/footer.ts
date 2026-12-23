import type { ResolvedConfig } from "@zaly/config"
import type { AnyStyle, ThemeKey } from "@zaly/tui"
import type { BoxStyle } from "@zaly/tui/widgets/box"
import type { App } from "../app.ts"
import type { LayoutItem, LayoutWidgets } from "./layout.ts"

import { defaultSettings } from "@zaly/config"
import { formatNumber as fmt, prettyPath } from "@zaly/shared"
import { memo } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { each } from "@zaly/tui/widgets/each"
import { show } from "@zaly/tui/widgets/show"
import { spinner } from "@zaly/tui/widgets/spinner"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"
import { WidgetLayout } from "./layout.ts"

export type ResolvedFooter = {
  left: LayoutItem[]
  right: LayoutItem[]
  sep: LayoutItem
}

const builtin = {
  branch: {
    desc: "Current Git branch, hidden outside a Git repository",
    widget: (props) =>
      text((ctx) => ctx.style.muted(`(${props.gitBranch})`), {
        visible: memo(() => !!props.gitBranch),
      }),
  },
  context: {
    desc: "Context tokens and percentage of the model's context limit",
    widget: (props) =>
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
  },
  cwd: {
    desc: "Current working directory",
    widget: (props) => text((ctx) => ctx.style.success(prettyPath(props.cwd, "~"))),
  },
  empty: {
    desc: "Hidden widget with no layout footprint",
    widget: () => text(() => "", { visible: false }),
  },
  model: {
    desc: "Active model identifier",
    widget: (props) =>
      text(
        (ctx) => (props.model ? ctx.style.success(props.model.id) : ctx.style.error("no model")),
        {
          visible: memo(() => props.model !== undefined || props.status !== "loading"),
        }
      ),
  },
  reasoning: {
    desc: "Reasoning effort level, when supported by the active model",
    widget: (props) =>
      text(
        (ctx) =>
          props.reasoning && props.model?.spec.reasoning
            ? ctx.style.primary(`∴ ${props.reasoning}`)
            : "",
        { visible: memo(() => !!props.reasoning && !!props.model?.spec.reasoning) }
      ),
  },
  scroll: {
    desc: "Lines below the viewport and scroll position",
    widget: (props) =>
      text(
        (ctx) => {
          if (props.scroll.offset >= props.scroll.total) return ""
          const pct = Math.round((props.scroll.offset / props.scroll.total) * 100)
          const pcts = pct > 0 ? ` (${pct}%)` : ""
          return ctx.style.warn.bold(`↓ ${props.scroll.below} lines${pcts}`)
        },
        { visible: memo(() => props.scroll.offset < props.scroll.total) }
      ),
  },
  sep: {
    desc: "Separator between footer groups",
    widget: () => text((ctx) => ctx.style.dim("·")),
  },
  spinner: {
    desc: "Animated activity indicator, with a check mark when idle",
    widget: (props) => spinner({ color: "accent", idle: "✓", running: memo(() => props.working) }),
  },
  status: {
    desc: "Agent status, hidden when ready",
    widget: (props) =>
      text((ctx) => ctx.style.accent(props.status), {
        visible: memo(() => props.status !== "ready"),
      }),
  },
  tasks: {
    desc: "Number of active background tasks",
    widget: (props) =>
      text(
        (ctx) => {
          const tasks = props.tasks?.length ?? 0
          const str = tasks > 0 ? `${fmt(tasks)} ${tasks === 1 ? "task" : "tasks"}` : ""
          return props.status === "ready" ? ctx.style.accent(str) : ctx.style.muted(str)
        },
        { visible: memo(() => (props.tasks?.length ?? 0) > 0) }
      ),
  },
  usage: {
    desc: "Input, output, cache-read and cache-write token counts",
    widget: (props) =>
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
  },
  vim: {
    desc: "Vim mode indicator, hidden when disabled",
    widget: ({ vim }) =>
      text(
        ({ style }) => {
          const styles: Record<string, AnyStyle> = {
            c: "primary",
            d: "error",
            insert: "primary",
            normal: "success",
            operator: "accent",
            visual: "info",
          }
          const mode = vim?.mode === "operator" ? "op" : (vim?.mode ?? "normal")
          let s = styles[mode]
          let m = mode
          if (mode === "op") {
            s = styles[vim?.operator?.keys ?? "op"] ?? s
            m = vim?.operator?.desc ?? "operator"
          }
          return style.add(s).inverse(` ${m.toUpperCase()} `)
        },
        { visible: memo(() => !!vim && vim.mode !== "insert") }
      ),
  },
  zaly: {
    desc: "Zaly application name",
    widget: () => text((ctx) => ctx.style.primary.bold("zaly")),
  },
} as const satisfies LayoutWidgets

export class FooterLayout extends WidgetLayout<"footer"> {
  constructor(app: App) {
    super("footer", app, builtin)
  }

  get defaults() {
    return [...defaultSettings.ui.footer.left, ...defaultSettings.ui.footer.right]
  }

  update(config: ResolvedConfig) {
    this.state.footer = structuredClone(config.ui.footer)
  }

  resolve(): ResolvedFooter {
    const [left, right, [sep]] = this.$resolve([
      this.state.footer.left,
      this.state.footer.right,
      ["sep"],
    ])
    return { left, right, sep }
  }
}

/**
 * Single-line status: spinner · zaly · model · status · ctx · usage.
 * Each `Reactive<T>` is unwrapped inside the text closure so signals
 * auto-subscribe at render time — change a signal, only this line
 * re-renders. Usage section is suppressed before the first step.
 */
export const footer = widget((app: App) => {
  const { state: props } = app

  const layout = new FooterLayout(app)
  layout.attach()

  const resolved = memo(() => layout.resolve())
  const left = memo(() => resolved().left)
  const right = memo(() => resolved().right)

  const sepFactory = memo(() => resolved().sep)

  const boxStyle = (): BoxStyle =>
    ({
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 1,
      height: 1,
      rowGap: 0,
      sep: memo(() => widget(sepFactory())(props)),
    }) as const
  return box(
    { flexDirection: "row", gap: 0, width: "fill" },
    show(
      {
        children: () =>
          box(
            { ...boxStyle(), flexGrow: 1 },
            each({
              children: (item) => item.widget(props),
              items: left,
              key: (item) => item.id,
            })
          ),
        when: memo(() => left().length > 0),
      },
      {
        children: () =>
          box(
            { ...boxStyle(), flexShrink: 0, padding: [0, 0, 0, 1] },
            each({
              children: (item) => item.widget(props),
              items: right,
              key: (item) => item.id,
            })
          ),
        when: memo(() => right().length > 0),
      }
    )
  )
})
