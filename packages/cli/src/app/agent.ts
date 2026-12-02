import type { Agent, AgentOptions } from "@zaly/agent"
import type { Context } from "../context.ts"
import type { AppState } from "../types.ts"

import { createAgentSession } from "@zaly/agent"

function updater<T>(fn: () => Promise<T>, set: (value: T) => void) {
  let gen = 0
  let loading = false
  let failure: { error: unknown } | undefined
  let idle: ReturnType<typeof Promise.withResolvers<void>> | undefined

  function wait(): Promise<void> {
    if (!loading) return failure ? Promise.reject(failure.error) : Promise.resolve()
    idle ??= Promise.withResolvers<void>()
    return idle.promise
  }

  async function run(myGen: number): Promise<void> {
    try {
      const value = await fn()
      if (myGen === gen) set(value)
    } catch (error) {
      if (myGen === gen) failure = { error }
    } finally {
      if (myGen === gen) {
        loading = false
        if (failure) idle?.reject(failure.error)
        else idle?.resolve()
        idle = undefined
      }
    }
  }

  function refresh(): Promise<void> {
    loading = true
    failure = undefined
    void run(++gen)
    return wait()
  }

  return { refresh, wait }
}

/**
 * Build a fresh Agent from a resolved `Config` and a pre-loaded
 * session. Pre-loading the session lets the TUI paint replay history
 * before the agent's model + auth resolution finishes (Phase B). The
 * model id is resolved against the session here (not in `resolveConfig`)
 * because the session has to be loaded async first.
 */
export async function loadAgent(
  ctx: Context,
  opts?: AgentOptions
): Promise<{ agent: Agent; whenIdle: () => Promise<void> }> {
  const { createAgent } = await import("@zaly/agent")
  const session = opts?.session ? await createAgentSession(opts.session) : await ctx.session()
  const settings = ctx.config.$
  const ss = session.settings

  const cwd = ctx.flags.cwd ?? ss.cwd ?? ctx.config.paths.cwd

  const agent = await createAgent({
    auth: async () => ctx.auth(),
    bash: settings.system.bash,
    compaction: () => ctx.$.compaction,
    cwd,
    env: () => ({ ...ctx.systemEnv, ...ctx.$.bash.env }),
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
    request: {
      reasoning: ctx.flags.reasoning ?? ss.reasoning ?? settings.reasoning,
    },
    search: () => ctx.$.search,
    ...opts,
    session,
  })

  ctx.agent = agent

  const tools = await ctx.tools()
  const { refresh: refreshTools, wait: waitTools } = updater(
    () => tools.load(),
    (value) => (agent.ctx.tools = value)
  )

  tools.active = ctx.config.$.tools
  tools.onAny(refreshTools)

  const prompts = await ctx.prompts()

  const { refresh: refreshPrompt, wait: waitPrompt } = updater(
    async () => {
      const model = agent.ctx.model
      if (!model) return []
      const rendered = await prompts.render({
        cwd: agent.ctx.cwd,
        model,
        session: agent.ctx.session,
      })
      return rendered.map((p) => p.text)
    },
    (value) => (agent.ctx.prompt = value)
  )

  prompts.onAny(refreshPrompt)
  agent.ctx.on("cwd", refreshPrompt).on("session", refreshPrompt)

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
    // via agent.ctx.useSession(), since that loads the session's model
    // directly into agent.ctx.model, bypassing model.active's setter.
    if (models.active !== agent.ctx.model) models.active = agent.ctx.model
    await refreshPrompt()
  })

  await ctx.loadModel()
  await Promise.all([refreshTools(), refreshPrompt()])

  return { agent, whenIdle: () => Promise.all([waitTools(), waitPrompt()]).then(() => void 0) }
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
export function attachState(agent: Agent, state: AppState): void {
  const updateTasks = () => (state.tasks = agent.tasks.running())
  agent.tasks
    .on("task-added", updateTasks)
    .on("task-done", updateTasks)
    .on("task-removed", updateTasks)
  agent
    .on("step-end", () => {
      state.usage = agent.usage
      state.step += 1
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
  agent.ctx.on("reasoning", ({ effort }) => (state.reasoning = effort))
  agent.ctx.on("model", () => (state.model = agent.ctx.model))

  // Initial state sync
  updateTasks()
  state.usage = agent.usage
  state.reasoning = agent.ctx.reasoning
  state.model = agent.ctx.model
}
