import type { ThemeKey } from "@zaly/tui"
import type { StyleBuilder } from "@zaly/tui/style"
import type { AppState } from "../types.ts"

import { formatNumber as fmt, prettyPath } from "@zaly/shared"
import { memo } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { spinner } from "@zaly/tui/widgets/spinner"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"

type Component = string | undefined | (() => string | undefined)
function createComponents(s: StyleBuilder) {
  const dot = s.dim("·")
  const components: Component[] = []
  return {
    push: (c: Component) => components.push(c),
    render: () =>
      components
        .map((c) => (typeof c === "function" ? c() : c))
        .filter((c): c is string => !!c)
        .join(` ${dot} `),
  }
}

/**
 * Single-line status: spinner · zaly · model · status · ctx · usage.
 * Each `Reactive<T>` is unwrapped inside the text closure so signals
 * auto-subscribe at render time — change a signal, only this line
 * re-renders. Usage section is suppressed before the first step.
 */
export const statusline = widget((props: AppState) =>
  box(
    { flexDirection: "row", gap: 1 },
    spinner({ color: "accent", idle: "✓", running: memo(() => props.loading) }),
    text(
      ({ style: s }) => {
        if (props.step < 0) return "" // subscribe to step for usage refresh

        const components = createComponents(s)

        components.push(s.primary.bold("zaly"))

        const tasks = props.tasks?.length ?? 0
        const taskStatus = tasks > 0 ? `${fmt(tasks)} ${tasks === 1 ? "task" : "tasks"}` : ""
        const ready = props.status === "ready"

        if (!ready) components.push(s.accent(props.status))
        if (taskStatus) components.push(ready ? s.accent(taskStatus) : s.muted(taskStatus))

        if (props.scroll.offset < props.scroll.total) {
          const pct = Math.round((props.scroll.offset / props.scroll.total) * 100)
          const pcts = pct > 0 ? ` (${pct}%)` : ""
          const below = props.scroll.below
          components.push(s.warn.bold(`↓ ${below} lines${pcts}`))
        }

        const cwd = [s.success(prettyPath(props.cwd, "~"))]
        if (props.gitBranch) cwd.push(s.muted(`(${props.gitBranch})`))
        components.push(cwd.join(" "))

        const u = props.usage

        if (u && u.contextSize > 0) {
          const limit = props.model?.spec.contextSize ?? 0
          components.push(() => {
            let pctStyle: ThemeKey = "success"
            const pct = limit > 0 ? Math.round((u.contextSize / limit) * 100) : 0
            if (pct >= 80) pctStyle = "error"
            else if (pct >= 60) pctStyle = "warn"
            const pcts = limit > 0 ? s.add(pctStyle)(` (${pct}%)`) : ""
            return `${s.dim("ctx")} ${fmt(u.contextSize)}${pcts}`
          })

          components.push(() => {
            const read = u.cacheRead > 0 ? ` ${s.dim("⚡")}${fmt(u.cacheRead)}` : ""
            const write = u.cacheWrite > 0 ? ` ${s.dim("+")}${fmt(u.cacheWrite)}` : ""
            return `${s.dim("↑")}${fmt(u.input)} ${s.dim("↓")}${fmt(u.output)}${read}${write}`
          })
        }

        return components.render()
      },
      { flexGrow: 1, wrap: "none" }
    ),
    text(
      ({ style: s }) => {
        if (props.step < 0) return "" // subscribe to step for usage refresh

        const components = createComponents(s)

        components.push(() => {
          const m = props.model
          const reasoning =
            props.reasoning && m?.spec.reasoning ? s.primary(` ∴ ${props.reasoning}`) : ""
          if (!m) return props.status === "loading" ? undefined : s.error("no model")
          return `${s.success(m.id)}${reasoning}`
        })

        return components.render()
      },
      { wrap: "none" }
    )
  )
)
