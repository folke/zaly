import type { McpServerConfig } from "@zaly/ai/mcp"
import type { App } from "./app.ts"

import { cleanText } from "@zaly/shared/text"
import { isDeepStrictEqual } from "node:util"

type ServerState = {
  config: McpServerConfig
  enabled: boolean
  toolsEnabled: boolean
  tools?: Map<string, { before: boolean; enabled: boolean; desc?: string }>
}

type Item = {
  text: string
  desc?: string
  children?: Item[]
  enabled?: boolean
}

function patchServer(state: ServerState): Pick<McpServerConfig, "enabled" | "tools"> {
  const patch: Pick<McpServerConfig, "enabled" | "tools"> = {}
  const { config, enabled, tools, toolsEnabled } = state
  if (enabled !== (config.enabled ?? false)) patch.enabled = enabled
  if (tools && [...tools.values()].some((tool) => tool.before !== tool.enabled)) {
    patch.tools = {
      ...(toolsEnabled ? {} : { enabled: false }),
      include: [...tools]
        .filter(([, tool]) => tool.enabled)
        .map(([name]) => name.replaceAll(/[\\*?[\]{},!+@()|]/g, String.raw`\$&`))
        .toSorted(),
    }
  } else if (toolsEnabled !== (config.tools?.enabled ?? true)) {
    patch.tools = { ...config.tools, enabled: toolsEnabled }
  }
  return patch
}

export async function pickMcp(app: App): Promise<void> {
  const agent = app.ctx.$agent
  if (!agent || app.isExiting()) return
  try {
    const servers = app.config.$.mcp ?? {}
    if (!Object.keys(servers).length) {
      app.notify("No MCP servers configured.")
      return
    }
    const manager = await app.ctx.mcp()
    const clients = await app.withLoading(() => manager.clients())
    const statuses = new Map(clients.map(({ id, status }) => [id, status]))
    const selected = await app.pick({
      items: Object.entries(servers).map(([id, config]) => ({
        config,
        desc: config.description && cleanText(config.description),
        id,
        text: `${cleanText(id)} (${config.enabled ? (statuses.get(id) ?? "disconnected") : "disabled"})`,
      })),
      title: "MCP Servers",
    })
    if (!selected || app.isExiting()) return

    try {
      const { config, id } = selected
      const scope = Object.hasOwn(app.config.project.$.mcp ?? {}, id) ? "project" : "user"
      const checkConfig = () => {
        if (!isDeepStrictEqual(app.config.$.mcp?.[id], config))
          throw new Error("MCP settings changed; reopen /mcp.")
      }
      checkConfig()
      const state: ServerState = {
        config,
        enabled: config.enabled ?? false,
        toolsEnabled: config.tools?.enabled ?? true,
      }
      try {
        const client = await app.withLoading(() => manager.client(id))
        state.tools = new Map(
          client
            .tools()
            .map(({ def, enabled }) => [
              def.name,
              { before: enabled, desc: def.description, enabled },
            ])
        )
      } catch (error) {
        if (!app.isExiting())
          app.notify(error instanceof Error ? error.message : "MCP connection failed", {
            level: "error",
          })
      }
      if (app.isExiting()) return
      checkConfig()

      const server: Item = {
        children: [
          {
            children:
              state.tools &&
              [...state.tools].map(([name, tool]) => ({
                desc: tool.desc && cleanText(tool.desc),
                get enabled() {
                  return tool.enabled
                },
                set enabled(value) {
                  tool.enabled = value
                },
                text: cleanText(name),
              })),
            get enabled() {
              return state.toolsEnabled
            },
            set enabled(value) {
              state.toolsEnabled = value
            },
            text: "Tools",
          },
        ],
        get enabled() {
          return state.enabled
        },
        set enabled(value) {
          state.enabled = value
        },
        text: cleanText(id),
      }
      await app.pick<Item>({
        maxHeight: app.$.ui.treeHeight,
        multi: true,
        root: true,
        title: "MCP Resources",
        tree: server,
        whichKey: true,
      })
      if (app.isExiting()) return

      const patch = patchServer(state)
      if (!Object.keys(patch).length) return
      checkConfig()
      await app.config.update((raw) => {
        const current = raw?.mcp?.[id]
        if (!current) throw new Error("MCP settings changed; reopen /mcp.")
        return { ...raw, mcp: { ...raw.mcp, [id]: { ...current, ...patch } } }
      }, scope)
    } finally {
      await manager.load()
    }
  } catch (error) {
    if (!app.isExiting())
      app.notify(error instanceof Error ? error.message : "MCP setup failed", { level: "error" })
  }
}
