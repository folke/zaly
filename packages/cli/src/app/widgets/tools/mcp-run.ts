import type { McpRunTool } from "@zaly/agent"
import type { ToolRenderer } from "./registry.ts"

import { stringifyContent, toParts } from "@zaly/ai"
import { memo } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { code } from "@zaly/tui/widgets/code"
import { markdown } from "@zaly/tui/widgets/markdown"
import { fragment, show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { attachments } from "../attachments.ts"
import { toolPreview } from "../params.ts"

const PREVIEW_LINE_LIMIT = 15

export const mcpRunRenderer: ToolRenderer<McpRunTool> = {
  call(props) {
    const cmd = memo(() => props.params.code ?? "")
    return show(
      {
        children: () =>
          box(
            { flexDirection: "row" },
            text(({ style }) => `${style.primary.bold(props.name)}(`),
            code({
              code: memo(() => cmd().replaceAll(/\s+/g, " ").trim()),
              lang: "javascript",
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
            code({ code: cmd, lang: "javascript", style: false, wrap: "word" })
          ),
        when: memo(() => props.mode !== "compact" && !props.result && !!cmd()),
      }
    )
  },
  result(props) {
    const command = memo(() => props.params.code ?? "")

    const content = memo(() => {
      const parts = toParts(props.result?.content ?? []).filter((p) => p.type !== "image")
      return stringifyContent(parts, { markdown: true })
    })

    return fragment(
      box(
        { flexDirection: "column", padding: [0, 1], style: "code", width: "fit" },
        box(
          { flexDirection: "row", width: "fit" },
          text("❯ ", { style: "primary", width: 2 }),
          code({ code: command, lang: "javascript", style: false, wrap: "word" })
        ),
        markdown({
          content,
          limit: memo(() => (props.mode === "full" ? undefined : PREVIEW_LINE_LIMIT)),
          style: "muted",
          wrap: "word",
        }),
        attachments({ content: () => props.result?.content, cwd: props.cwd })
      )
    )
  },
  showDescription: false,
}
