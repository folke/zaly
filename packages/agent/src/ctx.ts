import type { Model, ReasoningEffort, Tool } from "@zaly/ai"
import type { Agent } from "./agent.ts"
import type { AgentStatus } from "./events.ts"
import type { Masker } from "./masker.ts"
import type { Notifier, NotifyOptions } from "./notify.ts"
import type { PermissionManager } from "./permissions/manager.ts"
import type { PermissionOptions } from "./permissions/types.ts"
import type { Session } from "./session/session.ts"
import type { SessionAction } from "./session/types.ts"
import type { Skills } from "./skills.ts"
import type { Swarm } from "./swarm.ts"
import type { AgentOptions } from "./types.ts"

import { resolveReasoning } from "@zaly/ai"
import { Emitter, isInstance, normPath, toValue } from "@zaly/shared"
import { LazyCache } from "@zaly/shared/cache"

type AgentContextOptions = Omit<AgentOptions, "session"> & { session: Session }

type Slots = {
  notifier: Notifier
  masker: Masker
  permissions: PermissionManager
  swarm: Swarm
}

export type AgentContextEvents = {
  model: { model?: Model; prev?: Model }
  reasoning: { reasoning: ReasoningEffort; prev?: ReasoningEffort }
  "switch-session": { session: Session; prev?: Session; head?: string }
  session: { action: SessionAction; session: Session; prev?: Session }
  cwd: { cwd: string; prev?: string }
  skills: { skills?: Skills }
}

export class AgentContext extends Emitter<AgentContextEvents> {
  #agent?: Agent
  #opts: AgentOptions
  #model?: Model
  #session: Session
  #reasoning: ReasoningEffort
  #cwd: string
  #cache = new LazyCache<Slots>()
  #skills?: Skills

  constructor(opts: AgentContextOptions) {
    super()
    this.#opts = opts
    this.#cwd = normPath(opts.cwd)
    this.#reasoning = opts.request?.reasoning ?? "medium"
    this.#session = opts.session
    this.#model = opts.model
    this.#skills = opts.skills

    this.onEmitError = (error) => this.#opts.logger?.child("context").error(error)

    this.on("model", async ({ model }) => {
      if (!this.#session.started) return
      if (model) await this.session.update({ modelId: model.id })
    })
      .on("reasoning", async ({ reasoning }) => {
        if (!this.#session.started) return
        await this.session.update({ reasoning })
      })
      .on("cwd", ({ cwd }) => {
        if (!this.#session.started) return
        this.#cache.forget("permissions") // reset permissions to force reload with new cwd
        void this.session.update({ cwd })
      })
  }

  private async init() {
    const [_masker, notifier] = await Promise.all([this.masker(), this.notifier()])

    if (!this.model) throw new Error("model is required to start agent session")

    if (notifier) notifier.attach(this.agent)

    await this.session.start({
      cwd: this.cwd,
      modelId: this.model.id,
      reasoning: this.reasoning,
    })
    // oxlint-disable-next-line no-await-in-loop
    for (const m of this.#opts.messages ?? []) await this.session.add(m)
  }

  attach(agent: Agent) {
    if (this.#agent === agent) return
    if (this.#agent) throw new Error("agent already attached to context")
    if (agent.initialized) throw new Error("cannot attach agent that has already initialized")
    this.#agent = agent
    agent.once("init", () => this.init())
  }

  invalidate(key: keyof Slots): void {
    this.#cache.forget(key)
  }

  get messages() {
    return this.session.messages
  }

  get status(): AgentStatus | undefined {
    return this.#agent?.status
  }

  get opts() {
    return this.#opts
  }

  get cwd() {
    return this.#cwd
  }

  set cwd(c: string) {
    if (c === this.#cwd) return
    const prev = this.#cwd
    this.#cwd = normPath(c)
    void this.emit("cwd", { cwd: this.#cwd, prev })
  }

  get signal() {
    return this.#agent?.signal
  }

  get agent() {
    if (!this.#agent) throw new Error("agent not attached to context")
    return this.#agent
  }

  get reasoning(): ReasoningEffort {
    return this.#model
      ? (resolveReasoning(this.#model.spec, this.#reasoning) ?? "off")
      : this.#reasoning
  }

  set reasoning(r: ReasoningEffort) {
    if (r === this.#reasoning) return
    const prev = this.reasoning
    this.#reasoning = r
    const reasoning = this.reasoning
    if (reasoning !== prev) void this.emit("reasoning", { prev, reasoning })
  }

  get session(): Session {
    return this.#session
  }

  /** Await hooks before an explicit session switch or checkout; not used during initial startup.
   * Returns false when aborted. */
  async switchSession(s: Session, opts: { head?: string } = {}): Promise<boolean> {
    const change = { head: opts.head, prev: this.#session, session: s }
    if (!(await this.emitSerial("switch-session", change))) return false
    const prev = this.#session
    s = change.session
    let action: SessionAction = s.head ? "resume" : "new"
    if (change.head) {
      await s.checkout(change.head)
      action = "checkout"
    }
    if (prev !== s) await prev.close()
    this.#session = s
    const modelId = s.settings.modelId
    if (modelId && modelId !== this.model?.id) {
      if (this.#opts.loadModel) {
        this.model = await this.#opts.loadModel(modelId)
      } else {
        const { loadModel } = await import("@zaly/ai")
        this.model = await loadModel(modelId)
      }
    }
    this.reasoning = s.settings.reasoning ?? this.reasoning
    await this.emit("session", { action, prev, session: s })
    if (this.#agent?.initialized)
      await s.start({
        cwd: this.cwd,
        modelId: this.model?.id,
        reasoning: this.reasoning,
      })
    return true
  }

  get model() {
    return this.#model
  }

  set model(m: Model | undefined) {
    if (m === this.#model) return
    const prev = this.#model
    const reasoning = this.reasoning
    this.#model = m
    void this.emit("model", { model: m, prev })
    if (this.reasoning !== reasoning)
      void this.emit("reasoning", { prev: reasoning, reasoning: this.reasoning })
  }

  async tools(): Promise<Tool[]> {
    const extra = await Promise.all([
      this.#skills?.tool(),
      this.#opts.allow ? this.permissions().then((p) => p.tool()) : undefined,
    ])
    const ret: Tool[] = []
    const builtin = new Set(["request_permission", "skill"])
    const base = await toValue(this.#opts.tools ?? [])
    ret.push(...base.filter((t) => !builtin.has(t.name)))
    ret.push(...extra.filter((t): t is Tool => !!t))
    return ret
  }

  async prompt(): Promise<string[]> {
    return toValue(this.#opts.prompt ?? [])
  }

  async swarm() {
    return this.#cache.need(
      "swarm",
      async () => {
        const { Swarm } = await import("./swarm.ts")
        return new Swarm()
      },
      this.#opts.swarm
    )
  }

  set skills(s: Skills | undefined) {
    if (s === this.#skills) return
    this.#skills = s
    void this.emit("skills", { skills: s })
  }

  get skills(): Skills | undefined {
    return this.#skills
  }

  private async notifier(): Promise<Notifier | undefined> {
    return this.#cache.want(
      "notifier",
      async (opts?: NotifyOptions) => {
        const { Notifier } = await import("./notify.ts")
        return new Notifier(opts)
      },
      this.#opts.notify
    )
  }

  async masker(): Promise<Masker | undefined> {
    return this.#cache.want(
      "masker",
      async (opts?: AgentOptions["mask"]) => {
        const { Masker } = await import("./masker.ts")
        return new Masker(this.agent, opts)
      },
      this.#opts.mask
    )
  }

  async permissions(): Promise<PermissionManager> {
    return this.#cache.need(
      "permissions",
      async (opts?: PermissionOptions | PermissionManager) => {
        if (isInstance<PermissionManager>(opts)) return opts
        const { PermissionManager } = await import("./permissions/manager.ts")
        return new PermissionManager({
          ...opts,
          allow: this.#opts.allow ?? opts?.allow,
          cwd: this.cwd,
        })
      },
      toValue(this.#opts.permissions)
    )
  }
}

export async function createAgentSession(spec?: AgentOptions["session"]): Promise<Session> {
  if (isInstance<Session>(spec)) return spec
  else {
    const { Session } = await import("./session/session.ts")
    return await Session.load({ ...spec })
  }
}

export async function createAgentContext(opts: AgentOptions): Promise<AgentContext> {
  const session = await createAgentSession(opts.session)
  const ctx = new AgentContext({ ...opts, session })
  await ctx.permissions()
  return ctx
}

export async function createAgent(opts: AgentOptions): Promise<Agent> {
  const [{ Agent }, ctx] = await Promise.all([import("./agent.ts"), createAgentContext(opts)])
  return new Agent(ctx)
}
