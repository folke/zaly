import type { Tool } from "@zaly/ai"
import type { McpManager, McpOptions, McpRegistration } from "@zaly/ai/mcp"
import type { ConfigScope } from "@zaly/config"
import type { CliContext } from "./ctx.ts"

import { ResourceMatcher } from "@zaly/config"
import { homePath } from "@zaly/shared"
import { zalyPaths } from "@zaly/shared/paths"
import { join } from "pathe"

export type McpDefinition = McpRegistration & {
  scope: ConfigScope
  overriddenBy?: string
  enabled: boolean
}

export function mcpResourceKey(ctx: CliContext, scope: ConfigScope) {
  return scope === "user" ? "." : homePath(ctx.config.project.dir)
}

export function mcpCatalog(ctx: CliContext) {
  const definitions: McpDefinition[] = []
  const effective = new Map<string, McpDefinition>()
  const matchers = (scope: ConfigScope) => {
    const filter = ctx.config.user.$.resources?.[mcpResourceKey(ctx, scope)]?.mcp
    return {
      servers: new ResourceMatcher(filter?.servers, { default: scope === "user" }),
      tools: new ResourceMatcher(filter?.tools, { default: scope === "user" }),
    }
  }
  const matcher = { project: matchers("project"), user: matchers("user") }
  const add = (reg: McpRegistration) => {
    const scope = reg.scope ?? "user"
    if (scope === "project" && !ctx.config.trusted) return
    const def = { ...reg, enabled: matcher[scope].servers.match(reg.id), scope }
    effective.set(def.id, def)
    definitions.push(def)
  }
  for (const reg of ctx.plugins.mcpServers) add(reg)
  for (const scope of ["user", "project"] as const) {
    for (const [id, config] of Object.entries(ctx.config[scope].$.mcp ?? {})) {
      add({ config, id, scope, source: `${scope === "user" ? "User" : "Project"} config` })
    }
  }
  for (const def of definitions) {
    const winner = effective.get(def.id)
    if (winner && winner !== def) def.overriddenBy = winner.source ?? winner.scope
  }
  const toolEnabled: NonNullable<McpOptions["toolEnabled"]> = ({ client, name }) => {
    const server = effective.get(client.id)
    return !!server?.enabled && matcher[server.scope].tools.match(name)
  }
  return {
    definitions,
    effective,
    servers: Object.fromEntries(
      [...effective.values()].filter((def) => def.enabled).map(({ id, config }) => [id, config])
    ),
    toolEnabled,
  }
}

export async function loadMcp(ctx: CliContext): Promise<McpManager> {
  const { McpManager } = await import("@zaly/ai/mcp")
  if (ctx.exiting) throw new Error("CLI is exiting")
  const policy = () => {
    const { servers, toolEnabled } = mcpCatalog(ctx)
    return { cwd: ctx.agent.ctx.cwd, servers, toolEnabled }
  }
  const manager = new McpManager({
    authPath: join(zalyPaths.env.state, "mcp-auth.json"),
    ...policy(),
    logger: ctx.logger.child("mcp"),
  })
  const load = () => manager.load(policy())
  const signal = ctx.signal
  ctx.config.on("refresh", load, { signal })
  ctx.config.on("update", load, { signal })
  ctx.agent.ctx.on("cwd", load, { signal })
  ctx.events.on("mcp-change", load, { signal })
  void load().catch((error: unknown) => ctx.logger.error(error))
  await attachContext(ctx, manager)
  return manager
}

async function attachContext(ctx: CliContext, mcp: McpManager) {
  const signal = ctx.signal
  let prompt: string | undefined
  let actions = new Set<string>()

  // update available actions
  const updateActions = async () => {
    const permissions = await ctx.agent.ctx.permissions()
    actions = new Set(
      [...mcp.actions().keys()].filter(
        (action) => permissions.check({ action, kind: "mcp" }).verdict !== "deny"
      )
    )
  }

  ctx.agent.on(
    "step-start",
    async () => {
      if (!prompt) return
      const prev = actions
      await updateActions()
      const removed = [...prev.difference(actions)]
      const added = [...actions.difference(prev)]
      if (removed.length === 0 && added.length === 0) return
      const changes: { removed?: string[]; added?: string[] } = {}
      if (removed.length) changes.removed = removed
      if (added.length) changes.added = added
      ctx.agent.notify("mcp-functions", changes)
    },
    { signal }
  )

  ctx.agent.on(
    "context",
    async (context) => {
      if (!hasMcpServers(ctx)) return

      // Inject MCP prompt
      if (!prompt) {
        await updateActions()
        prompt = mcp.prompt({ filter: (tool) => actions.has(tool.name) })
      }
      context.prompt.push(prompt)
    },
    { signal }
  )
  ctx.agent.ctx.on("session", () => (prompt = undefined), { signal })
}

export function hasMcpServers(ctx: CliContext) {
  return mcpCatalog(ctx)
    .effective.values()
    .some(({ enabled }) => enabled)
}

export async function addMcpTools(ctx: CliContext, tools: Tool[]) {
  if (!hasMcpServers(ctx)) return tools
  const { createMcpTools } = await import("@zaly/agent/mcp")
  const mcp = await ctx.mcp()
  const mcpTools = createMcpTools(mcp)
  const names = new Set(tools.map((t) => t.name))
  tools.push(...mcpTools.filter((t) => !names.has(t.name)))
  return tools
}
