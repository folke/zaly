import type { Tool } from "@zaly/ai"
import type { McpManager } from "@zaly/ai/mcp"
import type { QuickJSHostFunction } from "@zaly/shared/quickjs"
import type { ToolPermissions } from "../permissions/types.ts"

import { AiError, defineTool, Type } from "@zaly/ai"
import { inspectTool } from "@zaly/ai/mcp"
import { bm25 } from "@zaly/shared/bm25"
import { truncate } from "../utils/truncate.ts"

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

export function createMcpTools(mcp: McpManager): Tool[] {
  const visibleTools = async (permissions?: ToolPermissions) => {
    const tools = await mcp.tools()
    const visible = await permissions?.mcpVisible()
    return visible ? tools.filter(({ name }) => visible(name)) : tools
  }
  return [
    defineTool({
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
        const tools = Object.fromEntries(
          matches.slice(offset, offset + pageSize).map(({ name, title, description }, index) => {
            const label =
              exact && offset + index < 3 ? (description ?? title) : (title ?? description)
            return [
              name,
              truncate(label ?? "", {
                maxChars: 400,
                maxLineChars: 300,
                maxLines: 1,
                strategy: "head",
              }).text,
            ]
          })
        )
        return { result: { tools, total: matches.length } }
      },
      desc: "Find enabled MCP tools by alias, server, or description. Omit query to browse. Use mcp_inspect for schemas.",
      name: "mcp_search",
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
    }),
    defineTool({
      async call({ tools }, ctx) {
        const enabled = await visibleTools(ctx.permissions)
        const catalog = new Map(enabled.map((tool) => [tool.name, tool]))
        return {
          result: await Promise.all(
            tools.map(async (name) => {
              const tool = catalog.get(name)
              if (!tool) return { error: "Unknown MCP tool", name }
              const types = await inspectTool(name, tool.def)
              const info = tool.client.sdk?.getServerVersion()
              return {
                server: info?.title ?? info?.name ?? tool.client.id,
                serverId: tool.client.id,
                types,
              }
            })
          ),
        }
      },
      desc: "Get input and output schemas for MCP tool aliases found with mcp_search.",
      name: "mcp_inspect",
      params: () =>
        Type.Object({ tools: Type.Array(Type.String(), { maxItems: 30, minItems: 1 }) }),
    }),
    defineTool({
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
        const { runQuickJS } = await import("@zaly/shared/quickjs")
        const output = await runQuickJS(code, {
          globals,
          signal: ctx.signal,
          timeout: 120_000,
        })
        return logs.format(output)
      },
      desc: "Run JavaScript with enabled MCP tools from all configured servers. Call aliases from mcp_search directly, e.g. await server_name.tool_name(args). Read structured data as result. Only console.log output reaches the model.",
      name: "mcp_run",
      params: () =>
        Type.Object({
          code: Type.String({
            description: "JavaScript body, with top-level await.",
            minLength: 1,
          }),
        }),
    }),
  ]
}
