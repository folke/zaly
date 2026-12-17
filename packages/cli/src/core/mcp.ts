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
  return manager
}

export function hasMcpServers(ctx: CliContext) {
  return mcpCatalog(ctx)
    .effective.values()
    .some(({ config }) => config.enabled !== false)
}
