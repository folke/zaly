import type {
  ContentPart,
  Message,
  MetaPart,
  Tool,
  ToolCallPart,
  ToolContext,
  ToolResult,
  ToolResultPart,
  ToolReturn,
  ToolUpdate,
} from "@zaly/ai"

import { AiError, runTool, toErrorResult, toParts, toToolResult } from "@zaly/ai"
import { Emitter, safeStringify, toError } from "@zaly/shared"
import { isDeepStrictEqual } from "node:util"
import { uuidv7 } from "./utils/uuid.ts"

const DEFAULT_GRACE_MS = 10_000

/** Status of a task. `pending` = queued behind a dependency, not yet
 *  started. `running` = the tool call has not settled yet.
 *  `done` = result captured, no longer mutating. */
export type TaskStatus = "pending" | "running" | "done"

/** Public projection of a registered task. Status-discriminated so the
 *  fields visible at any moment are exactly the ones that make sense
 *  for that lifecycle stage:
 *
 *  `elapsedMs` includes queue time and stops counting at completion.
 *  `durationMs` measures time since dispatch, and is absent when the
 *  task never started.
 *
 *  This is the only public task type — the registry exposes it via
 *  `running()` / `finished()` / `get()`, events carry it (`task-done`
 *  is narrowed to `status: "done"` so listeners get `result` typed
 *  without checks), and `task_list` JSON-stringifies it directly. */
export type TaskInfo = {
  id: string
  callId?: string
  type: string
  desc: string
  elapsedMs: number
  /** Model deliveries use a separate producer; result remains canonical for live renderers. */
  hasPoll?: boolean
} & (
  | { status: "running"; durationMs: number; hasNewResult?: boolean; result?: ToolResult }
  | { status: "pending"; waitingFor: string }
  | { status: "done"; durationMs?: number; result: ToolResult }
)

/** A `TaskInfo` known to be in the `done` state. `task-done` event
 *  payloads use this so listeners get `result` and `durationMs` typed
 *  without manual narrowing. */
export type DoneTaskInfo = Extract<TaskInfo, { status: "done" }>

/** Events emitted by a `Tasks` instance. `task-done` only fires for
 *  completions that happen *outside* an in-flight `run()` round —
 *  round-internal completions are folded into the `run()` return value
 *  instead. `heartbeat` fires periodically (when `heartbeatMs` is set
 *  and at least one task is active), giving the agent a hook to keep
 *  the model engaged on long-running work. */
export type TasksEvents = {
  "task-added": { task: TaskInfo }
  /** Actual execution begins after validation and preflight; queued calls do not start yet. */
  "task-start": { task: Readonly<Extract<TaskInfo, { status: "running" }>> }
  /** A canonical non-final update from ctx.update, including renderer-only metadata. */
  "task-progress": {
    task: Readonly<Extract<TaskInfo, { status: "running" }> & { result: ToolResult }>
  }
  /** Execution or an already queued task settled, inside or outside a tool round. */
  "task-settled": { task: Readonly<DoneTaskInfo> }
  "task-removed": { task: TaskInfo }
  "task-done": {
    task: DoneTaskInfo
    /** Model-facing completion; task.result remains the canonical final snapshot. */
    result: ToolResult
  }
  /** Live state changes, including in-round completion; never injects agent messages. */
  "task-update": { task: TaskInfo }
  heartbeat: { running: readonly TaskInfo[] }
}

/** Augment ToolMeta so tools and consumers can read freshness/state info
 *  off `ToolResultPart.meta.task`. The registry stamps this on every
 *  result it produces so the model can correlate placeholders to their
 *  eventual completion. */
export interface TaskMeta {
  task?: {
    id: string
    status: TaskStatus
    type: string
    desc: string
    dependsOn?: string
    durationMs?: number
  }
}

/** Internal storage record. Not exposed — `toTaskInfo` projects it to
 *  `TaskInfo` for any caller that crosses the boundary (events,
 *  registry methods, the `task_*` tools). Carries everything the
 *  registry needs to drive lifecycle transitions, plus the raw
 *  timestamps `TaskInfo` derives elapsed/duration from. */
interface InternalTask {
  id: string
  callId: string
  call: ToolCallPart
  /** A delivery forwarded by another call (for example task_poll). */
  forwarded?: { call: ToolCallPart; result: ToolResult }
  type: string
  desc: string
  status: TaskStatus
  queuedAt: number
  /** Wallclock at dispatch; unset for tasks that never ran. */
  startedAt?: number
  /** Wallclock at completion; set once status is `done`. */
  finishedAt?: number
  /** Latest detached renderer snapshot, including metadata-only updates. */
  result?: ToolResult
  /** Latest snapshot eligible for model delivery. */
  output?: ToolResult
  /** Pre-hook snapshot last delivered to the model. */
  delivered?: ToolResult
  /** Optional producer for model-facing deliveries, never consulted by renderers. */
  poll?: () => ToolReturn
  /** Retained after final delivery releases the producer and its captured buffers. */
  hasPoll?: boolean
  /** When set, this task is queued behind another and won't start until
   *  the named task transitions to `done`. */
  waitingFor?: string
  controller?: AbortController
  signal?: AbortSignal
  /** Resolves when the task transitions to `done`. Used by the round
   *  race in `run()`. */
  donePromise: Promise<void>
  resolveDone: () => void
  /** When set, the task belongs to an in-flight `run()` round — its
   *  completion does *not* fire `task-done` (the round folds it into the
   *  returned parts instead). Cleared once the round ends. */
  ownerRound?: symbol
  /** Stashed call so a pending task can be restarted once its
   *  dependency completes. */
  pending?: { tool: Tool; call: ToolCallPart; ctx: ToolContext }
}

/**
 * Tool registry + execution machinery + long-running task bookkeeping.
 * One Tasks instance per Agent. Owns the tool list (the agent delegates
 * `agent.tools` to it) and runs every assistant tool batch through
 * `run()`, which:
 *
 *  - validates each call's params,
 *  - dispatches to the named tool (sync results land immediately),
 *  - races async execution against a grace window,
 *  - chains `parallel: false` calls behind their predecessors,
 *  - returns `ToolResultPart[]` 1:1 with the assistant's calls,
 *    surfacing partial results / placeholders for anything still running
 *    when the grace expires.
 *
 * Completions during a round are folded into the returned parts and do
 * NOT fire `task-done`. Completions afterward fire normally — the agent
 * listens and injects a system message into the next step.
 */
export class Tasks extends Emitter<TasksEvents> {
  readonly #map = new Map<string, InternalTask>()
  graceMs = DEFAULT_GRACE_MS

  #tools: (() => Promise<readonly Tool[]>) | Tool[] = []

  /** Heartbeat interval in ms. When set, fires `heartbeat` events while
   *  at least one task is pending or running. Self-managing: starts on
   *  the first active task, stops when the last one finishes. Set to
   *  `undefined` to disable. */
  #heartbeatMs?: number
  #heartbeatTimer?: ReturnType<typeof setInterval>

  get heartbeatMs(): number | undefined {
    return this.#heartbeatMs
  }
  set heartbeatMs(value: number | undefined) {
    this.#heartbeatMs = value
    this.#syncHeartbeat()
  }

  // ── Public registry surface ─────────────────────────────────────────

  /** Snapshot of every active task (pending or running). */
  running(): readonly TaskInfo[] {
    return [...this.#map.values()].filter((t) => t.status !== "done").map((t) => toTaskInfo(t))
  }

  /** Snapshot of every task that has completed. Drops are by `remove()`
   *  or implicit retention; this list grows unless the caller prunes. */
  finished(): readonly DoneTaskInfo[] {
    return [...this.#map.values()]
      .filter((t): t is InternalTask & { status: "done" } => t.status === "done")
      .map((t) => toTaskInfo(t) as DoneTaskInfo)
  }

  /** Look up a task by id. Useful for `task_stop` / `task_poll`. */
  get(id: string): TaskInfo | undefined {
    const t = this.#map.get(id)
    return t ? toTaskInfo(t) : undefined
  }

  /** Snapshot of every task. Optional sorting puts unfinished tasks first, newest first. */
  info(opts: { sort?: boolean } = {}): readonly TaskInfo[] {
    const tasks = [...this.#map.values()]
    if (opts.sort)
      tasks.sort(
        (a, b) =>
          Number(a.status === "done") - Number(b.status === "done") ||
          (b.finishedAt ?? b.startedAt ?? b.queuedAt) - (a.finishedAt ?? a.startedAt ?? a.queuedAt)
      )
    return tasks.map((task) => toTaskInfo(task))
  }

  async tools(): Promise<readonly Tool[]> {
    return typeof this.#tools === "function" ? this.#tools() : this.#tools
  }

  set $tools(tools: (() => Promise<readonly Tool[]>) | Tool[]) {
    this.#tools = tools
  }

  /** Detached original call identity, including its stable host taskId. */
  getCall(id: string): ToolCallPart | undefined {
    return structuredClone(this.#map.get(id)?.call)
  }

  /** Delivery provenance for a tool forwarding another task's result. */
  getForwardedResult(id: string): { call: ToolCallPart; result: ToolResult } | undefined {
    return structuredClone(this.#map.get(id)?.forwarded)
  }

  /** Non-consuming comparison against the last pre-hook model-delivered snapshot. */
  hasNewResult(id: string): boolean {
    const task = this.#map.get(id)
    return task?.status === "running" && hasNewResult(task)
  }

  /** Return a detached replacement snapshot without altering the task lifecycle. */
  pollOutput(id: string, opts: { requester?: string } = {}): ToolResult & { running: boolean } {
    const task = this.#map.get(id)
    if (!task)
      throw new AiError({ code: "NOT_FOUND", data: { id }, message: `no task with id "${id}"` })
    if (task.status === "done") {
      throw new AiError({
        code: "TASK_DONE",
        data: { id },
        message: `task "${id}" has already completed; its result was injected as a system message`,
      })
    }
    const result = hasNewResult(task)
      ? this.#takeResult(task)
      : { content: "No updates.", partial: true }
    const requester = opts.requester ? this.#map.get(opts.requester) : undefined
    if (requester) {
      requester.forwarded = {
        call: structuredClone(task.call),
        result: structuredClone({ ...result, meta: stampTaskMeta(result.meta, task) }),
      }
    }
    return { ...result, running: true }
  }

  /** Drop a task from the registry — does not abort. Caller is
   *  responsible for `abort()`-ing if the task is still running. */
  remove(id: string): boolean {
    const task = this.#map.get(id)
    if (!task) return false
    this.#map.delete(id)
    void this.emit("task-removed", { task: toTaskInfo(task) })
    return true
  }

  /** Mark a task done with a final result. Fires `task-done` UNLESS the
   *  task is currently owned by an in-flight `run()` round — in that
   *  case the round folds the completion into its returned parts and
   *  the event is suppressed. Starts any pending dependents. */
  done(id: string, result: ToolResult): void {
    const task = this.#map.get(id)
    if (!task || task.status === "done") return
    let snapshot: ToolResult
    try {
      snapshot = structuredClone({ ...result, partial: false })
    } catch (error) {
      snapshot = {
        ...toErrorResult(
          new AiError({
            cause: error,
            code: "INVALID_TOOL_RESULT",
            message: "Tool results and metadata must be structured-cloneable",
          })
        ),
        partial: false,
      }
    }
    task.status = "done"
    task.result = snapshot
    task.output = snapshot
    task.finishedAt = Date.now()
    task.resolveDone()
    void this.emit("task-update", { task: toTaskInfo(task) })
    void this.emit("task-settled", { task: toTaskInfo(task) as DoneTaskInfo })
    if (!task.ownerRound) {
      const response = this.#takeResult(task)
      void this.emit("task-done", { result: response, task: toTaskInfo(task) as DoneTaskInfo })
    }
    this.#startReadyDependents(id, snapshot)
    this.#syncHeartbeat()
  }

  /** Abort a running task's signal;
   *  pending tasks transition straight to `done` with a cancelled
   *  result. Idempotent. */
  abort(id: string, reason = "aborted by request"): void {
    const task = this.#map.get(id)
    if (!task || task.status === "done") return
    task.controller?.abort(new DOMException(reason, "AbortError"))
    if (task.status === "pending") {
      this.done(id, toErrorResult(new AiError({ code: "TASK_ABORTED", message: reason })))
    }
    // Running tasks settle through their existing completion handlers.
    // We could force a synchronous "done" here, but
    // letting the tool's natural completion path run keeps the
    // final snapshot accurate (output that arrived before abort lands).
  }

  /** Abort every active task. Used on agent dispose. Awaits each
   *  task's `donePromise` so the registry is fully drained before
   *  resolving — so callers can rely on no pending I/O after `dispose`. */
  async killAll(): Promise<void> {
    const active = [...this.#map.values()].filter((t) => t.status !== "done")
    for (const t of active) {
      t.controller?.abort(new DOMException("Agent disposed", "AbortError"))
      if (t.status === "pending") {
        this.done(
          t.id,
          toErrorResult(new AiError({ code: "TASK_ABORTED", message: "agent disposed" }))
        )
      }
    }
    await Promise.all(active.map((t) => t.donePromise.catch(() => undefined)))
    this.#syncHeartbeat()
  }

  /** Drain active work and discard task history when switching sessions. */
  async reset(): Promise<void> {
    await this.killAll()
    for (const id of this.#map.keys()) this.remove(id)
  }

  /** Start or stop the heartbeat timer based on whether any task is
   *  active and whether `heartbeatMs` is configured. Idempotent — called
   *  after every state transition (`add` / `done` / `killAll`). The
   *  timer is `unref`'d so it never holds the process open. */
  #syncHeartbeat(): void {
    const hasActive = [...this.#map.values()].some((t) => t.status !== "done")
    const want = hasActive && this.#heartbeatMs !== undefined
    if (want && !this.#heartbeatTimer) {
      this.#heartbeatTimer = setInterval(() => {
        void this.emit("heartbeat", { running: this.info().filter((t) => t.status !== "done") })
      }, this.#heartbeatMs)
      this.#heartbeatTimer.unref()
    } else if (!want && this.#heartbeatTimer) {
      clearInterval(this.#heartbeatTimer)
      this.#heartbeatTimer = undefined
    }
  }

  // ── Batch execution ─────────────────────────────────────────────────

  /**
   * Execute a batch of assistant tool calls. Returns ToolResultPart[]
   * mapped 1:1 with `calls`. Sync completions land in the result array
   * immediately; long-running ones return a placeholder and the eventual
   * completion fires `task-done` post-round (the agent injects a system
   * message in response).
   *
   * The `messages` snapshot is what tools see on `ctx.messages` — pass
   * the conversation up to (and including) the assistant message that
   * produced these calls, so freshness checks can scan back through
   * prior tool results.
   */
  async run(
    calls: readonly ToolCallPart[],
    ctx: ToolContext,
    opts: { onResult?: (call: ToolCallPart, result: ToolResultPart, idx: number) => void } = {}
  ): Promise<ToolResultPart[]> {
    const ids = new Set(this.#map.keys())
    for (const call of calls) {
      if (call.taskId && ids.has(call.taskId))
        throw new AiError({
          code: "DUPLICATE_TASK",
          message: `task "${call.taskId}" already exists`,
        })
      if (call.taskId) ids.add(call.taskId)
    }
    const round = Symbol("round")
    const tasks: InternalTask[] = []
    let chainHead: string | undefined

    const tools = await this.tools()
    const parallel = calls.every((c) => tools.find((t) => t.name === c.name)?.parallel ?? false)

    for (const call of calls) {
      if (call.aborted !== undefined && call.aborted !== false) {
        const result = toErrorResult(
          new AiError({
            code: "TOOL_CALL_ABORTED",
            message: typeof call.aborted === "string" ? call.aborted : "Tool call aborted",
          })
        )
        tasks.push(this.#startSyncResult(call, result, round))
        continue
      }
      const tool = tools.find((t) => t.name === call.name)
      if (!tool) {
        tasks.push(this.#startSyncResult(call, unknownToolResult(call.name), round))
        continue
      }

      if (chainHead) {
        // Queue behind the chain head — won't start until that finishes.
        tasks.push(
          this.#registerPending({ call, ctxBase: ctx, round, tool, waitingFor: chainHead })
        )
        chainHead = tasks[tasks.length - 1].id
        continue
      }

      // Validation and permission prompts finish before execution lifecycle events.
      // oxlint-disable-next-line no-await-in-loop
      const prepared = await this.#preflight(tool, call, ctx)
      if ("error" in prepared) {
        tasks.push(this.#startSyncResult(call, prepared.error, round))
        continue
      }

      const task = this.#start({ call, ctxBase: ctx, params: prepared.params, round, tool })
      tasks.push(task)
      // If this call promoted to a long-running task and `parallel: false`,
      // subsequent serial calls chain behind it.
      if (task.status === "running" && !parallel) chainHead = task.id
    }

    const parts: ToolResultPart[] = []

    const resultPart = (idx: number): ToolResultPart => {
      if (parts[idx]) return parts[idx]
      const task = tasks[idx]
      if (task.status !== "done") task.ownerRound = undefined
      const call = calls[idx]
      const part = this.#buildPart(call, task)
      parts[idx] = part
      return part
    }

    let onResult = opts.onResult

    // Race: every task done, OR grace expires, OR ctx.signal aborts.
    const allDone = Promise.all(
      tasks.map(async (t, ti) => {
        await t.donePromise
        onResult?.(calls[ti], resultPart(ti), ti)
      })
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const grace = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.graceMs).unref()
    })
    const aborted = new Promise<void>((resolve) => {
      if (ctx.signal?.aborted) resolve()
      else if (ctx.signal) {
        onAbort = resolve
        ctx.signal.addEventListener("abort", onAbort, { once: true })
      }
    })
    try {
      await Promise.race([allDone, grace, aborted])
    } finally {
      onResult = undefined
      clearTimeout(timer)
      if (onAbort) ctx.signal?.removeEventListener("abort", onAbort)
    }

    // Release ownership on still-active tasks BEFORE building the result
    // array, so the post-round listener sees them as free-floating if
    // they happen to settle in the same tick.
    return tasks.map((_, i) => resultPart(i))
  }

  // ── Internals ──────────────────────────────────────────────────────

  /** Build a "done" task synchronously from a precomputed result.
   *  Used for unknown-tool errors and validation failures. */
  #startSyncResult(call: ToolCallPart, result: ToolResult, round: symbol): InternalTask {
    // oxlint-disable-next-line sort-keys -- semantic field order
    const task = this.#allocate({
      id: call.taskId ?? uuidv7(),
      call,
      callId: call.id,
      type: call.name,
      desc: call.name,
      round,
    })
    task.status = "done"
    task.result = structuredClone({ ...result, partial: false })
    task.output = task.result
    task.finishedAt = task.queuedAt
    task.resolveDone()
    void this.emit("task-update", { task: toTaskInfo(task) })
    return task
  }

  /** Allocate an internal task record, register it, and emit `task-added`. */
  #allocate(opts: {
    id: string
    callId: string
    call: ToolCallPart
    type: string
    desc: string
    waitingFor?: string
    round: symbol
  }): InternalTask {
    let resolveDone!: () => void
    const donePromise = new Promise<void>((r) => {
      resolveDone = r
    })
    const task: InternalTask = {
      call: structuredClone({ ...opts.call, taskId: opts.id }),
      callId: opts.callId,
      desc: opts.desc,
      donePromise,
      id: opts.id,
      ownerRound: opts.round,
      queuedAt: Date.now(),
      resolveDone,
      status: "pending",
      type: opts.type,
      waitingFor: opts.waitingFor,
    }
    this.#map.set(task.id, task)
    void this.emit("task-added", { task: toTaskInfo(task) })
    this.#syncHeartbeat()
    return task
  }

  /** Register a pending task (chained behind `dependsOn`). Does not
   *  invoke the tool — that happens once the dependency completes. */
  #registerPending(opts: {
    call: ToolCallPart
    tool: Tool
    ctxBase: ToolContext
    waitingFor: string
    round: symbol
  }): InternalTask {
    // oxlint-disable-next-line sort-keys -- semantic field order
    const task = this.#allocate({
      id: opts.call.taskId ?? uuidv7(),
      call: opts.call,
      callId: opts.call.id,
      type: opts.tool.name,
      desc: descOfCall(opts.call),
      waitingFor: opts.waitingFor,
      round: opts.round,
    })
    task.pending = { call: opts.call, ctx: opts.ctxBase, tool: opts.tool }
    return task
  }

  /** Start a tool call. Allocates a task record, validates params,
   *  invokes `tool.call`, and wires completion
   *  back to `done()`. Returns the task in its post-launch state
   *  (`done` for sync failures or already-resolved sync calls,
   *  `running` for everything else). */
  #start(opts: {
    call: ToolCallPart
    tool: Tool
    ctxBase: ToolContext
    params: unknown
    round: symbol
  }): InternalTask {
    // oxlint-disable-next-line sort-keys -- semantic field order
    const task = this.#allocate({
      id: opts.call.taskId ?? uuidv7(),
      call: opts.call,
      callId: opts.call.id,
      type: opts.tool.name,
      desc: descOfCall(opts.call),
      round: opts.round,
    })
    this.#dispatch(task, opts.tool, opts.ctxBase, opts.params)
    return task
  }

  /** Run schema validation and semantic/tool permission checks before a
   *  public task is allocated. Returns a formatted tool error when the
   *  call should short-circuit, otherwise undefined. */
  async #preflight(
    tool: Tool,
    call: ToolCallPart,
    ctxBase: ToolContext
  ): Promise<{ params: unknown } | { error: ToolResult }> {
    const ctx: ToolContext = { ...ctxBase, name: tool.name, tasks: this }
    let params: unknown
    try {
      params = await tool.validator.validateParams(call.params)
      await tool.preflight?.(params, ctx)
      return { params }
    } catch (error) {
      return { error: toErrorResult(error) }
    }
  }

  /** Validate / call / wire up completion for an existing task record.
   *  Used both for fresh tasks (`#start`) and pending-becoming-ready
   *  (`#startReadyDependents`). The task's id and registry entry are
   *  reused so identifiers stay stable across the pending → running
   *  transition.
   *
   *  Delegates validation/call/error normalization to `runTool`. The task's status
   *  is flipped to `running` synchronously — the round loop reads it
   *  right after `#start` returns to decide chain heads, and we want
   *  that read to see the post-launch state, not the allocation default.
   *  The async return or failure transitions it to `done`. */
  #dispatch(task: InternalTask, tool: Tool, ctxBase: ToolContext, params: unknown): void {
    if (task.status === "done") return
    const controller = new AbortController()
    task.controller = controller
    const signal = ctxBase.signal
      ? AbortSignal.any([ctxBase.signal, controller.signal])
      : controller.signal
    task.signal = signal
    const ctx: ToolContext = { ...ctxBase, signal, taskId: task.id, tasks: this }
    task.status = "running"
    if (signal.aborted) {
      this.done(task.id, abortedResult(signal))
      return
    }

    task.startedAt = Date.now()
    void this.emit("task-update", { task: toTaskInfo(task) })
    void this.emit("task-start", {
      task: toTaskInfo(task) as Extract<TaskInfo, { status: "running" }>,
    })
    ctx.update = (update) => this.#update(task, update)
    ctx.onPoll = (produce) => {
      if (task.status === "running" && this.#map.get(task.id) === task) {
        task.poll = produce
        task.hasPoll = true
      }
    }
    if (ctx.signal?.aborted) {
      this.done(task.id, abortedResult(signal))
      return
    }
    void runTool(tool, params, ctx, { preflight: false, validated: true }).then(
      (result) => {
        if (this.#map.get(task.id) === task) this.done(task.id, result)
      },
      (error: unknown) => {
        if (this.#map.get(task.id) === task) this.done(task.id, toErrorResult(error))
      }
    )
  }

  #update(task: InternalTask, update: ToolUpdate): void {
    if (task.status !== "running" || this.#map.get(task.id) !== task) return
    const result = structuredClone({ ...toToolResult(update), partial: true })
    task.result = result
    if (
      typeof update === "string" ||
      Array.isArray(update) ||
      update.content !== undefined ||
      update.result !== undefined ||
      update.error !== undefined
    ) {
      task.output = result
    }
    void this.emit("task-update", { task: toTaskInfo(task) })
    void this.emit("task-progress", {
      task: toTaskInfo(task) as Extract<TaskInfo, { status: "running" }> & { result: ToolResult },
    })
  }

  /** Consume only at a model delivery boundary; compare canonical revisions, not projections. */
  #takeResult(task: InternalTask): ToolResult {
    try {
      // A delivery projection must not hide an execution failure.
      let result = task.output ?? { content: "", partial: task.status !== "done" }
      if (task.status === "done" && task.result?.isError) result = task.result
      else if (task.poll) result = { ...toToolResult(task.poll()), partial: task.status !== "done" }
      const snapshot = structuredClone(result)
      task.delivered = structuredClone(task.output)
      return snapshot
    } catch (error) {
      return { ...toErrorResult(error), partial: task.status !== "done" }
    } finally {
      if (task.status === "done") task.poll = undefined
    }
  }

  /** Walk pending tasks; start any whose `dependsOn` just completed.
   *  If the dependency failed, propagate cancellation: dependents land
   *  in `done` with an `UPSTREAM_FAILED` result. */
  #startReadyDependents(completedId: string, completedResult: ToolResult): void {
    for (const t of this.#map.values()) {
      if (t.status !== "pending" || t.waitingFor !== completedId) continue
      if (completedResult.isError || this.#map.get(completedId)?.signal?.aborted) {
        // Skip dependent — its predecessor failed.
        this.done(
          t.id,
          toErrorResult(
            new AiError({
              code: "UPSTREAM_FAILED",
              data: { dependsOn: completedId },
              message: `skipped: upstream task ${completedId} failed`,
            })
          )
        )
        continue
      }
      void this.#startPending(t)
    }
  }

  async #startPending(task: InternalTask): Promise<void> {
    const pending = task.pending
    if (!pending) return
    const prepared = await this.#preflight(pending.tool, pending.call, pending.ctx)
    if ("error" in prepared) {
      this.done(task.id, prepared.error)
      return
    }

    // Starting a dependent doesn't end its round. Only run() releases
    // ownership when it returns a placeholder rather than a final result.
    task.pending = undefined
    task.waitingFor = undefined
    this.#dispatch(task, pending.tool, pending.ctx, prepared.params)
  }

  /** Build a `ToolResultPart` for a task at round-end. Done tasks pass
   *  through their captured result; still-running tasks get a snapshot
   *  from the latest model-eligible update plus a placeholder note. */
  #buildPart(call: ToolCallPart, task: InternalTask): ToolResultPart {
    if (task.status === "done" && task.result) {
      const result = this.#takeResult(task)
      return {
        content: result.content,
        error: result.error,
        id: call.id,
        isError: result.isError,
        meta: stampTaskMeta(result.meta, task),
        name: call.name,
        partial: false,
        result: result.result,
        taskId: task.id,
        type: "tool-result",
      }
    }

    // Pending: never started, will run when its dependency completes.
    // Placeholder uses the standard TaskInfo shape so it's parseable
    // the same way as task_list / heartbeat entries.
    if (task.status === "pending") {
      return {
        content: [{ data: toTaskInfo(task), tag: "task", type: "meta" }],
        id: call.id,
        isError: false,
        meta: stampTaskMeta(undefined, task),
        name: call.name,
        partial: true,
        taskId: task.id,
        type: "tool-result",
      }
    }

    // Running: capture the latest model-eligible snapshot
    // and append a `<task>` MetaPart with an explicit "still running"
    // hint. Without the hint, models tend to treat partial output as a
    // final answer and respond prematurely; with it they see the state
    // structurally and know the final result will arrive as a later
    // system message. Tagged `<task>` for symmetry with the pending /
    // task_list / heartbeat / task-done entries — same shape everywhere
    // a task surfaces.
    const snap = this.#takeResult(task)
    const baseContent = partialContentFrom(snap)
    const trailer: MetaPart = {
      content:
        "Task is still running. Partial output above. The final result " +
        "will arrive as a system message when the task completes; you " +
        "do not need to poll. Continue with other work or wait.",
      data: {
        ...toTaskInfo(task, false),
      },
      tag: "task",
      type: "meta",
    }
    const parts: ContentPart[] = []
    if (typeof baseContent === "string") {
      if (baseContent !== "") parts.push({ text: baseContent, type: "text" })
    } else {
      parts.push(...baseContent)
    }
    parts.push(trailer)
    return {
      content: parts,
      id: call.id,
      isError: false,
      meta: stampTaskMeta(snap.meta, task),
      name: call.name,
      partial: true,
      result: snap.result,
      taskId: task.id,
      type: "tool-result",
    }
  }
}

/** Stamp `meta.task` with the current task state. Preserves any
 *  tool-attached `meta` fields. Used both on done results (so the
 *  model can correlate completion to the original call) and on
 *  partial / pending placeholders. */
function stampTaskMeta(
  base: ToolResult["meta"] | undefined,
  task: InternalTask
): ToolResult["meta"] & TaskMeta {
  return {
    ...base,
    task: {
      dependsOn: task.waitingFor,
      desc: task.desc,
      durationMs:
        task.finishedAt !== undefined && task.startedAt !== undefined
          ? task.finishedAt - task.startedAt
          : undefined,
      id: task.id,
      status: task.status,
      type: task.type,
    },
  }
}

/** Build the "running" placeholder content from a detached snapshot.
 *  Empty string when there's nothing yet to show; copies the parts
 *  array so downstream mutation of the result message can't reach back
 *  into task-owned state. */
function partialContentFrom(
  snap: { content: ToolResult["content"] } | undefined
): ToolResultPart["content"] {
  if (!snap) return ""
  if (typeof snap.content === "string") return snap.content
  return [...snap.content]
}

/** Best-effort human-readable label for a tool call. Reads a
 *  `description` field from params if the tool defined one (bash does);
 *  otherwise falls back to the tool name. Kept short so log lines stay
 *  scannable. */
function descOfCall(call: ToolCallPart): string {
  const params = call.params as { description?: unknown } | null | undefined
  if (params && typeof params === "object" && typeof params.description === "string") {
    return params.description
  }
  return call.name
}

function abortedResult(signal: AbortSignal): ToolResult {
  const reason = signal.reason
  const message = reason === undefined ? "task cancelled" : toError(reason).message
  return toErrorResult(new AiError({ cause: reason, code: "TASK_ABORTED", message }))
}

/** Synthesize the tool-result payload returned when the model calls a
 *  tool that wasn't registered for this turn. Same shape the previous
 *  `unknownToolResult` helper produced; inlined here to keep `tasks.ts`
 *  self-contained. */
function unknownToolResult(name: string): ToolResult {
  const err = new AiError({
    code: "UNKNOWN_TOOL",
    message: `no tool named "${name}" is registered for this turn`,
  })
  return toErrorResult(err)
}

/** Render an array of `TaskInfo` as a `<tasks>` MetaPart for the model
 *  (heartbeat pulses and `task_list`). Each task lands as one line of
 *  JSON. The `result` field on done tasks is stripped — listing should
 *  give an inventory, not historical output (the result was already
 *  injected as a system message at task-done time, and re-shipping it
 *  on every heartbeat / list call would be a token bomb). */
export function taskInfoPart(info: readonly TaskInfo[]): MetaPart {
  if (info.length === 0) return { data: "no active tasks", tag: "tasks", type: "meta" }
  const data = info.map((t) => safeStringify(t, omitResult)).join("\n")
  return { data, tag: "tasks", type: "meta" }
}

/** JSON.stringify replacer that drops the `result` field. Used by
 *  `taskInfoPart` to keep listing payloads bounded. */
function omitResult(key: string, value: unknown): unknown {
  return key === "result" ? undefined : value
}

function hasNewResult(task: InternalTask): boolean {
  return task.output !== undefined && !isDeepStrictEqual(task.output, task.delivered)
}

function toTaskInfo(task: InternalTask, includeResult = true): TaskInfo {
  const { id, callId, status, type, desc } = task
  const end = task.finishedAt ?? Date.now()
  const elapsedMs = end - task.queuedAt
  if (status === "running") {
    return {
      callId,
      desc,
      durationMs: end - task.startedAt!,
      elapsedMs,
      hasNewResult: hasNewResult(task),
      hasPoll: task.hasPoll,
      id,
      result: includeResult ? structuredClone(task.result) : undefined,
      status,
      type,
    }
  }
  if (status === "pending") {
    return { callId, desc, elapsedMs, id, status, type, waitingFor: task.waitingFor ?? "" }
  }
  // status === "done" — `result` is set by `done()` before status flips,
  // so the `?? toErrorResult(...)` is just a defensive fallback for
  // a malformed record (shouldn't happen in practice).
  return {
    callId,
    desc,
    durationMs: task.startedAt === undefined ? undefined : end - task.startedAt,
    elapsedMs,
    hasPoll: task.hasPoll,
    id,
    result:
      structuredClone(task.result) ??
      toErrorResult(
        new AiError({
          code: "INTERNAL",
          message: `task "${task.id}" completed without a result`,
        })
      ),
    status,
    type,
  }
}

/** Format a finished task as the parts of a system inject. Layout:
 *
 *    <task>{id, type, desc, status: "done", elapsedMs, durationMs}</task>
 *    {result body}
 *
 *  The header is the standard `TaskInfo`-shaped JSON so consumers
 *  (model, TUI) can parse it the same way they parse `task_list` and
 *  heartbeat output — same shape everywhere a task surfaces.
 *
 *  The body comes straight from `result.content`. For errors, that
 *  already includes the `<error>{code, message, ...}</error>` MetaPart
 *  + the formatted `❌ CODE: message` block (baked in by
 *  `toErrorResult`), so this function doesn't need to special-case
 *  errors — the structured tag and human body ride along with the
 *  result content for any tool failure, anywhere.
 *
 *  Preserve attachments as content parts so provider adapters can deliver
 *  them through their supported multimodal message format. */
function formatTaskCompletion(task: DoneTaskInfo, result: ToolResult): ContentPart[] {
  const { result: _canonical, ...header } = task
  const parts: ContentPart[] = [
    { data: header, tag: "task", type: "meta" },
    ...toParts(result.content),
  ]
  return parts.filter((p) => !(p.type === "text" && p.text === ""))
}

/** Build an `inject`-ready system message for a finished task. */
export function taskCompletionMessage(
  task: DoneTaskInfo,
  result: ToolResult = task.result
): Message<"system"> {
  return {
    content: formatTaskCompletion(task, result),
    kind: "task",
    meta: { taskId: task.id },
    role: "system",
  }
}
