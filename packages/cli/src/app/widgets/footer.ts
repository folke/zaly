import type { FooterConfig } from "@zaly/config"
import type { CustomWidget, FooterProps } from "@zaly/plugin"
import type { WidgetCollection } from "@zaly/plugin/widgets"
import type { Node, ThemeKey } from "@zaly/tui"
import type { BoxStyle } from "@zaly/tui/widgets/box"
import type { WidgetFactory } from "@zaly/tui/widgets/widget"
import type { AppState } from "../../types.ts"

import { formatNumber as fmt, prettyPath } from "@zaly/shared"
import { memo, onCleanup, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { each } from "@zaly/tui/widgets/each"
import { show } from "@zaly/tui/widgets/show"
import { spinner } from "@zaly/tui/widgets/spinner"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"

type FooterWidget = WidgetFactory<FooterProps> & { desc?: string }
type FooterItem = { id: string; widget: (props: AppState) => Node }
type ResolvedFooter = { left: FooterItem[]; right: FooterItem[]; sep: CustomWidget<"footer"> }
type FooterRevs = Map<string, { widget: FooterWidget; rev: number }>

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
    widget: (props) => spinner({ color: "accent", idle: "✓", running: memo(() => props.loading) }),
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
        {
          visible: memo(() => {
            const u = props.usage
            return u !== undefined && u.input + u.output + u.cacheRead + u.cacheWrite > 0
          }),
        }
      ),
  },
  zaly: {
    desc: "Zaly application name",
    widget: (props) =>
      text((ctx) => {
        const brand = ctx.style.primary.bold("zaly")
        const appState = props as AppState
        const btwPanel = appState.btwPanel ? ` ${ctx.style.info("btw")}` : ""
        const btwBranches = appState.btwBranches
        const btw =
          btwBranches && btwBranches.count > 0
            ? ` ${ctx.style.info(`btw:${btwBranches.count}${btwBranches.running > 0 ? "…" : ""}`)}`
            : ""
        if (!props.agentName) return `${brand}${btwPanel}${btw}`
        const tools = (props.agentTools?.length ?? 0) > 0 ? ctx.style.success("+tools") : ""
        const mode =
          props.agentMode && props.agentMode !== "default"
            ? ` ${ctx.style.muted(`(${props.agentMode})`)}`
            : ""
        return `${brand}${ctx.style.dim("/")}${ctx.style.accent.bold(props.agentName)}${tools}${mode}${btwPanel}${btw}`
      }),
  },
} as const satisfies Record<string, FooterWidget>

const builtinWidgets = new Map<string, CustomWidget<"footer">>(
  Object.entries<FooterWidget>(builtin).map(([kind, factory]) => [
    kind,
    { kind, type: "footer", ...(typeof factory === "function" ? { widget: factory } : factory) },
  ])
)

export function getFooterWidgets(widgets: WidgetCollection): Map<string, CustomWidget<"footer">> {
  const registered = new Map<string, CustomWidget<"footer">>()
  for (const w of widgets.list("footer")) {
    if (!registered.has(w.kind)) registered.set(w.kind, w)
  }
  return new Map([...builtinWidgets, ...registered])
}

function createWidgets(props: FooterProps, spec: readonly FooterWidget[]) {
  const nodes = spec.map((w) => widget(w)(props))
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

function resolveFooter(
  config: FooterConfig,
  widgets: WidgetCollection,
  revs: FooterRevs
): ResolvedFooter {
  const registered = widgets.list("footer").map((w) => w.kind)

  const all = getFooterWidgets(widgets)

  // Update widget versions
  for (const [name, w] of all.entries()) {
    const rev = revs.get(name)?.rev ?? 0
    if (w !== revs.get(name)?.widget) revs.set(name, { rev: rev + 1, widget: w })
  }

  const parse = (spec: string[]) =>
    spec
      .map((s) => s.split(/\s+/).filter((w) => w === "*" || all.has(w)))
      .filter((g) => g.length > 0)

  const left = parse(config.left)
  const right = parse(config.right)

  const used = new Set([...left.flat(), ...right.flat()])
  const extra = new Set(registered).difference(used)
  extra.delete("sep")

  const items = (spec: string[][]): FooterItem[] => {
    const groups: string[][] = []

    // Resolve any `*` groups in the spec to the extra registered widgets
    for (const group of spec) {
      let pending: string[] = []
      for (const name of group) {
        if (name !== "*") {
          pending.push(name)
          continue
        }
        if (pending.length) groups.push(pending)
        pending = []
        groups.push(...[...extra].map((w) => [w]))
        extra.clear()
      }
      if (pending.length) groups.push(pending)
    }

    // Map to FooterItem objects with unique IDs and widget factories
    return groups.map((group) => ({
      id: JSON.stringify(group.map((name) => [name, revs.get(name)?.rev ?? 0])),
      widget: (props) =>
        createWidgets(
          props,
          group.map((w) => all.get(w)!)
        ),
    }))
  }
  return {
    left: items(left),
    right: items(right),
    sep: all.get("sep")!,
  }
}

/**
 * Single-line status: spinner · zaly · model · status · ctx · usage.
 * Each `Reactive<T>` is unwrapped inside the text closure so signals
 * auto-subscribe at render time — change a signal, only this line
 * re-renders. Usage section is suppressed before the first step.
 */
export const footer = widget((props: AppState, widgets: WidgetCollection) => {
  const revs: FooterRevs = new Map()

  const [gen, setGen] = signal(0)
  const ac = new AbortController()
  widgets.on("changed", (ev) => ev.widget.type === "footer" && setGen((g) => g + 1), {
    signal: ac.signal,
  })
  onCleanup(() => ac.abort())

  const resolved = memo(() => {
    gen() // track generation
    return resolveFooter(props.footer, widgets, revs)
  })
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
