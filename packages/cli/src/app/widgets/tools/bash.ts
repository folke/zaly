import type { BashTool, FindTool, GrepTool } from "@zaly/agent"
import type { ParamsOf } from "@zaly/ai"
import type { ToolProps } from "@zaly/plugin"
import type { ToolRenderer } from "./registry.ts"

import { justText } from "@zaly/ai"
import { memo } from "@zaly/tui"
import { formatLines } from "@zaly/tui/text"
import { box } from "@zaly/tui/widgets/box"
import { code } from "@zaly/tui/widgets/code"
import { log } from "@zaly/tui/widgets/log"
import { fragment, show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { toolPreview } from "../params.ts"
import { defaultRenderer } from "./default.ts"

const PREVIEW_LINE_LIMIT = 10
const ignore = new Set(["limit", "max_columns", "pattern", "paths", "glob", "description", "desc"])

function bashCmd(props: Readonly<ToolProps<BashTool>>) {
  if (props.name === "bash") {
    const p = props.params as Partial<ParamsOf<BashTool>>
    return p.command ?? ""
  } else if (props.name === "find" || props.name === "grep") {
    const p = props.params as Partial<ParamsOf<FindTool | GrepTool>>
    const cmd = [props.name]
    const all = p as Record<string, string | string[] | undefined>
    const positional = props.name === "find" ? all.glob : all.pattern
    if (typeof positional === "string") cmd.push(positional)
    else if (Array.isArray(positional)) cmd.push(...positional)
    if (p.paths) cmd.push(...p.paths)
    // oxlint-disable-next-line prefer-const
    for (let [k, v] of Object.entries(p)) {
      if (ignore.has(k)) continue
      k = k.replace(/_/g, "-") // normalize kebab/underscore for flag generation
      if (v === true) {
        cmd.push(`--${k}`)
      } else if (v === false) {
        cmd.push(`--no-${k}`)
      } else if (Array.isArray(v)) {
        for (const a of v) {
          cmd.push(`--${k}`, a)
        }
      } else {
        cmd.push(`--${k}`, String(v))
      }
    }

    return [cmd[0], ...cmd.slice(1).map((a) => (/\s/.test(a) ? JSON.stringify(a) : a))].join(" ")
  }
  return ""
}

/** Result renderer for the `bash` tool.
 *
 *  Two stacked code blocks share the `code` theme backdrop so they
 *  read as one continuous session:
 *
 *    1. The command — `bash`-tokenized, so multi-line commands
 *       (`\` continuations, `&&` chains, heredocs, function bodies)
 *       highlight correctly. The line-anchored `shellsession` grammar
 *       can't continue tokenization across lines, which is why we
 *       split the rendering rather than wrap the whole thing in it.
 *
 *    2. The output — no lang, so it gets the same backdrop without
 *       being mis-tokenized when the captured text happens to contain
 *       shell-shaped fragments. */
export const bashRenderer: ToolRenderer<BashTool> = {
  bubble(props) {
    const c = props.result?.meta?.code ?? 0
    if (c === 1) return "warn"
    if (c > 1) return "error"
  },
  call(props) {
    if (props.name !== "bash") return defaultRenderer.call(props)
    const cmd = memo(() => bashCmd(props))
    return show(
      {
        children: () =>
          box(
            { flexDirection: "row" },
            text(({ style }) => `${style.primary.bold(props.name)}(`),
            code({
              code: memo(() => cmd().replaceAll(/\s+/g, " ").trim()),
              lang: "bash",
              maxLineLength: 120,
              style: false,
            }),
            text(")", { flexGrow: 1 })
          ),
        fallback: () => toolPreview(props.name),
        when: memo(() => props.mode === "compact" && !!cmd()),
      },
      {
        children: () => text(({ style }) => style.dim(props.desc)),
        when: memo(() => props.desc),
      },
      {
        children: () =>
          box(
            { flexDirection: "row", padding: [0, 1], style: "code", width: "fit" },
            text("❯ ", { style: "primary", width: 2 }),
            code({ code: cmd, lang: "bash", style: false, wrap: "word" })
          ),
        when: memo(() => props.mode !== "compact" && !props.result && !!cmd()),
      }
    )
  },
  result(props) {
    const command = memo(() => bashCmd(props))
    const violations = memo(() => {
      const vv = new Set((props.result?.meta?.violations ?? []).map((v) => v.line))
      if (props.name !== "bash" || !vv.size) return ""
      const label = props.result?.meta?.possibleViolations ? "Possible sandbox" : "Sandbox"
      if (vv.size === 1) return `${label} violation: ${[...vv][0]}`
      return [`${label} violations:`, ...[...vv].map((v) => `- ${v}`)].join("\n")
    })

    return fragment(
      box(
        { flexDirection: "column", padding: [0, 1], style: "code", width: "fit" },
        box(
          { flexDirection: "row", width: "fit" },
          text("❯ ", { style: "primary", width: 2 }),
          code({ code: command, lang: "bash", style: false, wrap: "word" })
        ),
        text({
          content: (ctx) =>
            memo(() => {
              const content = props.result?.content
              if (!content) return "…"
              return formatLines(justText(content), {
                limit: props.mode === "full" ? undefined : -PREVIEW_LINE_LIMIT,
                style: ctx.style.muted,
              }).join("\n")
            }),
          style: "muted",
          wrap: "word",
        })
      ),
      show({
        children: () => log({ content: violations, level: "error" }),
        when: violations,
      })
    )
  },
  showDescription: false,
}
