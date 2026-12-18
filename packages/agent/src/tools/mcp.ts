import type { ContentPart } from "@zaly/ai"
import type { McpManager } from "@zaly/ai/mcp"
import type { QuickJSHostFunction } from "@zaly/shared/quickjs"
import type { ToolPermissions } from "../permissions/types.ts"

import { AiError, defineTool, toErrorPart, Type } from "@zaly/ai"
import { inspectTool } from "@zaly/ai/mcp"
import { truncateAnsi } from "@zaly/shared/ansi"
import { bm25 } from "@zaly/shared/bm25"
import { estimatePart, truncateText } from "../context/tokens.ts"

export type McpSearchTool = ReturnType<typeof createMcpTools>[0]
export type McpInspectTool = ReturnType<typeof createMcpTools>[1]
export type McpRunTool = ReturnType<typeof createMcpTools>[2]

const MCP_OUTPUT_TOKENS = 16 * 1024
const MCP_CAPTURE_LIMIT = 4 * 1024 * 1024
// Parsing a large reply briefly holds both the serialized and parsed values in QuickJS.
const MCP_HEAP_LIMIT = 128 * 1024 * 1024

function limitOutput(
  parts: ContentPart[],
  captureTruncated: boolean,
  budget = MCP_OUTPUT_TOKENS
): ContentPart[] {
  const costs = parts.map((part) => estimatePart(part).tokens)
  if (!captureTruncated && costs.reduce((total, cost) => total + cost, 0) <= budget) return parts

  const marker = { text: "[Output truncated]", type: "text" } as const
  let remaining = budget - estimatePart(marker).tokens
  const output: ContentPart[] = []
  for (const [index, part] of parts.entries()) {
    if (remaining <= 0) break
    const cost = costs[index]
    if (cost <= remaining) {
      output.push(part)
      remaining -= cost
    } else if (part.type === "text") {
      output.push({ text: truncateText(part.text, remaining), type: "text" })
      break
    }
  }
  output.push(marker)
  return output
}

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

export function createMcpTools(mcp: McpManager) {
  const visibleTools = async (permissions?: ToolPermissions) => {
    await mcp.waitReady()
    const tools = mcp.tools()
    const visible = await permissions?.mcpVisible()
    return visible ? tools.filter(({ name }) => visible(name)) : tools
  }
  return [
    // oxlint-disable-next-line sort-keys
    defineTool({
      name: "mcp_search",
      desc: "Find enabled MCP tools by alias, server, or description. Omit query to browse. Use mcp_inspect for schemas.",
      params: () =>
        Type.Object({
          limit: Type.Optional(
            Type.Integer({
              description: "Defaults to 3 for search or 30 for browsing.",
              maximum: 30,
              minimum: 1,
            })
          ),
          offset: Type.Optional(
            Type.Integer({ default: 0, description: "Number of matches to skip.", minimum: 0 })
          ),
          query: Type.Optional(Type.String()),
        }),
      async call({ limit, offset = 0, query = "" }, ctx) {
        const enabled = await visibleTools(ctx.permissions)
        const catalog = enabled.map(({ client, def, name }) => {
          const info = client.sdk?.getServerVersion()
          return {
            description: def.description,
            name,
            original: def.name,
            server: info?.title ?? info?.name ?? client.id,
            serverId: client.id,
            title: def.title,
          }
        })
        const exact = query.trim().toLowerCase()
        const terms = tokenize(exact)
        let matches = catalog
        if (exact) {
          const names = bm25(
            catalog.map(({ name, original }) => [
              ...new Set([...tokenize(original), ...tokenize(name.split(".").slice(1).join("."))]),
            ])
          )(terms)
          const descriptions = bm25(
            catalog.map(({ description, title }) => tokenize(description ?? title ?? ""))
          )(terms)
          const servers = bm25(
            catalog.map(({ server, serverId }) => tokenize(`${server} ${serverId}`))
          )(terms)
          matches = catalog
            .map((tool, i) => ({
              exact:
                Number(tool.name.toLowerCase() === exact) * 2 ||
                Number(tool.original.toLowerCase() === exact),
              score: 3 * names[i]! + descriptions[i]! + 0.3 * servers[i]!,
              tool,
            }))
            .filter((hit) => hit.exact || hit.score > 0)
            .toSorted(
              (a, b) =>
                b.exact - a.exact || b.score - a.score || a.tool.name.localeCompare(b.tool.name)
            )
            .map(({ tool }) => tool)
        }
        const pageSize = limit ?? (exact ? 3 : 30)
        const lines: string[] = []
        for (const [m, { name, title, description }] of matches
          .slice(offset, offset + pageSize)
          .entries()) {
          const label = (
            exact && offset + m < 3 ? (description ?? title ?? "") : (title ?? description ?? "")
          ).replace(/\s+/g, " ")
          lines.push(`- \`${name}\`: ${truncateAnsi(label, 400)}`)
        }
        return lines.join("\n") || "No matching MCP tools found."
      },
    }),

    // oxlint-disable-next-line sort-keys
    defineTool({
      name: "mcp_inspect",
      desc: "Get input and output schemas for MCP tool aliases found with mcp_search.",
      params: () =>
        Type.Object({ tools: Type.Array(Type.String(), { maxItems: 30, minItems: 1 }) }),
      async call({ tools }, ctx) {
        const enabled = await visibleTools(ctx.permissions)
        const catalog = new Map(enabled.map((tool) => [tool.name, tool]))
        const ret = await Promise.all(
          tools.map(async (name) => {
            const tool = catalog.get(name)
            return tool
              ? await inspectTool(name, tool.def)
              : `/** Error:** ${name} is not an enabled MCP tool. */`
          })
        )
        return { content: ret.join(`\n${"─".repeat(8)}\n`) }
      },
    }),

    // oxlint-disable-next-line sort-keys
    defineTool({
      name: "mcp_run",
      desc: "Run JavaScript with enabled MCP tools from all configured servers. Call aliases from mcp_search directly, e.g. await server_name.tool_name(args). Read structured data as result. Only console.log output reaches the model.",
      params: () =>
        Type.Object({
          code: Type.String({
            description: "JavaScript body, with top-level await.",
            minLength: 1,
          }),
          description: Type.Optional(
            Type.String({
              description:
                "Short, human-readable description of what this command does. " +
                "Shown to the user in the TUI alongside the command. Keep it under " +
                "~10 words.",
            })
          ),
        }),
      async call({ code }, ctx) {
        const { permissions } = ctx
        if (!permissions)
          throw new AiError({
            code: "PERMISSION_DENIED",
            message: "No MCP permission policy is available",
          })
        const tools = await visibleTools(permissions)
        if (!tools.length)
          throw new AiError({
            code: "MCP_UNAVAILABLE",
            message: "No enabled MCP tools are available",
          })
        const { McpLogs } = await import("@zaly/ai/mcp")
        const logs = new McpLogs()
        const namespaces = new Map<string, Map<string, QuickJSHostFunction>>()
        for (const tool of tools) {
          const [server, method] = tool.name.split(".") as [string, string]
          let methods = namespaces.get(server)
          if (!methods) namespaces.set(server, (methods = new Map()))
          methods.set(method, async ([args, ...extra], signal) => {
            if (extra.length) throw new Error("MCP tools take one argument object")
            const callSignal = AbortSignal.any([signal, tool.client.signal])
            const result = await mcp.call(tool, args, {
              allow: async () => {
                await permissions.mcp(tool.name, callSignal)
                return true
              },
              check: async () => {
                const visible = await permissions.mcpVisible()
                if (!visible(tool.name))
                  throw new AiError({
                    code: "PERMISSION_DENIED",
                    message: `${tool.name}: denied by MCP tool policy`,
                  })
              },
              signal: callSignal,
            })
            return logs.bind(result)
          })
        }
        const globals = Object.fromEntries(
          [...namespaces].map(([server, methods]) => [server, Object.fromEntries(methods)])
        )
        const { QuickJSRunError, runQuickJS } = await import("@zaly/shared/quickjs")
        try {
          const output = await runQuickJS(code, {
            globals,
            memoryLimit: MCP_HEAP_LIMIT,
            outputLimit: MCP_CAPTURE_LIMIT,
            signal: ctx.signal,
            timeout: 600_000,
          })
          return limitOutput(logs.format(output), output.truncated)
        } catch (error) {
          if (!(error instanceof QuickJSRunError)) throw error
          const part = toErrorPart(error)
          const budget = MCP_OUTPUT_TOKENS - estimatePart(part).tokens
          const content = limitOutput(logs.format(error.partial), error.partial.truncated, budget)
          return { content, error: part }
        }
      },
    }),
  ] as const
}
