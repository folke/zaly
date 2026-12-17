import type { Agent, AgentOptions } from "@zaly/agent"
import type { AgentState } from "@zaly/plugin"
import type { CliContext } from "../core/ctx.ts"

/**
 * Build a fresh Agent from a resolved `Config` and a pre-loaded
 * session. Pre-loading the session lets the TUI paint replay history
 * before the agent's model + auth resolution finishes (Phase B). The
 * model id is resolved against the session here (not in `resolveConfig`)
 * because the session has to be loaded async first.
 */
export async function loadAgent(ctx: CliContext, opts?: AgentOptions): Promise<{ agent: Agent }> {
  const { createAgent, Skills } = await import("@zaly/agent")
  const session = await ctx.session(opts?.session)
  const settings = ctx.config.$
  const ss = session.settings
  const hasMcpServers = () => Object.values(ctx.$.mcp ?? {}).some((server) => server.enabled)

  const agent = await createAgent({
    auth: async () => ctx.auth(),
    bash: settings.system.bash,
    compaction: () => ctx.$.compaction,
    cwd: ctx.config.paths.cwd,
    env: () => ({
      ...ctx.systemEnv,
      ...ctx.$.bash.env,
      AGENT: "1",
      AI_AGENT: "zaly",
      ZALY: "1",
    }),
    heartbeatMs: 30_000,
    loadModel: async (id) => {
      const m = await ctx.loadModel(id, { notify: true })
      if (!m) throw new Error(`Failed to load model \`${id}\``)
      return m
    },
    logger: ctx.logger.child("agent"),
    mask: () => ctx.$.masking,
    permissions: () => ({
      ...ctx.$.permissions,
      preset: ctx.flags.permission ?? (ctx.flags.yolo ? "yolo" : ctx.$.permissions.preset),
      projectConfigDir: ctx.config.project.dir,
      root: ctx.config.paths.root,
    }),
    prompt: async () => {
      const prompts = await ctx.prompts()
      const model = agent.ctx.model
      if (!model) return []
      const rendered = await prompts.render({
        cwd: agent.ctx.cwd,
        model,
        session: agent.ctx.session,
      })
      const sections = rendered.map((p) => p.text)
      if (hasMcpServers()) {
        const mcp = await ctx.mcp()
        const permissions = await agent.ctx.permissions()
        const catalog = await mcp.prompt(
          (action) => permissions.check({ action, kind: "mcp" }).verdict !== "deny"
        )
        if (catalog) sections.push(catalog)
      }
      return sections
    },
    request: {
      reasoning: ctx.flags.reasoning ?? ss.reasoning ?? settings.reasoning,
    },
    search: () => ctx.$.search,
    tools: async () => {
      const tools = await ctx.tools()
      const base = await tools.load()
      if (!hasMcpServers()) return base
      const mcp = await ctx.mcp()
      const { createMcpTools } = await import("@zaly/agent/mcp")
      const names = new Set(base.map((tool) => tool.name))
      return [...base, ...createMcpTools(mcp).filter((tool) => !names.has(tool.name))]
    },
    ...opts,
    session,
  })

  ctx.agent = agent

  const tools = await ctx.tools()
  tools.active = ctx.config.$.tools

  const models = await ctx.models()
  models.on("active", ({ active }) => (agent.ctx.model = active))
  models.on("register", async ({ value: spec }) => {
    // Try to load the model if it wasn't already loaded, or
    // reload the model if its provider specs were updated (plugins)
    const active = agent.model
    if (!active) await ctx.loadModel()
    else if (active.spec.provider.id === spec.id) await ctx.loadModel(undefined, { reload: true })
  })

  agent.ctx.on("model", async () => {
    // no-op if set through model.active, but needed when switching
    // via agent.ctx.switchSession(), since that loads the session's model
    // directly into agent.ctx.model, bypassing model.active's setter.
    if (models.active !== agent.ctx.model) models.active = agent.ctx.model
  })

  ctx.config.on("refresh", () => agent.ctx.invalidate("permissions"))
  ctx.config.on("update", () => agent.ctx.invalidate("permissions"))

  const updateSkills = async () => {
    const paths = ctx.$.skills.enabled ? await ctx.config.resources.skills() : []
    agent.ctx.skills = await Skills.load({ paths })
  }
  ctx.config.on("refresh", updateSkills)
  await updateSkills()

  await ctx.loadModel()

  return { agent }
}

/**
 * Wire an Agent to the App's UI signals. Pass an AbortSignal via `opts`
 * to detach every handler in one shot (e.g. on agent reset).
 *
 * `busy` and `status` are driven from the agent's authoritative state
 * machine (`agent.on("status")`), covering submit (`streaming`), tool
 * runs (`running-tools`), `/compact` (`compacting`), and abort
 * (`paused`) uniformly. `usage` refreshes on `step-end` since
 * `agent.usage` reflects the last response by then.
 */
export function agentState(agent: Agent, state: AgentState): void {
  const updateTasks = () => (state.tasks = agent.tasks.running())
  agent.tasks
    .on("task-added", updateTasks)
    .on("task-done", updateTasks)
    .on("task-update", updateTasks)
    .on("task-removed", updateTasks)
  agent
    .on("step-end", () => {
      state.usage = agent.usage
      // Tasks finished within a tool round don't emit task-done.
      updateTasks()
    })
    .on("status", ({ status }) => {
      const busy = status !== "idle" && status !== "paused"
      state.busy = busy
      state.status = status === "idle" ? "ready" : status
    })
    .on("stop", ({ kind }) => {
      if (kind !== "error") return
      state.status = "error"
      state.busy = false
      const err = agent.lastStop?.error
      if (err) console.error(`${err.name}: ${err.message}`)
    })
  agent.ctx.on("session", () => (state.usage = agent.usage))
  agent.ctx.on("cwd", () => (state.cwd = agent.ctx.cwd))
  agent.ctx.on("reasoning", ({ reasoning }) => (state.reasoning = reasoning))
  agent.ctx.on("model", () => (state.model = agent.ctx.model))

  // Initial state sync
  updateTasks()
  state.usage = agent.usage
  state.reasoning = agent.ctx.reasoning
  state.model = agent.ctx.model
  state.cwd = agent.ctx.cwd
}
