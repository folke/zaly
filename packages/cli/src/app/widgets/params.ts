import type { Tool } from "@zaly/ai"
import type { Reactive } from "@zaly/tui"
import type { InspectOpts } from "@zaly/tui/style"

import { safeParseToolParams } from "@zaly/ai"
import { truncateAnsi } from "@zaly/shared/ansi"
import { unwrap } from "@zaly/tui"
import { inspect } from "@zaly/tui/style"
import { text } from "@zaly/tui/widgets/text"

const COMMON_PARAMS = ["path", "command", "url", "pattern", "glob", "query"]

/** Render a tool call preview: `toolName(param)` */
export function toolPreview(tool: string, params: Reactive<string | Record<string, unknown>> = "") {
  return text((ctx) => {
    const { style, width } = ctx
    const p = toolParams(unwrap(params), {
      style: ctx.style,
      width: Math.min(80, width - tool.length - 2),
    })
    const name = style.primary.bold(tool)
    return p === "" ? name : `${name}(${p})`
  })
}

/** Convert tool params to a string for preview:
 * - If `params` is a string, try to parse it as JSON first.
 * - If `params` is an object, extract the first common param if available.
 * - Otherwise, inspect the value with optional quoting and truncation.
 */
export function toolParams(
  params: unknown = "",
  opts: InspectOpts & { quote?: boolean; width?: number } = {}
) {
  if (params === "") return ""
  // Try to parse params as JSON if it's a string
  if (typeof params === "string")
    params = safeParseToolParams<Tool<Record<string, unknown>>>(params) ?? params

  let value = params

  // Check if params is an object and extract the first common param if available
  if (typeof params === "object" && params !== null && !Array.isArray(params)) {
    const rec = params as Record<string, unknown>
    const key = COMMON_PARAMS.find((k) => rec[k] !== undefined)
    value = key ? rec[key] : params
  }

  let ret = ""
  if (typeof value === "string" && opts.quote === false) ret = value
  else if (isEmptyObject(value)) ret = ""
  else ret = inspect(value, { indent: 0, ...opts })

  return opts.width ? truncateAnsi(ret, opts.width) : ret
}

function isEmptyObject(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => v === undefined || v === null)
  )
}
