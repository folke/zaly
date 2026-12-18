import type { createMcpTools } from "@zaly/agent/mcp"
import type { McpManager, McpRegistration } from "@zaly/ai/mcp"
import type { CliContext } from "./ctx.ts"

import { zalyPaths } from "@zaly/shared/paths"
import { join } from "pathe"

export function mcpCatalog(ctx: CliContext) {
  type Definition = McpRegistration & { overriddenBy?: string }
  const definitions: Definition[] = []
  const effective = new Map<string, Definition>()
  const add = (def: Definition) => {
    effective.set(def.id, def)
    definitions.push(def)
  }
  for (const reg of ctx.plugins.mcpServers) add({ ...reg })
  for (const scope of ["user", "project"] as const) {
    for (const [id, config] of Object.entries(ctx.config[scope].$.mcp ?? {})) {
      add({ config, id, scope, source: `${scope === "user" ? "User" : "Project"} config` })
    }
  }
  for (const def of definitions) {
    const winner = effective.get(def.id)
    if (winner && winner !== def) def.overriddenBy = winner.source ?? winner.scope
  }
  return {
    definitions,
    effective,
    servers: Object.fromEntries([...effective.values()].map(({ id, config }) => [id, config])),
  }
}

export async function loadMcp(ctx: CliContext): Promise<McpManager> {
  const { McpManager } = await import("@zaly/ai/mcp")
  if (ctx.exiting) throw new Error("CLI is exiting")
  const manager = new McpManager({
    authPath: join(zalyPaths.env.state, "mcp-auth.json"),
    cwd: ctx.agent.ctx.cwd,
    logger: ctx.logger.child("mcp"),
    servers: mcpCatalog(ctx).servers,
  })
  const load = () => manager.load({ cwd: ctx.agent.ctx.cwd, servers: mcpCatalog(ctx).servers })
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
  let tools: ReturnType<typeof createMcpTools> | undefined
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

      // Inject MCP tools
      if (!tools) {
        const { createMcpTools } = await import("@zaly/agent/mcp")
        tools = createMcpTools(mcp)
      }
      const names = new Set(context.tools.map((t) => t.name))
      context.tools.push(...tools.filter((t) => !names.has(t.name)))
    },
    { signal }
  )
  ctx.agent.ctx.on("session", () => (prompt = undefined), { signal })
}

export function hasMcpServers(ctx: CliContext) {
  return mcpCatalog(ctx)
    .effective.values()
    .some(({ config }) => config.enabled !== false)
}
