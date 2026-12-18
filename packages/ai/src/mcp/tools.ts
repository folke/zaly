import type { CallToolResult, JsonSchemaType } from "@modelcontextprotocol/client"
import type { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv"
import type { MaybePromise, Simplify } from "@zaly/shared"
import type { QuickJSHostLogBinding, QuickJSRunResult } from "@zaly/shared/quickjs"
import type { ContentPart, JsonValue } from "../types.ts"
import type { McpClient, McpToolDefinition } from "./client.ts"

import { isDeepStrictEqual } from "node:util"
import { AiError } from "../error.ts"

type Block = CallToolResult["content"][number]
type Resource = Simplify<Extract<Block, { type: "resource" }> & { server: string }>
type ResourceLink = Simplify<Extract<Block, { type: "resource_link" }> & { server: string }>
type AnyResource = Resource | ResourceLink
type Part = Extract<Block, { type: "image" | "audio" }> | AnyResource

export type McpResult<T = JsonValue> = {
  result?: T
  text?: string
  images?: Extract<Block, { type: "image" }>[]
  audio?: Extract<Block, { type: "audio" }>[]
  resources?: Resource[]
  links?: ResourceLink[]
}

export type McpTool = {
  name: string
  client: McpClient
  def: McpToolDefinition
  enabled: boolean
}

export type McpToolArgs = Record<string, unknown>

export type McpToolCall = {
  tool: McpTool
  args: McpToolArgs
}

export type McpToolContext = {
  signal?: AbortSignal
  transform?: (call: McpToolCall) => MaybePromise<McpToolArgs | undefined>
  allow?: (call: McpToolCall) => MaybePromise<boolean>
  check?: (call: McpToolCall) => MaybePromise
}

let validator: Promise<AjvJsonSchemaValidator> | undefined

async function validate(
  raw: unknown,
  schema: McpToolDefinition["inputSchema"]
): Promise<McpToolArgs> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("MCP tools take one argument object")
  validator ??= import("@modelcontextprotocol/client/validators/ajv").then(
    ({ AjvJsonSchemaValidator }) => new AjvJsonSchemaValidator()
  )
  const ajv = await validator
  const checked = ajv.getValidator<McpToolArgs>(schema as JsonSchemaType)(raw)
  if (!checked.valid) throw new Error(checked.errorMessage)
  return checked.data
}

export async function callMcpTool(
  tool: McpTool,
  raw: unknown,
  ctx: McpToolContext,
  { ready, enabled }: { ready: () => Promise<void>; enabled: () => boolean }
): Promise<McpResult> {
  const { client, def: definition, name } = tool
  const available = () => {
    if (!client.sdk || !enabled() || !client.tools({ enabled: true }).includes(tool)) {
      throw new AiError({ code: "MCP_UNAVAILABLE", message: `${name} is no longer active` })
    }
    return client.sdk
  }
  await ready()
  available()
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, client.signal]) : client.signal
  signal.throwIfAborted()
  let args: McpToolArgs = {}
  try {
    args = await validate(raw, definition.inputSchema)
    if (ctx.transform) {
      args = (await ctx.transform({ args, tool })) ?? args
      args = await validate(args, definition.inputSchema)
    }
  } catch (error) {
    throw new AiError({ cause: error, code: "INVALID_INPUT", message: String(error) })
  }
  await ready()
  available()
  signal.throwIfAborted()
  const allow = await ctx.allow?.({ args, tool })
  if (allow === false)
    throw new AiError({ code: "PERMISSION_DENIED", message: `MCP call ${name} was not approved` })
  await ready()
  if (ctx.check) await ctx.check({ args, tool })
  const sdk = available()
  signal.throwIfAborted()
  const result = await sdk
    .callTool({ arguments: args, name: definition.name }, { signal, timeout: 60_000 })
    .catch((error: unknown) => {
      throw new AiError({
        cause: error,
        code: "MCP_REQUEST_FAILED",
        message: `MCP call ${name} failed or was cancelled`,
      })
    })
  if (result.isError) {
    const message = result.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
    throw new AiError({ code: "MCP_TOOL_ERROR", message: message || `${name} returned an error` })
  }
  return normalizeMcpResult(client.id, result)
}

function isJsonCopy(text: string, value: unknown): boolean {
  try {
    return isDeepStrictEqual(JSON.parse(text), value)
  } catch {
    return false
  }
}

export function normalizeMcpResult(server: string, response: CallToolResult): McpResult {
  const result = response.structuredContent as JsonValue | undefined
  const ret: McpResult = { result }
  const text: string[] = []
  for (const part of response.content) {
    if (part.type === "text") {
      if (result !== undefined && isJsonCopy(part.text, result)) continue
      text.push(part.text)
    } else if (part.type === "image") {
      ;(ret.images ??= []).push(part)
    } else if (part.type === "audio") {
      ;(ret.audio ??= []).push(part)
    } else if (part.type === "resource_link") {
      ;(ret.links ??= []).push({ ...part, server })
    } else {
      ;(ret.resources ??= []).push({ ...part, server })
      continue
    }
  }
  ret.text = text.length > 0 ? text.join("\n\n") : undefined
  return ret
}

function formatPart(part: Part): ContentPart {
  switch (part.type) {
    case "image": {
      const mime = part.mimeType
      if (mime === "image/png" || mime === "image/jpeg" || mime === "image/webp") {
        return { mime, source: { data: part.data, type: "base64" }, type: "image" }
      }
      break
    }
    case "audio": {
      const mime = part.mimeType
      if (mime === "audio/mpeg" || mime === "audio/wav") {
        return { mime, source: { data: part.data, type: "base64" }, type: "audio" }
      }
      break
    }
    case "resource_link": {
      return { text: `${part.name}: ${part.uri}`, type: "text" }
    }
    case "resource": {
      if ("text" in part.resource) return { text: part.resource.text, type: "text" }
      return { text: `[Embedded binary resource: ${part.resource.uri}]`, type: "text" }
    }
  }
  return { text: `[Unsupported MCP ${part.type}: ${part.mimeType}]`, type: "text" }
}

/** A per-run registry for host-produced log values. IDs never come from the guest. */
export class McpLogs {
  #parts = new Map<string, ContentPart[]>()
  #next = 0

  async bind(result: McpResult) {
    const { quickJSHostResult } = await import("@zaly/shared/quickjs")
    const references: QuickJSHostLogBinding[] = []
    const children: string[] = []
    const root: ContentPart[] = []
    if (result.result !== undefined)
      root.push({ format: "json", text: JSON.stringify(result.result), type: "text" })
    if (result.text !== undefined) root.push({ text: result.text, type: "text" })
    const ref = (path: (string | number)[], id: string) => references.push({ path, ref: { id } })
    for (const key of ["images", "audio", "resources", "links"] as const) {
      result[key]?.forEach((part, index) => {
        const id = String(++this.#next)
        this.#parts.set(id, [formatPart(part)])
        ref([key, index], id)
        children.push(id)
      })
    }
    const id = String(++this.#next)
    ref([], id)
    this.#parts.set(id, root)
    this.#groups.set(id, children)
    return quickJSHostResult(result as unknown as JsonValue, references)
  }

  #groups = new Map<string, string[]>()

  format(run: QuickJSRunResult): ContentPart[] {
    const output: ContentPart[] = []
    const emitted = new Set<string>()
    let textSize = 0
    let mediaSize = 0
    let truncated = run.truncated
    const push = (part: ContentPart) => {
      if (part.type === "text") {
        const remaining = 64 * 1024 - textSize
        if (remaining <= 0) {
          truncated = true
          return
        }
        textSize += part.text.length + 1
        if (part.text.length > remaining) {
          truncated = true
          part = { text: part.text.slice(0, remaining), type: "text" }
        }
      } else if (
        (part.type === "image" || part.type === "audio") &&
        part.source.type === "base64"
      ) {
        mediaSize += part.source.data.length
        if (mediaSize > 4 * 1024 * 1024) {
          truncated = true
          return
        }
      }
      output.push(part)
    }
    const emit = (id: string) => {
      if (emitted.has(id)) return
      emitted.add(id)
      for (const part of this.#parts.get(id) ?? []) push(part)
    }
    for (const item of run.output) {
      if (typeof item === "string") push({ text: item, type: "text" })
      else {
        emit(item.id)
        for (const id of this.#groups.get(item.id) ?? []) emit(id)
      }
    }
    if (truncated) output.push({ text: "[Output truncated]", type: "text" })
    return output
  }
}
