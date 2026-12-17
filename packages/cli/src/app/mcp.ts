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
  signIn?: boolean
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
    const byId = new Map(clients.map((client) => [client.id, client]))
    const selected = await app.pick({
      items: Object.entries(servers).map(([id, config]) => ({
        canSignIn: byId.get(id)?.canSignIn ?? false,
        config,
        desc: config.description && cleanText(config.description),
        enabled: config.enabled ?? false,
        id,
        status: byId.get(id)?.status,
        text: cleanText(id),
      })),
      multi: { action: false, render: true },
      render: (item, { style }) => {
        const status = item.status
        const labels = {
          connected: "✓ Connected",
          connecting: "  Connecting",
          "credentials-rejected": "× Credentials rejected",
          disconnected: "  Not connected",
          failed: "× Connection failed",
          "sign-in-required": "× Sign-in required",
        }
        const value = labels[status ?? "disconnected"].padEnd(24)
        let label = style.muted(value)
        if (value.startsWith("✓")) label = style.success(value)
        else if (value.startsWith("×")) label = style.error(value)
        return `${style.optionName(item.text.padEnd(27))} ${label} ${style.muted(item.desc ?? "")}`
      },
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
      const setTools = (client: Awaited<ReturnType<typeof manager.client>>) => {
        state.tools = new Map(
          client
            .tools()
            .map(({ def, enabled }) => [
              def.name,
              { before: enabled, desc: def.description, enabled },
            ])
        )
      }
      let needsSignIn =
        selected.canSignIn &&
        (selected.status === "sign-in-required" || selected.status === "credentials-rejected")
      if (!needsSignIn) {
        try {
          setTools(await app.withLoading(() => manager.client(id)))
        } catch (error) {
          const matches = await manager.clients({ id })
          needsSignIn = matches.at(0)?.canSignIn ?? false
          if (!needsSignIn && !app.isExiting())
            app.notify(error instanceof Error ? error.message : "MCP connection failed", {
              level: "error",
            })
        }
      }
      if (app.isExiting()) return
      checkConfig()

      // A sign-in action closes this picker, then reopens it with the refreshed catalog.
      /* oxlint-disable no-await-in-loop */
      for (;;) {
        const server: Item = {
          children: [
            ...(needsSignIn ? [{ signIn: true, text: "Sign in…" }] : []),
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
        const choice = await app.pick<Item>({
          actions: {
            "mcp.select": {
              desc: "Toggle selection or sign in",
              fn: ({ node }) => {
                const item = node.item
                if (!item) return
                if (item.signIn) node.action("select.accept")
                else if (item.enabled !== undefined) {
                  item.enabled = !item.enabled
                  node.invalidate()
                }
              },
              keys: ["enter", "tab"],
              priority: 10,
            },
          },
          active: needsSignIn ? (item) => item.signIn === true : undefined,
          maxHeight: app.$.ui.treeHeight,
          multi: { action: false, render: true },
          root: true,
          title: "MCP Resources",
          tree: server,
          whichKey: true,
        })
        if (!choice?.signIn || !needsSignIn || app.isExiting()) break
        checkConfig()
        const { withOAuth } = await import("./oauth.ts")
        try {
          const client = await withOAuth(app, (callbacks) => manager.signIn(id, callbacks))
          if (client) {
            setTools(client)
            needsSignIn = false
          }
        } catch (error) {
          const matches = await manager.clients({ id })
          needsSignIn = matches.at(0)?.canSignIn ?? false
          if (!app.isExiting())
            app.notify(error instanceof Error ? error.message : "MCP sign-in failed", {
              level: "error",
            })
        }
        if (app.isExiting()) return
        checkConfig()
      }
      /* oxlint-enable no-await-in-loop */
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
