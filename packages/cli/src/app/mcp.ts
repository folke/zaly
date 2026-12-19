import type { McpManager, McpStatus } from "@zaly/ai/mcp"
import type { ConfigScope } from "@zaly/config"
import type { RenderCtx } from "@zaly/tui"
import type { McpDefinition } from "../core/mcp.ts"
import type { App } from "./app.ts"

import { RESOURCE_TYPES } from "@zaly/config"
import { fitAnsi } from "@zaly/shared/ansi"
import { cleanText } from "@zaly/shared/text"
import { isDeepStrictEqual } from "node:util"
import { mcpCatalog, mcpResourceKey, mcpResourcePath } from "../core/mcp.ts"
import { mcpSelectionFilter } from "./resources/selection.ts"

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

type Client = Awaited<ReturnType<McpManager["client"]>>
type Item = {
  text: string
  action?: "sign-in" | "reconnect"
  desc?: string
  enabled?: boolean
  mixed?: boolean
  group?: boolean
  children?: Item[]
}

const labels: Record<McpStatus, string> = {
  connected: "Connected",
  connecting: "Connecting…",
  "credentials-rejected": "Credentials rejected",
  disconnected: "Not connected",
  failed: "Connection failed",
  "sign-in-required": "Sign-in required",
}

export function mcpStatus(ctx: RenderCtx, status: McpStatus) {
  const s = ctx.style
  if (status === "connected") return s.success(labels[status])
  if (status === "connecting" || status === "disconnected") return s.muted(labels[status])
  return s.warn(labels[status])
}

export async function saveMcpSelection(
  app: App,
  changes: ReadonlyMap<ConfigScope, ReadonlyMap<string, boolean>>
) {
  if (![...changes.values()].some((paths) => paths.size)) return
  const catalog = mcpCatalog(app.ctx)
  const manager = await app.ctx.mcp()
  const inventories = new Map<ConfigScope, Set<string>>()
  await Promise.all(
    [...changes.keys()].map(async (scope) => {
      const paths = new Set<string>()
      const packs = app.ctx.config.resources.list({ plugin: false, scope })
      for (const pack of packs) {
        if (pack.id !== mcpResourceKey(app.ctx, scope)) continue
        for (const type of RESOURCE_TYPES) {
          // oxlint-disable-next-line no-await-in-loop
          const all = await pack.all(type)
          for (const path of all.keys()) paths.add(path.slice(pack.dir.length + 1))
        }
      }
      for (const def of catalog.effective.values()) {
        if (def.scope !== scope) continue
        paths.add(mcpResourcePath(def.id))
        const client = manager.clients({ id: def.id }).find((entry) => entry.id === def.id)
        for (const tool of client?.tools() ?? []) paths.add(mcpResourcePath(def.id, tool.def.name))
      }
      for (const path of changes.get(scope)?.keys() ?? []) paths.add(path)
      inventories.set(scope, paths)
    })
  )
  await app.ctx.config.update((raw) => {
    const resources = { ...raw?.resources }
    for (const [scope, changesForScope] of changes) {
      const key = mcpResourceKey(app.ctx, scope)
      const filter = raw?.resources?.[key] ?? {}
      const servers = [...catalog.effective.values()]
        .filter((def) => def.scope === scope)
        .map((def) => mcpResourcePath(def.id))
      resources[key] = mcpSelectionFilter(filter, inventories.get(scope)!, changesForScope, {
        servers,
        user: scope === "user",
      })
    }
    return { ...raw, resources }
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

function pickDetails(
  app: App,
  def: McpDefinition,
  client?: Client,
  tools?: Map<string, ToolState>
) {
  const status = client?.status ?? "disconnected"
  const needsSignIn =
    client?.canSignIn && (status === "sign-in-required" || status === "credentials-rejected")
  const toggle = ({ node }: { node: { item?: Item; invalidate: () => void } }) => {
    const item = node.item
    if (item?.enabled === undefined) return
    item.enabled = !item.enabled
    node.invalidate()
  }
  const children: Item[] = []
  if (def.enabled) {
    children.push(
      needsSignIn
        ? { action: "sign-in", text: "Sign in…" }
        : { action: "reconnect", text: status === "connected" ? "Reconnect" : "Retry connection" }
    )
    if (tools?.size) {
      const states = [...tools.values()]
      children.push({
        children: toolItems(tools),
        get enabled() {
          return states.every((tool) => tool.enabled)
        },
        set enabled(value) {
          for (const tool of states) tool.enabled = value
        },
        group: true,
        get mixed() {
          return !this.enabled && states.some((tool) => tool.enabled)
        },
        text: "Tools",
      })
    }
  } else {
    children.push({ text: "Enable this server in the list first." })
  }
  const id = cleanText(def.id)
  const name = client?.serverName && cleanText(client.serverName)
  return app.pick<Item>({
    actions: {
      "mcp.open": {
        desc: "Open action or toggle tool",
        fn: (ctx) => {
          if (ctx.node.item?.action) ctx.node.action("select.accept")
          else toggle(ctx)
        },
        keys: ["enter"],
        priority: 10,
      },
      "mcp.toggle": { desc: "Toggle tool selection", fn: toggle, keys: ["tab"], priority: 10 },
    },
    maxHeight: app.$.ui.treeHeight,
    render: (item, { style, width }) => {
      let prefix = ""
      if (item.mixed) prefix = `${style.warn("[-]")} `
      else if (item.enabled === true) prefix = `${style.mdListChecked("[x]")} `
      else if (item.enabled === false) prefix = `${style.mdListUnchecked("[ ]")} `
      const label = item.group ? style.accent(item.text) : style.optionName(item.text)
      const desc = item.desc ? `  ${style.optionDesc(item.desc)}` : ""
      return fitAnsi(`${prefix}${label}${desc}`, width)
    },
    title: [id, name !== id && name, def.enabled ? labels[status] : "Disabled"]
      .filter(Boolean)
      .join(" · "),
    tree: { children, text: id },
    whichKey: true,
  })
}

export async function editMcpServer(app: App, definition: McpDefinition) {
  const { id, scope } = definition
  const current = () => {
    const def = mcpCatalog(app.ctx).effective.get(id)
    if (
      !def ||
      def.scope !== scope ||
      def.source !== definition.source ||
      !isDeepStrictEqual(def.config, definition.config)
    )
      throw new Error("MCP settings changed; reopen the server.")
    return def
  }
  const def = current()
  if (!def.enabled) {
    await pickDetails(app, def)
    return
  }
  const manager = await app.ctx.mcp()
  /* oxlint-disable no-await-in-loop -- Reopen details after an explicit connection action. */
  while (!app.isExiting()) {
    await app.withLoading(() => manager.waitReady())
    if (!current().enabled || app.isExiting()) return
    const client = manager.clients({ id }).at(0)
    const tools = new Map(
      client?.tools().map(({ def: tool, enabled }) => [
        tool.name,
        {
          annotations: tool.annotations,
          before: enabled,
          desc: tool.title ?? tool.description,
          enabled,
        },
      ])
    )
    const choice = await pickDetails(app, def, client, tools)
    if (app.isExiting() || !current().enabled) return
    const paths = new Map(
      [...tools.values()].some((tool) => tool.before !== tool.enabled)
        ? [...tools].map(([name, tool]) => [mcpResourcePath(id, name), tool.enabled])
        : []
    )
    await saveMcpSelection(app, new Map([[scope, paths]]))
    if (!choice?.action) return
    try {
      if (choice.action === "sign-in") {
        const { withOAuth } = await import("./oauth.ts")
        await withOAuth(app, (callbacks) => manager.signIn(id, callbacks))
      } else {
        await app.withLoading(() => manager.reconnect(id))
      }
    } catch (error) {
      if (!app.isExiting())
        app.notify(error instanceof Error ? error.message : "MCP connection failed", {
          level: "error",
        })
    }
  }
  /* oxlint-enable no-await-in-loop */
}

export async function pickMcp(app: App): Promise<void> {
  const { pickResources } = await import("./resources.ts")
  await pickResources(app, { type: "mcp" })
}
