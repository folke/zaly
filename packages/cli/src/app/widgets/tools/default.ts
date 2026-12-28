import type { FileTool } from "@zaly/agent"
import type { Tool } from "@zaly/ai"
import type { ToolProps } from "@zaly/plugin"
import type { ShikiLanguage } from "@zaly/tui/shiki"
import type { WrapMode } from "@zaly/tui/text"
import type { LogState } from "@zaly/tui/widgets/log"
import type { ToolRenderer } from "./registry.ts"

import { stringifyContent } from "@zaly/ai"
import { formatSize, prettyPath } from "@zaly/shared"
import { memo } from "@zaly/tui"
import { formatLines } from "@zaly/tui/text"
import { box } from "@zaly/tui/widgets/box"
import { code } from "@zaly/tui/widgets/code"
import { log } from "@zaly/tui/widgets/log"
import { markdown } from "@zaly/tui/widgets/markdown"
import { fragment, show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { toolPreview } from "../params.ts"

const PREVIEW_LINE_LIMIT = 10

/// Show the pretty printed file path in the call preview.
export function fileCall(props: Readonly<ToolProps<FileTool>>, opts: { bytes?: boolean } = {}) {
  const path = memo(() => {
    const p = props.result?.meta?.path
    return { path: p ? prettyPath(p) : (props.params.path ?? "") }
  })
  const diff = memo(() => {
    const adds = props.result?.meta?.adds
    const dels = props.result?.meta?.dels
    return adds === undefined && dels === undefined ? undefined : { adds, dels }
  })

  return box(
    { flexDirection: "row", gap: 1 },
    toolPreview(props.name, path),
    show({
      children: () =>
        text(({ style: s }) => {
          const d = diff()
          const ret: string[] = []
          if (d?.adds) ret.push(s.success(`+${d.adds.toString()}`))
          if (d?.dels) ret.push(s.error(`-${d.dels.toString()}`))
          return ret.join(" ")
        }),
      when: diff,
    }),
    opts.bytes ? toolStreamingBytes(props) : undefined
  )
}

export function toolStreamingBytes(props: Readonly<ToolProps>) {
  const bytes = memo(
    () => `↓ ${formatSize(Buffer.byteLength(JSON.stringify(props.params), "utf8"))}`
  )
  return show({
    children: () => text(bytes, { flexShrink: 0, style: "quiet" }),
    when: memo(() => props.pending),
  })
}

export function genericRenderer<T extends Tool = Tool>(
  opts: {
    limit?: number
    lang?: ShikiLanguage
    wrap?: WrapMode
    header?: (view: ToolProps<T>) => LogState | undefined
    content?: (view: ToolProps<T>) => string
  } = {}
) {
  return {
    call: (props: ToolProps<T>) =>
      toolPreview(
        props.name,
        memo(() => props.params)
      ),
    result: (props: ToolProps<T>) => {
      const limit = memo(() =>
        props.mode === "full" ? undefined : (opts.limit ?? PREVIEW_LINE_LIMIT)
      )
      const wrap = opts.wrap ?? "word"

      const header = memo(() => opts.header?.(props))

      const lang = memo<ShikiLanguage | undefined>(() => {
        if (opts.lang) return opts.lang
        if (opts.content) return
        if (props.result?.result) return "json"
      })

      const content = memo(() => {
        const r = props.result
        if (r === undefined) return ""
        let ret = opts.content?.(props)
        ret ??= r.result ? JSON.stringify(r.result, undefined, 2) : undefined
        ret ??= stringifyContent(r.content, { markdown: opts.lang === "markdown" })
        return ret
      })

      return fragment(
        show({ children: () => log(header()!), when: header }),
        box(
          { flexDirection: "column", padding: [0, 1], style: "code", width: "fit" },
          show(
            { guard: content },
            {
              children: () =>
                show({
                  children: () => markdown(content, { cwd: props.cwd, limit, wrap }),
                  fallback: () =>
                    code({
                      code: content,
                      lang,
                      limit,
                      more: (_more, msg) => `${msg} lines`,
                      numbered: false,
                      style: false,
                      wrap,
                    }),
                  when: memo(() => lang() === "markdown"),
                }),
              fallback: () =>
                text({
                  content: memo(() =>
                    formatLines(content(), {
                      limit: limit(),
                    }).join("\n")
                  ),
                  dim: true,
                }),
              when: lang,
            }
          )
        )
      )
    },
  } as const satisfies ToolRenderer<T>
}

/** Generic fallback renderer — dim text preview of the result content,
 *  truncated to 500 chars. Used for any tool that doesn't have a
 *  specialised renderer registered. Mirrors the behaviour the inline
 *  result preview had before tool-renderer dispatch. */
export const defaultRenderer = genericRenderer()
