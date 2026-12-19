import type { TokenCount, TokenStats } from "@zaly/agent"
import type { TreeItem } from "@zaly/tui/widgets/tree"
import type { App } from "./app.ts"

import { tokenStats } from "@zaly/agent"
import { formatNumber } from "@zaly/shared"
import { stringWidth } from "@zaly/shared/ansi"
import { memo, signal } from "@zaly/tui"
import { markdown } from "@zaly/tui/widgets/markdown"
import { responsive } from "@zaly/tui/widgets/responsive"

type TokenItem = TreeItem & Omit<TokenStats, "children"> & { children?: TokenItem[] }

function toItem(stats: TokenStats): TokenItem {
  const { children, ...rest } = stats
  return {
    ...rest,
    children: children
      ? [...children.values()].map(toItem).toSorted((a, b) => b.tokens - a.tokens)
      : undefined,
    text: rest.key,
  }
}

function fmt(n: number): string {
  return n.toLocaleString("en-US").replace(/,/g, "_")
}

export async function contextTree(app: App) {
  const model = app.agent.ctx.model
  if (!model) {
    return app.notify("No model selected. Please select a model first.", { level: "error" })
  }
  const prompt = await app.ctx
    .prompts()
    .then((p) =>
      p.render({
        cwd: app.agent.ctx.cwd,
        model,
        session: app.agent.ctx.session,
        trusted: app.config.trusted ?? false,
      })
    )
  const tools = await app.ctx.tools().then((t) => t.load())
  const masker = await app.agent.ctx.masker()

  const collapsed = new Set<string>(["tool-result", "compaction-summary", "user-tool-use", "task"])
  const expand = (c: TokenCount) => !collapsed.has(c.type) && !(c.kind && collapsed.has(c.kind))

  const estimate = { model: model.spec, reasoning: app.agent.ctx.reasoning }
  const all = tokenStats(app.agent.messages, { ...estimate, expand, prompt, tools })
  const effective = masker?.enabled
    ? tokenStats(await masker.mask(app.agent.messages), {
        ...estimate,
        expand,
        prompt,
        tools,
      })
    : undefined

  const allItems = toItem(all)
  const effectiveItems = effective ? toItem(effective) : undefined
  const [showAll, setShowAll] = signal(false)

  const root = memo(() => (!showAll() && effectiveItems ? effectiveItems : allItems))
  const pct = effective ? Math.round((effective.tokens / all.tokens) * 100) : 100

  const fullDetails = `The tree shows the token usage of the current context, including prompts, messages, and tools.

> [!NOTE]
> Token counts are **estimated** and may not be exact.

- **messages:** \`${formatNumber(all.count)}\`
- **tokens:** \`${formatNumber(all.tokens)}\`
${effective ? `  - \`${formatNumber(all.tokens - effective.tokens)}\` masked out` : ""}
${effective ? `  - \`${formatNumber(effective.tokens)}\` effective __(${pct}%)__` : ""}`
  const compactDetails = `The tree shows **estimated** token usage of the current context, including prompts, messages, and tools.

- \`${formatNumber(all.count)}\` **messages** · \`${formatNumber(all.tokens)}\` **tokens**${effective ? ` · \`${formatNumber(effective.tokens)}\` **effective** _(${pct}%)_` : ""}`

  await app.pick({
    actions: effective
      ? {
          "context.toggle": {
            desc: "Toggle raw/effective tokens",
            fn: () => setShowAll((v) => !v),
            keys: ["enter", "tab"],
            priority: 10,
          },
        }
      : undefined,
    details: () =>
      responsive({
        children: () => markdown(fullDetails),
        fallback: () => markdown(compactDetails),
        when: (layout) => layout.rows - layout.uiHeight >= 28,
      }),
    maxHeight: app.config.$.ui.treeHeight,
    render: (item, ctx) => {
      const s = ctx.style
      const pw = ctx.prefixWidth ?? 0
      const kw = stringWidth(item.key)
      const count = fmt(item.count).padStart(Math.max(0, 30 - pw - kw), " ")
      const tokens = fmt(item.tokens).padStart(14)
      return `${s.delim("○")} ${s.primary(item.key)} ${s.syntaxNumber(count)}${s.syntaxDelimiter("x")} ${s.syntaxNumber(tokens)}${s.muted(" tokens")}`
    },
    root: false,
    title: memo(
      () => `Context Token Usage (${!showAll() && effectiveItems ? "effective" : "raw"})`
    ),
    tree: root,
    whichKey: true,
  })
}
