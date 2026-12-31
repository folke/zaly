import type { FetchTool } from "@zaly/agent"
import type { ToolRenderer } from "./registry.ts"

import { justText } from "@zaly/ai"
import { prettyPath } from "@zaly/shared"
import { cleanText } from "@zaly/shared/text"
import { memo } from "@zaly/tui"
import { code } from "@zaly/tui/widgets/code"
import { log } from "@zaly/tui/widgets/log"
import { markdown } from "@zaly/tui/widgets/markdown"
import { fragment, show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { extname } from "pathe"
import { attachments } from "../attachments.ts"

const PREVIEW_LINE_LIMIT = 10

export const fetchRenderer: ToolRenderer<FetchTool> = {
  result(props) {
    const result = memo(() => props.result)
    const meta = memo(() => result()?.meta)
    const content = memo(() => cleanText(justText(result()?.content ?? "")))

    const link = memo(() => {
      const m = meta()
      const url = m?.url ?? props.params.url ?? ""
      if (!url) return ""
      const title = m?.title ? cleanText(m.title) : url
      return `[${title}](${url})`
    })

    const warning = memo(() => meta()?.warning)

    const error = memo(() => {
      const m = meta()
      if (m?.ok !== false) return
      const status = `${m.status} ${m.statusText}`.trim()
      const type = m.type === "text" ? (m.format ?? m.contentType) : m.type.toUpperCase()
      return cleanText([status, type].filter(Boolean).join(" · "))
    })

    const saved = memo(() => {
      const truncated = meta()?.truncated
      return truncated
        ? `Full output: ${prettyPath(truncated.fullOutputPath)} (${truncated.totalLines} lines)`
        : ""
    })

    return fragment(
      show(
        { guard: result },
        { children: () => markdown(link, { cwd: props.cwd }), when: link },
        {
          children: () => log({ content: () => error() ?? "", cwd: props.cwd, level: "error" }),
          when: error,
        },
        {
          children: () => log({ content: () => warning() ?? "", cwd: props.cwd, level: "warn" }),
          when: warning,
        },
        {
          children: () =>
            code({
              code: content,
              lang: memo(() => {
                let format = meta()?.format
                // If the format is "plain" and the URL is from raw.githubusercontent.com, try to infer the format from the file extension
                if (format === "plain" && props.params.url?.includes("raw.githubusercontent.com"))
                  format = extname(props.params.url).slice(1) || undefined
                return format === "plain" ? undefined : format
              }),
              limit: memo(() => (props.mode === "full" ? undefined : PREVIEW_LINE_LIMIT)),
              more: (_more, msg) => `${msg} fetched`,
              wrap: "word",
            }),
          when: content,
        },
        {
          children: () => text(saved, { style: "quiet", wrap: "char" }),
          when: saved,
        }
      ),
      attachments({ content: () => result()?.content, cwd: props.cwd })
    )
  },
}
