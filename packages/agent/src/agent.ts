// oxlint-disable no-await-in-loop
import type {
  AssistantMessage,
  Content,
  Context,
  Message,
  ResultOf,
  MetaPart,
  Model,
  ModelStreamOptions,
  ParamsOf,
  ToolResult,
  TokenCount,
  Tool,
  ToolCallPart,
  ToolContext,
  ToolResultPart,
} from "@zaly/ai"
import type { AgentContext } from "./ctx.ts"
import type { AgentEvents, AgentStatus, AgentStop, AgentStopKind } from "./events.ts"
import type { CheckResult, ResourceAccess } from "./permissions/types.ts"
import type { Session } from "./session/session.ts"
import type { AgentOptions, ContextPressure, SendMode, StepResult, TurnResult } from "./types.ts"

import { AiError, isContextOverflow, runTool } from "@zaly/ai"
import { Emitter, toValue, toError } from "@zaly/shared"
import { isDeepStrictEqual } from "node:util"
import { fetchDestination, validNetworkDestination } from "./permissions/hosts.ts"
import { StopPolicy } from "./stop.ts"
import { Tasks, taskCompletionMessage, taskInfoPart } from "./tasks.ts"
import { TokenUsage } from "./utils/usage.ts"
import { uuidv7 } from "./utils/uuid.ts"

const PRESSURE_LEVELS = [0.75, 0.85, 0.95] as const

/**
 * Long-lived agent — drives the multi-turn loop, owns the run-time
 * status / queues, and delegates conversation state to a `Session`.
 *
 * Typical interactive use:
 *
 * ```ts
 * const agent = await Agent.load({ model, tools })
 * agent.session.on("node", (e) => render(e))
 * agent.send({ role: "user", content: "hi" })          // auto-runs
 * // …user types again later…
 * agent.send({ role: "user", content: "follow-up" })   // queues if running
 * ```
 *
 * Headless / one-shot use is just a thin wrapper on top — see
 * `runAgent` in the test helpers.
 */
export class Agent extends Emitter<AgentEvents> {
  readonly #opts: AgentOptions
  readonly #ctx: AgentContext
  readonly #stopPolicy: StopPolicy
  readonly #tasks: Tasks
  /** Nesting depth — see `AgentOptions.depth`. Read-only; subagents pass
   *  `parent.depth + 1` when constructing their child. */
  readonly depth: number
  /** Cap on `depth` — see `AgentOptions.maxDepth`. */
  readonly maxDepth: number
  #initialized = false
  #initialization?: Promise<void>

  #parent?: Agent
  readonly #children = new Set<Agent>()
  #disposal?: Promise<void>
  readonly #taskDeliveries = new Set<Promise<void>>()

  #injectQueue: Message[] = []
  #appendQueue: Message[][] = []
  #notifyQueue: MetaPart[] = []

  #status: AgentStatus = "idle"
  #abortController?: AbortController
  #pauseRequested?: string
  #running?: Promise<AgentStopKind>
  #turnGrants?: ResourceAccess[]
  #usage: TokenUsage
  #contextEpoch = 0
  #requestEpoch = 0
  #compaction?: { session: Session; controller: AbortController; promise: Promise<void> }
  #compactionAttempt?: { session: Session; messageId?: string }

  /** Pending future-injects scheduled via `scheduleWakeup`. Cleared
   *  whenever the loop becomes active for any reason — the scheduled
   *  inject was a fallback "wake me up at time T if nothing else does,"
   *  and once something else has, the timer is moot. Hints from cancelled
   *  wakeups carry over as a system message so the intent doesn't
   *  evaporate. */
  readonly #wakeups = new Map<string, { timer: ReturnType<typeof setTimeout>; hint?: string }>()

  #lastStop?: AgentStop

  /** Synchronous, low-level constructor. Prefer `Agent.load(opts)` —
   *  it runs the same construction *plus* any async setup (resolving
   *  `session: SessionOptions` to a built `Session`, skills discovery,
   *  future warm-ups). The constructor is `protected` so test doubles /
   *  subclasses can still call `super(init)` directly; they're
   *  responsible for providing a pre-built `Session` on `init.session`. */
  public constructor(ctx: AgentContext) {
    super()
    const opts = ctx.opts
    this.#ctx = ctx
    this.#opts = ctx.opts
    this.depth = opts.depth ?? 0
    this.maxDepth = opts.maxDepth ?? 2

    // Note: session.update() + initial messages are committed
    // asynchronously from `Agent.load`, NOT here. Constructors can't
    // be async; deferring those writes until after construction also
    // gives consumers a window to subscribe to session events before
    // the first node fires.

    this.#tasks = new Tasks()
    this.#tasks.$tools = async () => this.tools()
    this.#tasks.heartbeatMs = opts.heartbeatMs
    this.#tasks.onEmitError = (error) => opts.logger?.child("tasks").error(error)
    // Post-round task completions inject a system message into the next
    // step, surfacing the result to the model. Round-internal completions
    // are folded into the round's returned parts and don't fire here.
    this.#tasks.on("task-done", async ({ task, result }) => {
      const session = this.session
      const pending = (async () => {
        const forwarded = this.#tasks.getForwardedResult(task.id)
        const call = forwarded?.call ?? this.#tasks.getCall(task.id)
        const response = call
          ? await this.#prepareToolResult(
              call,
              forwarded?.result ?? result,
              forwarded ? this.#tasks.getCall(task.id) : undefined
            )
          : result
        if (session === this.session && this.#tasks.getCall(task.id))
          this.send(taskCompletionMessage(task, response))
      })()
      this.#taskDeliveries.add(pending)
      try {
        await pending
      } finally {
        this.#taskDeliveries.delete(pending)
      }
    })
    // Heartbeats keep the agent loop alive while long-running tasks are
    // in flight. Each pulse injects a small system note listing what's
    // still going. Tasks with incremental output ready to read get a
    // `*new*` marker so the model knows to call `task_poll` if it cares.
    this.#tasks.on("heartbeat", ({ running }) => {
      this.send({
        content: [{ content: [taskInfoPart(running)], tag: "heartbeat", type: "meta" }],
        role: "system",
      })
    })

    this.#stopPolicy = new StopPolicy(opts.stop)
    this.#stopPolicy.attach(this)
    this.onEmitError = (error) => opts.logger?.child("events").error(error)
    this.#ctx.attach(this)

    // Seed usage
    this.#usage = new TokenUsage(this.messages)
    this.#ctx.on("session", () => this.reset())
  }

  async reset(): Promise<void> {
    if (this.#disposal) return
    this.#compactionAttempt = undefined
    this.#contextEpoch++
    this.stop({ abort: true, reason: "reset" })
    await this.waitIdle()
    await this.#tasks.reset()
    await Promise.all(this.#taskDeliveries)
    this.#cancelAllWakeups()
    this.#usage = new TokenUsage(this.messages)
    this.#stopPolicy.reset({ keepUsage: false })
    this.#injectQueue = []
    this.#appendQueue = []
    this.#notifyQueue = []
    this.#wakeups.clear()
    this.#stop("natural")
  }

  /** Spawn a child agent that inherits this agent's runtime defaults —
   *  cwd, model, permissions, full effective tool list (user tools +
   *  the loaded skill tool), `depth + 1`, and `maxDepth`. Pass
   *  `overrides` to specialize: typical ones are `prompt` (the child
   *  has its own role), `session` (the child writes to its own JSONL),
   *  and `tools` (curated subset).
   *
   *  Used by the `subagent` tool for delegation; equally useful for
   *  ad-hoc parallel-agent patterns (multiple children working on
   *  pieces of a task in parallel).
   *
   *  Depth cap: when the child would be at `maxDepth`, the `subagent`
   *  tool is filtered out of its inherited tool list so recursion
   *  bottoms out cleanly. The model just doesn't see the tool — no
   *  error path. */
  async child(overrides: Partial<AgentOptions> = {}): Promise<Agent> {
    const signal = this.signal
    this.#checkChildStart(signal)
    const childDepth = overrides.depth ?? this.depth + 1
    // Inherit the *effective* step tool list (includes the loaded
    // `skill` tool). The child opts out of its own skill scan since
    // the catalog is shared.

    let tools = [...(await this.tools())].filter((t) => t.name !== "skill")
    if (childDepth >= this.maxDepth) tools = tools.filter((t) => t.name !== "subagent")
    const { createAgent } = await import("./ctx.ts")

    const ret = await createAgent({
      auth: this.#opts.auth,
      cwd: this.cwd,
      depth: childDepth,
      env: this.#opts.env,
      mask: this.#opts.mask,
      maxDepth: this.maxDepth,
      model: this.model,
      // Inherit the parent's `notify` setting so test roots that
      // disable the notifier (`notify: false`) propagate that to
      // children — otherwise spawning a child would silently re-enable
      // session-started / time / etc. injections that the harness
      // explicitly opted out of.
      notify: this.#opts.notify,
      permissions: await this.ctx.permissions(),
      search: this.#opts.search,
      skills: this.#ctx.skills, // shared catalog; child doesn't reload
      // Propagate the swarm so the child + every grandchild address
      // each other through the same registry. Override-able via
      // `overrides.swarm` if a caller wants the child outside the
      // tree (rare).
      swarm: await this.#ctx.swarm(),
      tools,
      ...overrides,
    })
    ret.#parent = this
    this.#children.add(ret)
    // Children are spawned ready — subagent dispatch typically calls
    // `.send()` immediately after, and inspecting `child.tools` /
    // `child.prompt` before sending should just work.
    try {
      this.#checkChildStart(signal)
      await ret.init()
      this.#checkChildStart(signal)
      return ret
    } catch (error) {
      await ret.dispose()
      throw error
    }
  }

  #checkChildStart(signal?: AbortSignal): void {
    signal?.throwIfAborted()
    if (this.#disposal) throw new DOMException("Agent disposed", "AbortError")
  }

  // ── Read ──────────────────────────────────────────────────────────────

  /** Active conversation — delegates to the underlying `Session`. */
  get messages(): readonly Message[] {
    return this.session.messages
  }

  get status(): AgentStatus {
    return this.#status
  }

  get cwd(): string {
    return this.#ctx.cwd
  }

  get model(): Model | undefined {
    return this.#ctx.model
  }

  get session(): Session {
    return this.#ctx.session
  }

  get signal(): AbortSignal | undefined {
    return this.#abortController?.signal
  }

  /** Token usage from the most recent step's response. Drives
   *  `contextSize` and any "this turn used N tokens" UI. */
  get usage(): TokenUsage {
    return this.#usage
  }

  /** Cumulative token usage across every step in the current run.
   *  Useful for billing-style displays. */
  get totalUsage(): TokenCount {
    return this.#usage.total
  }
  /** Logical size of the current conversation in tokens — what the
   *  next request will send as input. Equals the last step's
   *  `input + output` (since the model's reply becomes part of the
   *  next prompt). Returns 0 before any step has run. */
  get contextSize(): number {
    return this.#usage.contextSize
  }

  get pressure(): ContextPressure {
    const used = this.contextSize
    const limit = this.model?.spec.contextSize ?? 0
    const ratio = limit > 0 ? used / limit : 0
    const level = PRESSURE_LEVELS.findLast((t) => ratio >= t) ?? 0
    return { level, limit, ratio, used }
  }

  get lastStop(): AgentStop | undefined {
    return this.#lastStop
  }

  get steps(): number {
    return this.#stopPolicy.steps
  }

  get parent(): Agent | undefined {
    return this.#parent
  }

  tools() {
    return this.#ctx.tools()
  }

  prompt() {
    return this.#ctx.prompt()
  }

  get ctx(): AgentContext {
    return this.#ctx
  }

  /** Long-running task registry — exposed for the TUI / introspection
   *  tools (`task_list`, etc.). Mutating directly is a foot-gun;
   *  prefer the agent's higher-level surface. */
  get tasks(): Tasks {
    return this.#tasks
  }

  // ── Input ────────────────────────────────────────────────────────────

  #enqueue(message: Message | Message[], opts: { mode?: SendMode } = {}): void {
    const messages = Array.isArray(message) ? message : [message]
    if (!messages.length) return
    for (const m of messages) m.id ??= uuidv7()
    if (opts.mode === "append") this.#appendQueue.push(messages)
    else this.#injectQueue.push(...messages)
    void this.emit("pending", { messages })
  }

  /** Queued messages that can continue a run. Passive notifications piggyback on other work. */
  get queued(): number {
    return (
      this.#injectQueue.length + this.#appendQueue.reduce((sum, batch) => sum + batch.length, 0)
    )
  }

  /** Queue messages and start/resume the loop when idle or paused.
   *  `inject` (default) delivers before the next model step without
   *  interrupting an active response or tool batch. `append` waits until
   *  the current turn finishes naturally and no injections remain.
   *  Injections batch in queue order; appends run one send() submission
   *  at a time, keeping each submission's messages together.
   *  With `run: false`, only enqueue; omit messages to start/resume
   *  processing already queued work. */
  send(message?: Message | Message[], opts: { mode?: SendMode; run?: boolean } = {}): void {
    if (this.#disposal) return
    this.#enqueue(message ?? [], opts)
    if (opts.run === false) return
    if (this.#status === "idle" || this.#status === "paused") void this.run()
  }

  /** Run a caller-initiated tool and package its result for the conversation. */
  async useTool<T extends Tool = Tool>(
    name: T["name"],
    params: ParamsOf<T>,
    msg: string,
    opts: { visible?: boolean; sandbox?: false } = {}
  ): Promise<{
    call: ToolCallPart<T["name"], ParamsOf<T>>
    result: ResultOf<T>
    messages: [Message<"system">, Message<"assistant">, Message<"tool">]
  }> {
    const tools = await this.tools()
    const tool = tools.find((t) => t.name === name) as T | undefined
    if (!tool) throw new Error(`cannot inject tool use: no tool named "${name}"`)

    const id = uuidv7()
    const call: ToolCallPart = { id, name, params, taskId: uuidv7(), type: "tool-call" }
    const ctx = await this.#toolContext()
    if (name === "bash" && opts.sandbox === false && ctx.permissions) {
      ctx.permissions.shell = async () => undefined
    }
    const returned = await runTool(tool, params, ctx, { preflight: false })
    const result = await this.#prepareToolResult(call, returned)
    const messages: [Message<"system">, Message<"assistant">, Message<"tool">] = [
      {
        content: [
          {
            content: msg,
            data: { tool: name },
            tag: "user-tool-use",
            type: "meta",
          },
        ],
        role: "system",
      },
      {
        content: [call],
        role: "assistant",
      },
      {
        content: [
          {
            content: result.content,
            error: result.error,
            id,
            isError: result.isError,
            meta: result.meta,
            name,
            partial: result.partial,
            result: result.result,
            taskId: call.taskId,
            type: "tool-result",
          },
        ],
        role: "tool",
      },
    ]

    if (opts.visible !== undefined)
      for (const m of messages) m.meta = { ...m.meta, visible: opts.visible }

    return { call, messages, result: result as ResultOf<T> }
  }

  notify(type: string, data: Content | Record<string, unknown>): void {
    const meta: MetaPart =
      typeof data === "string" || Array.isArray(data)
        ? { content: data, tag: type, type: "meta" }
        : { data, tag: type, type: "meta" }
    this.#notifyQueue.push(meta)
  }

  /** Schedule a one-shot wake-up at `delayMs` from now. The agent will
   *  receive a system message at that time IF nothing else has woken
   *  the loop in the meantime — task-done injects, heartbeats, and user
   *  messages all auto-cancel pending wakeups (their job was to ensure
   *  the agent gets a turn; if it's already getting one, the timer is
   *  redundant).
   *
   *  Cancelled wakeups don't silently disappear — their `hint`s, if any,
   *  are folded into a system message that lands in the next step
   *  alongside whatever woke the loop. The model sees the hints with a
   *  `status="cancelled"` marker so it knows the timer didn't fire.
   *
   *  Returns the wakeup id (mostly for telemetry / TUI display — the
   *  model can't usefully cancel it later, since by the time it has a
   *  turn to call cancel, the wakeup has either fired or been cancelled
   *  for it). */
  scheduleWakeup(opts: { delayMs: number; hint?: string }): string {
    const id = uuidv7()
    const timer = setTimeout(() => {
      this.#wakeups.delete(id)
      this.send({
        content: [{ data: { hint: opts.hint, id }, tag: "wakeup", type: "meta" }],
        role: "system",
      })
    }, opts.delayMs)
    timer.unref()
    this.#wakeups.set(id, { hint: opts.hint, timer })
    return id
  }

  /** Cancel all pending wakeups, surfacing their hints as a single
   *  system message so the model can see what was queued. Called from
   *  `#setStatus` whenever the agent transitions to `streaming` — that's
   *  the unambiguous "loop is active" signal. */
  #cancelAllWakeups(): void {
    if (this.#wakeups.size === 0) return
    const carried: { id: string; hint: string }[] = []
    for (const [id, { hint, timer }] of this.#wakeups) {
      clearTimeout(timer)
      if (hint) carried.push({ hint, id })
    }
    this.#wakeups.clear()
    if (carried.length > 0) {
      const parts: MetaPart[] = carried.map((c) => ({
        data: { hint: c.hint, id: c.id, status: "cancelled" as const },
        tag: "wakeup",
        type: "meta",
      }))
      this.#injectQueue.push({ content: parts, role: "system" })
    }
  }

  // ── Loop control ─────────────────────────────────────────────────────

  /** Drive steps until the agent goes idle (no queued messages and
   *  the model stopped naturally) or hits a non-recoverable stop.
   *  Doubles as a resume from `paused` — drains queued messages and
   *  picks the loop back up. If a run is already in flight, returns
   *  the existing promise. */
  run(): Promise<AgentStopKind> {
    if (this.#disposal) return Promise.resolve("aborted")
    if (this.#running) return this.#running
    this.#pauseRequested = undefined
    this.#abortController = undefined
    const running = Promise.withResolvers<AgentStopKind>()
    this.#running = running.promise
    this.#setStatus("streaming")
    void this.#loop()
      .catch((error) => {
        this.#opts.logger?.child("run").error(error)
        return this.#stop(
          error instanceof Error && error.name === "AbortError" ? "aborted" : "error",
          error
        )
      })
      .finally(() => {
        this.#abortController = undefined
        this.#running = undefined
      })
      .then(running.resolve, running.reject)
    return running.promise
  }

  async #collect() {
    const model = this.model
    if (!model) throw new Error("model must be loaded to collect")

    // oxlint-disable-next-line no-multi-assign
    const ac = (this.#abortController = new AbortController())
    const signal = ac.signal

    const epoch = this.#contextEpoch
    this.#requestEpoch = epoch
    const usage = this.#usage
    const context = {
      cacheKey: this.ctx.session.id,
      messages: structuredClone(this.ctx.messages) as Message[],
      prompt: await this.prompt(),
      sessionId: this.ctx.session.id,
      signal,
      tools: await this.tools(),
    } satisfies Context & { signal: AbortSignal }

    await this.emitSerial("context", context)
    ac.signal.throwIfAborted()

    await this.emitSerial("message-start", { message: { content: "", role: "assistant" }, signal })
    ac.signal.throwIfAborted()

    const message = await model.stream(context, this.#streamOpts())
    ac.signal.throwIfAborted()

    const event: AgentEvents["message-end"] = { message, signal }
    await this.emitSerial("message-end", event)
    ac.signal.throwIfAborted()

    if ((event.message as Message | undefined)?.role !== "assistant")
      throw new AiError({
        code: "INVALID_MESSAGE",
        message: "Message-end hooks must preserve the assistant role",
      })

    return { epoch, message: event.message as AssistantMessage, usage }
  }

  #maybeCompact(opts: { backgroundOnly?: boolean } = {}): Promise<void> | undefined {
    if (!this.model) return

    const config = toValue(this.#opts.compaction)
    if (config?.enabled === false) return
    const ratio = this.pressure.ratio

    if (this.model.id !== this.#usage.modelId) {
      // Model changed, so we can't make a proper decision based on the current pressure ratio.
      // Also give the masker a chance to run, to get an updated pressure ratio for the new model.
      return
    }

    if (!opts.backgroundOnly && ratio >= (config?.threshold ?? 0.95))
      return this.#compact({ trigger: "auto" })

    if (config?.backgroundEnabled === false || this.#pauseRequested !== undefined) return
    if (ratio < (config?.backgroundThreshold ?? 0.9)) return
    if (
      this.#compaction &&
      !this.#compaction.controller.signal.aborted &&
      this.#compaction.session === this.session
    )
      return
    const session = this.session
    const messageId = session.messages.at(-1)?.id
    if (
      this.#compactionAttempt?.session === session &&
      this.#compactionAttempt.messageId === messageId
    )
      return
    return this.#compact({ background: true, trigger: "auto" })
  }

  #streamOpts(): ModelStreamOptions {
    const base = this.#opts.request ?? {}
    return {
      ...base,
      onEvent: (event) => {
        void this.emit("stream-event", { event })
        try {
          void this.#opts.onEvent?.(event)
        } catch (error) {
          this.#opts.logger?.child("stream").error(error)
        }
      },
      onUpdate: (message) => {
        const update = this.emit("message-update", {
          message: structuredClone(message),
          signal: this.signal,
        })
        return Promise.all([update, this.#opts.onUpdate?.(message)])
      },
      reasoning: this.#ctx.reasoning,
      signal: this.#abortController?.signal,
    }
  }

  /** Run exactly one step. Useful for tests and custom drivers
   *  that want to interleave logic between steps. */
  async step(): Promise<StepResult> {
    return this.#step()
  }

  async #step(opts: { skipCompaction?: boolean } = {}): Promise<StepResult> {
    if (this.#taskDeliveries.size) await Promise.all(this.#taskDeliveries)
    const compaction = opts.skipCompaction ? undefined : this.#maybeCompact()
    if (compaction) await compaction
    // Drain the notify queue into the inject queue as a single system message
    if (this.#notifyQueue.length > 0) {
      this.#injectQueue.push({
        content: this.#notifyQueue.splice(0),
        role: "system",
      })
    }

    // Drain injections from send(), notifications, wakeups, and hooks.
    // Sequential await preserves queue order in the session.
    for (const m of this.#injectQueue.splice(0)) await this.#add(m)

    this.#setStatus("streaming")

    let collected: AssistantMessage

    try {
      const response = await this.#collect()
      collected = response.message
      response.usage.add(collected.meta.usage, {
        current: response.epoch === this.#contextEpoch,
        modelId: collected.meta.modelId,
      })
    } catch (error) {
      const err = toError(error)
      const overflow = isContextOverflow({ message: err.message })
      if (overflow) this.#opts.logger?.warn("Context overflow detected:", err)
      return {
        error: err,
        finishReason: overflow ? "length" : "error",
        kind: overflow ? "context-overflow" : "error",
        usage: { input: 0, output: 0 },
      }
    }

    const result: Omit<StepResult, "kind"> = {
      finishReason: collected.meta.finishReason,
      message: collected,
      usage: collected.meta.usage,
    }

    // Silent-overflow check BEFORE committing the message — gives the
    // session a chance to drop it and retry on a compacted history.
    if (
      this.#opts.contextLimit !== undefined &&
      isContextOverflow({
        contextLimit: this.#opts.contextLimit,
        // Total prompt size = uncached input + cached reads + cached
        // writes. `usage.input` is uncached-only; the cache fields are
        // separate billing tiers that still occupy the context window.
        usageInput:
          result.usage.input + (result.usage.cacheRead ?? 0) + (result.usage.cacheWrite ?? 0),
      })
    )
      return { kind: "context-overflow", ...result }

    const calls = await this.#parseToolCalls(collected)
    await this.session.add(collected)
    void this.#maybeCompact({ backgroundOnly: true })

    if (calls.length === 0) return { kind: "natural", ...result }

    return {
      kind: "tool-calls",
      toolMessage: await this.#runTools(calls),
      ...result,
    }
  }

  async #parseToolCalls(message: Message): Promise<ToolCallPart[]> {
    if (typeof message.content === "string") return []
    const calls = message.content.filter((p): p is ToolCallPart => p.type === "tool-call")
    const tools = await this.tools()
    for (const call of calls) {
      call.taskId ??= uuidv7()
      const tool = tools.find((t) => t.name === call.name)
      if (!tool) continue
      try {
        call.params = (await tool.validator.cleanParams(call.params)) ?? call.params
      } catch {}

      let params: unknown
      try {
        params = await tool.validator.validateParams(structuredClone(call.params))
      } catch {
        // Invalid model arguments follow the normal tool validation/error path.
        continue
      }
      const originalParams = structuredClone(call.params)
      const baseline = structuredClone(params)
      const event: AgentEvents["tool-call"] = { id: call.id, name: call.name, params }
      if (!(await this.emitSerial("tool-call", event))) call.aborted = event.reason ?? true
      try {
        params = await tool.validator.validateParams(event.params)
        if (!isDeepStrictEqual(baseline, params)) {
          call.originalParams = originalParams
          call.params = (await tool.validator.cleanParams(params)) ?? params
        }
      } catch (error) {
        call.aborted ??= `Invalid tool-call hook arguments: ${toError(error).message}`
      }
    }
    return calls
  }

  /** Apply compaction before resolving, or start it without waiting when background is true. */
  async compact(opts: { background?: boolean } = {}): Promise<void> {
    return this.#compact(opts)
  }

  async #compact(opts: { background?: boolean; trigger?: "manual" | "auto" } = {}): Promise<void> {
    let job = this.#compaction
    if (job && (job.session !== this.session || job.controller.signal.aborted)) job = undefined
    if (!job) {
      const session = this.session
      const controller = new AbortController()
      const pressure = this.pressure
      this.#compactionAttempt = { messageId: session.messages.at(-1)?.id, session }
      const applied = () => {
        if (this.session !== session) return
        this.#contextEpoch++
        this.#usage.resetLast()
      }
      session.on("compact", applied)
      const promise = (async () => {
        try {
          const { Compaction } = await import("./compaction/compactions.ts")
          controller.signal.throwIfAborted()
          const config = toValue(this.#opts.compaction)
          const signal = config?.signal
            ? AbortSignal.any([controller.signal, config.signal])
            : controller.signal
          const compactor = new Compaction(this, {
            ...config,
            background: opts.background ?? false,
            signal,
            trigger: opts.trigger ?? config?.trigger ?? "manual",
          })
          await compactor.compact(pressure)
        } finally {
          session.off("compact", applied)
          if (this.#compaction?.controller === controller) this.#compaction = undefined
        }
      })()
      job = { controller, promise, session }
      this.#compaction = job
      // Background callers do not await the job, but blocking callers still receive its error.
      void promise.catch((error) => {
        if (!controller.signal.aborted) this.#opts.logger?.child("compaction").error(error)
      })
    }
    if (opts.background) return
    const prev = this.#status
    this.#setStatus("compacting")
    try {
      await job.promise
    } finally {
      if (this.#status === "compacting") this.#setStatus(prev)
    }
  }

  async #prepareToolResult(
    call: ToolCallPart,
    result: ToolResult,
    requester?: ToolCallPart
  ): Promise<ToolResult> {
    const partial = result.partial
    const event: AgentEvents["tool-result-before"] = { call, requester, result }
    await this.emitSerial("tool-result-before", event)
    return { ...event.result, partial }
  }

  async #runTools(calls: ToolCallPart[]) {
    this.#setStatus("running-tools")
    void this.emit("tool-calls", { calls })

    // A hook may still be pending when the task grace window expires. Reuse its
    // promise so each result is notified once and fully transformed before commit.
    const results = new Map<string, Promise<void>>()
    const publish = (call: ToolCallPart, part: ToolResultPart) => {
      const key = call.taskId ?? call.id
      if (results.has(key)) return
      const partial = part.partial
      const pending = (async () => {
        const forwarded = part.taskId ? this.#tasks.getForwardedResult(part.taskId) : undefined
        const result = await this.#prepareToolResult(
          forwarded?.call ?? call,
          forwarded?.result ?? part,
          forwarded ? call : undefined
        )
        Object.assign(part, {
          content: result.content,
          error: result.error,
          isError: result.isError,
          meta: result.meta,
          partial,
          result: result.result,
        })
        void this.emit("tool-result", { call, result: part })
      })()
      results.set(key, pending)
    }
    // The whole batch — including backgrounding, parallel chains,
    // grace timing, and ownerRound suppression — lives in Tasks.run().
    // What lands back here is a 1:1 array of result parts ready to commit.
    // The skill tool (when active) is passed via `extraTools` so dispatch
    // can resolve `name: "skill"` calls without polluting `tasks.tools`.
    const resultParts = await this.#tasks.run(calls, await this.#toolContext(), {
      onResult: publish,
    })

    for (let i = 0; i < calls.length; i++) publish(calls[i], resultParts[i])
    await Promise.all(results.values())
    const message: Message<"tool"> = { content: resultParts, role: "tool" }
    return await this.#add(message)
  }

  /** Resolve when the agent is in a quiescent state — `idle` or
   *  `paused`. If a run is currently in flight (or was just kicked off
   *  synchronously by `send` / `inject` / a wakeup), waits for it to
   *  settle before returning the final status. If no run is in flight,
   *  resolves immediately with the current status.
   *
   *  Use this in REPL-style drivers to await the loop without racing
   *  with internally-triggered runs (the wakeup timer, heartbeat, or
   *  task-completion injects all spawn `void this.run()` independently
   *  of caller-driven `await agent.run()`). The `#running` promise is
   *  set synchronously inside `run()` before any await point, so this
   *  catches every kicked-off cycle including the one `send` just fired.
   *
   *  Errors from the loop are swallowed — callers read `agent.lastError`
   *  / `agent.lastStopReason` for diagnostics. The point of `waitIdle`
   *  is just to know "the loop is no longer driving." */
  async waitIdle(timeout?: number): Promise<AgentStatus> {
    if (!this.#running) return this.#status
    const wait = [this.#running.catch(() => undefined)]
    if (timeout !== undefined) wait.push(new Promise((resolve) => setTimeout(resolve, timeout)))
    await Promise.race(wait)
    return this.#status
  }

  /** Stop the loop with a custom reason.
   * When `abort: true` (the default), also trigger the abort signal so any
   * in-flight stream or tool calls can react to the stop.
   * When `abort: false`, the agent still stops immediately, but any active
   * stream or tool calls are left to run to completion */
  stop(opts: { abort?: boolean; reason?: string } = {}): void {
    this.#pauseRequested ??= opts.reason ?? "stop"
    if (opts.abort ?? true) {
      this.#abortController?.abort(opts.reason)
      this.#compaction?.controller.abort(opts.reason)
      for (const child of this.#children) {
        void child.dispose().catch((error) => this.#opts.logger?.child("dispose").error(error))
      }
    }
  }

  init(): Promise<void> {
    if (this.#initialization) return this.#initialization
    const pending = Promise.withResolvers<void>()
    this.#initialization = pending.promise
    this.#initialized = true
    void this.emitSerial("init").then(() => pending.resolve(), pending.reject)
    return pending.promise
  }

  /** Initialization has been requested; await init() to wait for all handlers. */
  get initialized() {
    return this.#initialized
  }

  // ── Internals ────────────────────────────────────────────────────────

  #interrupted(): TurnResult | undefined {
    if (this.#abortController?.signal.aborted)
      return { kind: "aborted", reason: this.#abortController.signal.reason }
    if (this.#pauseRequested !== undefined) return { kind: "paused", reason: this.#pauseRequested }
  }

  async #turn(): Promise<TurnResult> {
    let recovering = false
    for (let step = 1; ; step++) {
      const interrupted = this.#interrupted()
      if (interrupted) return interrupted

      await this.emitSerial("step-start", { step })
      const beforeStep = this.#interrupted()
      if (beforeStep) return beforeStep
      const outcome = await (recovering ? this.#step({ skipCompaction: true }) : this.step())
      await this.emitSerial("step-end", { outcome: outcome.kind, step })
      const afterStep = this.#interrupted()
      if (afterStep) return afterStep

      if (outcome.kind === "error") {
        return {
          kind: outcome.error?.name === "AbortError" ? "aborted" : "error",
          reason: outcome.error,
        }
      }

      if (outcome.kind === "natural") {
        return { kind: "natural" }
      }

      if (outcome.kind === "context-overflow") {
        if (recovering || toValue(this.#opts.compaction)?.enabled === false)
          return { kind: "context-overflow", reason: outcome.error }
        recovering = true
        // A background summary may already have replaced the rejected context.
        if (this.#requestEpoch !== this.#contextEpoch) continue
        // Compactor mutates the conversation; the rejected message is
        // not committed — next step retries on the compacted state.
        this.#opts.logger
          ?.child("compaction")
          .warn(
            `context overflow detected (size ${this.contextSize}, limit ${this.pressure.limit}); running compaction`
          )
        await this.#compact({ trigger: "auto" })
        if (this.#requestEpoch === this.#contextEpoch)
          return { kind: "context-overflow", reason: outcome.error }
        continue
      }

      recovering = false
      // outcome.kind === "tool-calls" — consult the policy.
      const stop = this.#stopPolicy.detect()
      if (stop) {
        this.#opts.logger?.child("stop-policy").warn(`stop policy triggered: \`${stop}\``)
        return { kind: stop }
      }
    }
  }

  async #add<M extends Message>(message: M): Promise<M> {
    await this.emitSerial("message-start", { message: structuredClone(message) })

    const role = message.role
    const event: AgentEvents["message-end"] = { message }
    await this.emitSerial("message-end", event)

    if ((event.message as Message | undefined)?.role !== role)
      throw new AiError({
        code: "INVALID_MESSAGE",
        message: "Message-end hooks must preserve the role",
      })

    await this.session.add(event.message)
    return event.message as M
  }

  async #loop(): Promise<AgentStopKind> {
    await this.init()
    // Reset per-run counters (steps, consecutive errors, call history).
    // Token totals stay sticky across resets — they're billing-style
    // displays, not per-turn caps.
    this.#stopPolicy.reset()
    await this.emitSerial("start")
    for (let turn = 1; ; turn++) {
      // Start one append submission only after pending injections have settled.
      if (this.#injectQueue.length === 0)
        for (const m of this.#appendQueue.shift() ?? []) await this.#add(m)

      await this.emitSerial("turn-start", { turn })
      this.#turnGrants = []
      const result = await this.#turn().finally(() => {
        this.#turnGrants = undefined
      })
      const reason = result.reason ? toError(result.reason).message : undefined
      const shouldContinue = () =>
        result.kind === "natural" && !this.#interrupted() && this.queued > 0
      const event: AgentEvents["turn-end"] = {
        get continue() {
          return shouldContinue()
        },
        outcome: result.kind,
        reason,
        turn,
      }
      await this.emitSerial("turn-end", event)
      const interrupted = this.#interrupted()
      if (interrupted) return this.#stop(interrupted.kind, interrupted.reason)

      if (shouldContinue()) continue

      return this.#stop(result.kind, result.reason)
    }
  }

  #stop(kind: AgentStopKind, reason?: unknown): AgentStopKind {
    this.#lastStop = {
      error: reason instanceof Error ? reason : undefined,
      kind,
      reason: reason === undefined ? undefined : toError(reason).message,
    }
    this.#setStatus(kind === "natural" ? "idle" : "paused")
    void this.emit("stop", {
      status: this.#status,
      usage: this.usage,
      ...this.#lastStop,
    })
    return kind
  }

  /** Build the per-step `ToolContext` handed to each tool. The session
   *  cwd, an abort signal scoped to the in-flight stream, and the
   *  long-running spawn registry are all surfaced here. */
  async #toolContext(): Promise<ToolContext> {
    const masker = await this.#ctx.masker()
    const permissions = await this.ctx.permissions()
    const turn = this.#turnGrants
    const grants = () => (turn === this.#turnGrants ? turn : undefined)
    return {
      agent: this,
      auth: await toValue(this.#opts.auth),
      bash: this.#opts.bash,
      cwd: this.cwd,
      env: await toValue(this.#opts.env),
      isMasked: (msgId?: string, partIdx?: number) =>
        msgId ? (masker?.isMasked(msgId, partIdx) ?? false) : false,
      messages: this.session.messages,
      permissions: {
        fetch: (url) =>
          this.#requireAccess({ kind: "network", path: fetchDestination(url) }, grants()),
        read: (path) => this.#requireAccess({ kind: "read", path }, grants()),
        request: async (access, desc) => {
          const manager = await this.ctx.permissions()
          if (!turn || !grants() || manager.unrestricted) {
            throw new AiError({
              code: "PERMISSION_DENIED",
              message: "Permission requests require an active restricted agent turn.",
            })
          }
          if (access.kind === "network" && !validNetworkDestination(access.path)) {
            throw new AiError({
              code: "INVALID_INPUT",
              message:
                "Network permission requests require a concrete host:port, without a URL or wildcard.",
            })
          }
          const result = manager.check(access, turn)
          await this.#authorize(access, result, desc)
          if (!grants())
            throw new AiError({
              code: "PERMISSION_DENIED",
              message: "The requesting turn has ended.",
            })
          if (result.verdict === "ask") turn.push({ kind: access.kind, path: result.target })
        },
        search: (path) => permissions.search(path),
        shell: async (cwd) => {
          const manager = await this.ctx.permissions()
          const policy = manager.shell(cwd, grants())
          if (!policy || !this.#opts.allow) return policy
          return { ...policy, askNetwork: this.#askNetwork }
        },
        write: (path) => this.#requireAccess({ kind: "write", path }, grants()),
      },
      search: toValue(this.#opts.search),
      sessionDir: this.session.dir,
      signal: this.#abortController?.signal,
      swarm: () => this.#ctx.swarm(),
      tasks: this.#tasks,
    }
  }

  #askNetwork = async (path: string): Promise<boolean> => {
    try {
      await this.#requireAccess({ kind: "network", path })
      return true
    } catch (error) {
      if (error instanceof AiError && error.code === "PERMISSION_DENIED") return false
      throw error
    }
  }

  async #requireAccess(access: ResourceAccess, grants?: readonly ResourceAccess[]): Promise<void> {
    const perms = await this.ctx.permissions()
    await this.#authorize(access, perms.check(access, grants))
  }

  async #authorize(access: ResourceAccess, r: CheckResult, desc?: string): Promise<void> {
    if (r.verdict === "allow") return
    if (r.verdict === "ask" && this.#opts.allow) {
      const ok = await this.#opts.allow({
        access,
        ask: r.ask,
        desc,
        reason: r.reason,
        suggestions: r.suggestions,
      })
      if (ok) return
    }
    throw new AiError({
      code: "PERMISSION_DENIED",
      data: {
        access,
        suggestions: r.verdict === "ask" ? r.suggestions : undefined,
        verdict: r.verdict,
      },
      message: r.reason,
      // `ask` verdicts that the user denied this turn are retryable —
      // they may add a rule later. Hard `deny` is not.
      retryable: r.verdict === "ask",
    })
  }

  /** Tear down session-scoped resources. Called on agent disposal — the
   *  agent doesn't auto-dispose today, so callers (TUI on quit, headless
   *  runner on completion) should invoke this explicitly. */
  dispose(): Promise<void> {
    return (this.#disposal ??= Promise.resolve().then(async () => {
      this.stop({ reason: "agent disposed" })
      this.#cancelAllWakeups()
      this.#tasks.heartbeatMs = undefined
      await Promise.all([
        this.waitIdle(),
        this.#compaction?.promise,
        this.#tasks.killAll(),
        ...Array.from(this.#children, (child) => child.dispose()),
      ])
      await Promise.all(this.#taskDeliveries)
      await this.emit("dispose")
      this.clearListeners()
      if (this.#parent) this.#parent.#children.delete(this)
    }))
  }

  #setStatus(status: AgentStatus): void {
    const prev = this.#status
    if (prev === status) return
    // Cancel wakeups only when an EXTERNAL wake-up brings the loop back
    // to active (idle/paused → streaming). Mid-turn transitions
    // (running-tools → streaming) are the same turn continuing — a
    // wakeup the model just scheduled mid-tool-call would otherwise be
    // killed before it ever fires. The "external wake-up" cases that
    // *should* cancel: a `task-done` inject, a heartbeat, a user
    // message — all route through `inject` → `send` → `run` from the
    // idle/paused state, hitting this branch correctly.
    if (status === "streaming" && (prev === "idle" || prev === "paused")) {
      this.#cancelAllWakeups()
    }
    this.#status = status
    void this.emit("status", { status })
  }
}
