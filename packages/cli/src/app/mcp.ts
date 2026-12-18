import type { McpManager, McpServerConfig } from "@zaly/ai/mcp"
import type { App } from "./app.ts"

import { fitAnsi, stringWidth } from "@zaly/shared/ansi"
import { cleanText } from "@zaly/shared/text"
import { isDeepStrictEqual } from "node:util"
import { mcpCatalog } from "../core/mcp.ts"

const toolHints = [
  ["readOnlyHint", "Read-only"],
  ["destructiveHint", "Destructive"],
  ["idempotentHint", "Idempotent"],
  ["openWorldHint", "Open world"],
] as const

type ToolState = {
  annotations?: ReturnType<Client["tools"]>[number]["def"]["annotations"]
  before: boolean
  enabled: boolean
  desc?: string
}

type ServerState = {
  config: McpServerConfig
  enabled: boolean
  toolsEnabled: boolean
  tools?: Map<string, ToolState>
}

type Item = {
  text: string
  signIn?: boolean
  desc?: string
  children?: Item[]
  enabled?: boolean
  mixed?: boolean
  group?: boolean
}

function patchServer(state: ServerState): Pick<McpServerConfig, "enabled" | "tools"> {
  const patch: Pick<McpServerConfig, "enabled" | "tools"> = {}
  const { config, enabled, tools, toolsEnabled } = state
  if (enabled !== (config.enabled ?? true)) patch.enabled = enabled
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

type Definition = ReturnType<typeof mcpCatalog>["definitions"][number]
type Client = Awaited<ReturnType<McpManager["client"]>>

async function pickServer(app: App, manager: McpManager, definitions: Definition[]) {
  await app.withLoading(() => manager.waitReady())
  const clients = manager.clients()
  const byId = new Map(clients.map((client) => [client.id, client]))
  return app.pick({
    items: definitions.map((definition) => {
      const { config, id, overriddenBy } = definition
      const client = overriddenBy === undefined ? byId.get(id) : undefined
      return {
        canSignIn: client?.canSignIn ?? false,
        definition,
        desc: config.description && cleanText(config.description),
        enabled: overriddenBy === undefined ? (config.enabled ?? true) : undefined,
        status: client?.status,
        text: cleanText(id),
      }
    }),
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
      const { source, overriddenBy, scope } = item.definition
      const name = style.optionName(item.text.padEnd(27))
      const origin = style.muted(cleanText(source ?? scope).padEnd(24))
      if (overriddenBy !== undefined)
        return `    ${name} ${origin} ${style.warn(`⚠ Overridden by ${cleanText(overriddenBy)}`)}`
      return `${name} ${origin} ${label} ${style.muted(item.desc ?? "")}`
    },
    title: "MCP Servers",
  })
}

function toolItems(tools: Map<string, ToolState>): Item[] {
  const states = [...tools.values()]
  const groups = toolHints.flatMap(([hint, label]): Item[] => {
    const matches = states.filter((tool) => tool.annotations?.[hint] === true)
    if (!matches.length) return []
    return [
      {
        get enabled() {
          return matches.every((tool) => tool.enabled)
        },
        set enabled(value) {
          for (const tool of matches) tool.enabled = value
        },
        group: true,
        get mixed() {
          return !this.enabled && matches.some((tool) => tool.enabled)
        },
        text: label,
      },
    ]
  })
  return [
    ...groups,
    ...[...tools].map(([name, tool]) => ({
      desc: tool.desc && cleanText(tool.desc),
      get enabled() {
        return tool.enabled
      },
      set enabled(value) {
        tool.enabled = value
      },
      text: cleanText(name),
    })),
  ]
}

function pickResources(app: App, id: string, state: ServerState, needsSignIn: boolean) {
  const items = state.tools && toolItems(state.tools)
  const server: Item = {
    children: [
      ...(needsSignIn ? [{ signIn: true, text: "Sign in…" }] : []),
      {
        children: items,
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

  const maxLabelWidth = Math.max(0, ...(items ?? []).map(({ text }) => stringWidth(text)))

  return app.pick<Item>({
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
    render: (item, ctx) => {
      const { style, width } = ctx
      let prefix = ""
      if (item.mixed) prefix = `${style.warn("[-]")} `
      else if (item.enabled === true) prefix = `${style.mdListChecked("[x]")} `
      else if (item.enabled === false) prefix = `${style.mdListUnchecked("[ ]")} `
      const label = item.group ? style.accent(item.text) : style.optionName(item.text)
      const desc = item.desc ? `  ${style.optionDesc(item.desc)}` : ""
      return fitAnsi(`${prefix}${fitAnsi(label, maxLabelWidth)}${desc}`, width)
    },
    root: true,
    title: "MCP Resources",
    tree: server,
    whichKey: true,
  })
}

type ServerSelection = NonNullable<Awaited<ReturnType<typeof pickServer>>>

function assertCurrent(app: App, { id, scope, source, config }: Definition) {
  const current = mcpCatalog(app.ctx).effective.get(id)
  if (
    !current ||
    current.scope !== scope ||
    current.source !== source ||
    !isDeepStrictEqual(current.config, config)
  )
    throw new Error("MCP settings changed; reopen /mcp.")
}

async function saveServer(app: App, definition: Definition, state: ServerState) {
  const patch = patchServer(state)
  if (!Object.keys(patch).length) return
  const { config, id, scope } = definition
  const fromPlugin = scope === "plugin"
  await app.config.update(
    (raw) => {
      assertCurrent(app, definition)
      const current = raw?.mcp && Object.hasOwn(raw.mcp, id) ? raw.mcp[id] : undefined
      if (fromPlugin ? current !== undefined : current === undefined)
        throw new Error("MCP settings changed; reopen /mcp.")
      return { ...raw, mcp: { ...raw?.mcp, [id]: { ...(current ?? config), ...patch } } }
    },
    fromPlugin ? "user" : scope
  )
}

async function editServer(app: App, manager: McpManager, selected: ServerSelection) {
  const { definition } = selected
  const { config, id } = definition
  assertCurrent(app, definition)
  const state: ServerState = {
    config,
    enabled: config.enabled ?? true,
    toolsEnabled: config.tools?.enabled ?? true,
  }
  const setTools = (client: Client) => {
    state.tools = new Map(
      client.tools().map(({ def, enabled }) => [
        def.name,
        {
          annotations: def.annotations,
          before: enabled,
          desc: def.title ?? def.description,
          enabled,
        },
      ])
    )
  }
  const canSignIn = async () => {
    const clients = manager.clients({ id })
    return clients.some((client) => client.canSignIn)
  }
  let needsSignIn =
    selected.canSignIn &&
    (selected.status === "sign-in-required" || selected.status === "credentials-rejected")
  if (!needsSignIn) {
    try {
      setTools(await app.withLoading(() => manager.client(id)))
    } catch (error) {
      needsSignIn = await canSignIn()
      if (!needsSignIn) notifyError(app, error, "MCP connection failed")
    }
  }

  /* oxlint-disable no-await-in-loop -- Signing in reopens the picker with the refreshed catalog. */
  while (!app.isExiting()) {
    assertCurrent(app, definition)
    const choice = await pickResources(app, id, state, needsSignIn)
    if (app.isExiting()) return
    if (!choice?.signIn || !needsSignIn) {
      await saveServer(app, definition, state)
      return
    }
    assertCurrent(app, definition)
    const { withOAuth } = await import("./oauth.ts")
    try {
      const client = await withOAuth(app, (callbacks) => manager.signIn(id, callbacks))
      if (client) {
        setTools(client)
        needsSignIn = false
      }
    } catch (error) {
      needsSignIn = await canSignIn()
      notifyError(app, error, "MCP sign-in failed")
    }
  }
  /* oxlint-enable no-await-in-loop */
}

function notifyError(app: App, error: unknown, fallback: string) {
  if (!app.isExiting())
    app.notify(error instanceof Error ? error.message : fallback, { level: "error" })
}

export async function pickMcp(app: App): Promise<void> {
  if (!app.ctx.$agent || app.isExiting()) return
  try {
    const { definitions } = mcpCatalog(app.ctx)
    if (!definitions.length) {
      app.notify("No MCP servers configured.")
      return
    }
    const manager = await app.ctx.mcp()
    const selected = await pickServer(app, manager, definitions)
    if (!selected || app.isExiting()) return
    const { id, overriddenBy } = selected.definition
    if (overriddenBy !== undefined) {
      app.notify(`MCP server ${cleanText(id)} is overridden by ${cleanText(overriddenBy)}.`, {
        level: "warn",
      })
      return
    }
    try {
      await editServer(app, manager, selected)
    } finally {
      await manager.load()
    }
  } catch (error) {
    notifyError(app, error, "MCP setup failed")
  }
}
