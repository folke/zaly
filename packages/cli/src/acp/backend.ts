import type { AgentStatus, AgentStop, AgentStopKind, TokenUsage } from "@zaly/agent"
import type {
  Message,
  Model,
  ReasoningEffort,
  StreamEvent,
  ToolCallPart,
  ToolResult,
} from "@zaly/ai"
import type { Logger } from "@zaly/shared/logger"
import type { AgentState, PlanEntry, PlanEntryStatus } from "../core/types.ts"
import type { AcpBrokerConnectOptions } from "./broker.ts"
import type { AcpElicitationHandler, AcpPermissionHandler } from "./client.ts"
import type { TrackedToolCall } from "./mapper.ts"
import type { AcpBridgeToolName } from "./mcp-server.ts"
import type {
  AcpAvailableCommand,
  AcpConfigOption,
  AcpHttpMcpServer,
  AcpInitializeResult,
  AcpModeEntry,
  AcpModelEntry,
  AcpRequestPermissionParams,
  AcpRequestPermissionResult,
  AcpResolvedAgent,
  AcpSessionState,
  AcpSessionSummary,
  AcpSessionUpdate,
  AcpToolCallUpdate,
} from "./types.ts"

import { uuidv7 } from "@zaly/agent"
import { Emitter, formatNumber, normPath, prettyPath, toError } from "@zaly/shared"
import { canUseAcpBroker } from "./broker.ts"
import { AcpClient } from "./client.ts"
import { formatElicitationSummary } from "./elicitation.ts"
import {
  AcpTokenUsage,
  hasExplicitToolOutput,
  mapToolCallUpdate,
  messagesToAcpPrompt,
} from "./mapper.ts"
import { AcpMcpServer, buildAgySystemPromptAppend, resolveAcpBridgeTools } from "./mcp-server.ts"
import {
  AcpStateFile,
  defaultAcpStatePath,
  defaultRexRestoreDir,
  isQuotaRpcError,
  supportsQuotaResumeAgent,
  triggerQuotaResumeService,
} from "./state-file.ts"

export type AcpSelectChoice = {
  description?: string
  id: string
  name: string
}

export const SIDE_BRANCH_SYSTEM_HINT = [
  "This is a side-branch Q&A conversation forked from the user's main thread.",
  "You may answer questions and run read-only lookups or inspection when helpful, but do NOT modify files, create or delete files, commit/push changes, or run mutating/destructive commands that could conflict with the main thread.",
  "Keep answers clear and focused on the user's follow-up questions.",
].join(" ")

export type AcpBranchStatus = "idle" | "running-tools" | "streaming"

/**
 * How long work the agent runs on its own may stay quiet before the status
 * settles back to idle.
 */
export const OUT_OF_TURN_SETTLE_MS = 1500

/**
 * How long a tool call the agent started on its own may stay silent before it
 * stops holding the status busy. Longer than any foreground tool timeout, so a
 * real run is not cut short, yet a call that never reports its end (an
 * interrupted compaction keeps its `in_progress` tool call) cannot pin the
 * status forever.
 */
export const OUT_OF_TURN_TOOL_CAP_MS = 15 * 60_000

/**
 * How long a model turn the agent started on its own may stay quiet, with no
 * tool call pending, before it is settled without the result that ends it.
 */
export const OUT_OF_TURN_TURN_CAP_MS = 5 * 60_000

/**
 * Timer for work the agent starts outside any prompt we sent: the adapter's
 * idle `/compact`, or the follow-up after a background task ends. A prompt
 * response is what normally returns the status to idle, and ACP v1 sends none
 * for such work, so its status is settled once the updates stop instead.
 */
class OutOfTurnSettle {
  #timer?: ReturnType<typeof setTimeout>

  arm(onSettle: () => void, delayMs: number): void {
    this.cancel()
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      onSettle()
    }, delayMs)
    this.#timer.unref()
  }

  cancel(): void {
    if (this.#timer === undefined) return
    clearTimeout(this.#timer)
    this.#timer = undefined
  }
}

/**
 * Whether the tool call is claude-agent-acp reporting a compaction. One that
 * runs while idle is not part of a model turn, so no result follows it.
 */
function isCompactionToolCall(update: AcpToolCallUpdate): boolean {
  const claudeCode = update._meta?.claudeCode
  return (
    typeof claudeCode === "object" &&
    claudeCode !== null &&
    (claudeCode as { toolName?: unknown }).toolName === "compact"
  )
}

function hasPendingTool(tools: ReadonlyMap<string, TrackedToolCall>): boolean {
  for (const tracked of tools.values()) {
    if (!tracked.completed) return true
  }
  return false
}

export type AcpBranchToolEvent = {
  call: ToolCallPart
  result?: ToolResult
  status: "done" | "error" | "running"
  title: string
}

export type AcpBranchEvents = {
  "reasoning-delta": { delta: string }
  status: { status: AcpBranchStatus }
  "step-end": Record<string, never>
  stop: AgentStop & { status: AcpBranchStatus }
  "text-delta": { delta: string }
  tool: AcpBranchToolEvent
}

export type AcpCreateBranchOptions = {
  /** Excerpt from the main thread injected only when the agent lacks `session/fork`. */
  fallbackContext?: string
  /** Reasoning level for the branch only; the parent session keeps its own. */
  reasoning?: string
  /** Override the read-only side-branch instruction sent on the first turn. */
  systemHint?: string
}

const MUTATING_PERMISSION_KINDS = new Set(["delete", "edit", "move", "patch", "write"])
const MUTATING_PERMISSION_TITLE_RE =
  /(?:^|[\s/._:-])(?:apply_patch|create_file|delete|edit|move|patch|remove|rename|write)(?:$|[\s/._:-])/i

/**
 * Detect ACP permission requests that would mutate workspace files so
 * read-only side branches never collide with an in-progress main thread.
 */
export function isMutatingAcpPermissionRequest(req: AcpRequestPermissionParams): boolean {
  const kind = req.toolCall?.kind?.trim().toLowerCase()
  if (kind && MUTATING_PERMISSION_KINDS.has(kind)) return true
  const title = req.toolCall?.title?.trim()
  if (title && MUTATING_PERMISSION_TITLE_RE.test(title)) return true
  return false
}

function rejectPermissionResult(req: AcpRequestPermissionParams): AcpRequestPermissionResult {
  const rejectOpt =
    req.options.find((o) => o.kind === "reject_once") ??
    req.options.find((o) => o.kind === "reject_always")
  if (rejectOpt) {
    return { outcome: { optionId: rejectOpt.optionId, outcome: "selected" } }
  }
  return { outcome: { outcome: "cancelled" } }
}

/**
 * Independent multi-turn side-branch session hosted over the parent
 * `AcpBackend`'s existing stdio ACP connection. Updates, cancellation,
 * and closing stay strictly scoped to `this.sessionId` so the parent
 * session is never interrupted or polluted.
 */
export class AcpBranchSession extends Emitter<AcpBranchEvents> {
  readonly sessionId: string
  readonly forked: boolean
  readonly #client: AcpClient
  readonly #onClose: () => void
  readonly #systemHint: string
  readonly #fallbackContext?: string
  #status: AcpBranchStatus = "idle"
  #sentTurns = 0
  #tools = new Map<string, TrackedToolCall>()
  #lastReplyText = ""
  #closed = false
  #inFlight?: Promise<string>
  #outOfTurn = new OutOfTurnSettle()
  readonly #settleMs: number

  constructor(opts: {
    client: AcpClient
    fallbackContext?: string
    forked: boolean
    onClose: () => void
    sessionId: string
    settleMs?: number
    systemHint?: string
  }) {
    super()
    this.sessionId = opts.sessionId
    this.forked = opts.forked
    this.#client = opts.client
    this.#onClose = opts.onClose
    this.#systemHint = opts.systemHint ?? SIDE_BRANCH_SYSTEM_HINT
    this.#settleMs = opts.settleMs ?? OUT_OF_TURN_SETTLE_MS
    const trimmedFallback = opts.fallbackContext?.trim()
    this.#fallbackContext =
      trimmedFallback && trimmedFallback.length > 0 ? trimmedFallback : undefined
  }

  get status(): AcpBranchStatus {
    return this.#status
  }

  get closed(): boolean {
    return this.#closed
  }

  get busy(): boolean {
    return this.#status !== "idle"
  }

  get lastReplyText(): string {
    return this.#lastReplyText
  }

  #setStatus(status: AcpBranchStatus): void {
    if (this.#status === status) return
    this.#status = status
    void this.emit("status", { status })
  }

  #buildWirePrompt(text: string): string {
    if (this.#sentTurns > 0) return text
    const ctxParts = [this.#systemHint]
    if (!this.forked && this.#fallbackContext) {
      ctxParts.push(`Context from the main conversation:\n${this.#fallbackContext}`)
    }
    return `<side_branch_context>\n${ctxParts.join("\n\n")}\n</side_branch_context>\n\n${text}`
  }

  async prompt(text: string): Promise<string> {
    if (this.#closed) throw new Error("Side-branch session is closed")
    const trimmed = text.trim()
    if (!trimmed) return ""

    const wireText = this.#buildWirePrompt(trimmed)
    this.#sentTurns += 1
    this.#lastReplyText = ""
    this.#tools.clear()
    this.#outOfTurn.cancel()
    this.#setStatus("streaming")

    const run = (async () => {
      try {
        const res = await this.#client.prompt({
          prompt: [{ text: wireText, type: "text" }],
          sessionId: this.sessionId,
        })
        const kind: AgentStopKind = res.stopReason === "cancelled" ? "aborted" : "natural"
        const stop: AgentStop = { kind, reason: res.stopReason }
        this.#tools.clear()
        void this.emit("step-end", {})
        this.#setStatus("idle")
        void this.emit("stop", { ...stop, status: this.#status })
        return this.#lastReplyText.trim()
      } catch (error) {
        const err = toError(error)
        const stop: AgentStop = { error: err, kind: "error", reason: err.message }
        this.#tools.clear()
        void this.emit("step-end", {})
        this.#setStatus("idle")
        void this.emit("stop", { ...stop, status: this.#status })
        throw err
      } finally {
        this.#inFlight = undefined
      }
    })()

    this.#inFlight = run
    return run
  }

  stop(): void {
    if (this.#closed || !this.#inFlight) return
    this.#client.cancel(this.sessionId)
  }

  /**
   * Status change driven by a `session/update`. Outside a prompt of ours no
   * response will end the work, so it is settled once the updates stop.
   */
  #noteActivity(status?: AcpBranchStatus): void {
    if (status) this.#setStatus(status)
    if (!this.#inFlight) this.#outOfTurn.arm(() => this.#settleOutOfTurn(), this.#settleMs)
  }

  #settleOutOfTurn(force = false): void {
    if (this.#closed || this.#inFlight) return
    if (!force && hasPendingTool(this.#tools)) {
      this.#outOfTurn.arm(() => this.#settleOutOfTurn(true), OUT_OF_TURN_TOOL_CAP_MS)
      return
    }
    this.#tools.clear()
    void this.emit("step-end", {})
    this.#setStatus("idle")
  }

  /** @internal Route a `session/update` notification scoped to this branch session. */
  handleUpdate(update: AcpSessionUpdate): void {
    if (this.#closed) return
    switch (update.sessionUpdate) {
      case "agent_thought_chunk": {
        const block = update.content
        if (block.type === "text" && block.text) {
          this.#noteActivity("streaming")
          void this.emit("reasoning-delta", { delta: block.text })
        }
        return
      }
      case "agent_message_chunk": {
        const block = update.content
        if (block.type === "text" && block.text) {
          this.#noteActivity("streaming")
          this.#lastReplyText += block.text
          void this.emit("text-delta", { delta: block.text })
        }
        return
      }
      case "tool_call":
      case "tool_call_update": {
        const existing = this.#tools.get(update.toolCallId)
        const { result, tracked } = mapToolCallUpdate(update, existing)
        this.#tools.set(tracked.id, tracked)
        this.#noteActivity(tracked.completed ? undefined : "running-tools")
        const rawTitle = update.title?.trim()
        const title = rawTitle && rawTitle.length > 0 ? rawTitle : tracked.call.name
        let status: AcpBranchToolEvent["status"] = "running"
        if (result) status = result.isError ? "error" : "done"
        void this.emit("tool", {
          call: tracked.call,
          ...(result ? { result } : {}),
          status,
          title,
        })
        return
      }
      default: {
        return
      }
    }
  }

  /** @internal Notify this branch when the underlying ACP process exits unexpectedly. */
  handleProcessExit(error: Error): void {
    if (this.#closed) return
    this.#outOfTurn.cancel()
    this.#tools.clear()
    this.#setStatus("idle")
    void this.emit("stop", { error, kind: "error", reason: error.message, status: this.#status })
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    this.#outOfTurn.cancel()
    this.#onClose()
    if (!this.#client.closed) {
      await Promise.race([
        this.#client.closeSession(this.sessionId).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 400)),
      ])
    }
  }
}

export type AcpBackendEvents = {
  commands: { commands: readonly AcpAvailableCommand[] }
  message: { message: Message }
  pending: { messages: Message[] }
  "pending-discard": { messages: Message[] }
  "session-reset": Record<string, never>
  state: Record<string, never>
  status: { status: AgentStatus }
  "step-end": Record<string, never>
  stop: AgentStop & { status: AgentStatus }
  "stream-event": { event: StreamEvent }
  "tool-calls": { calls: ToolCallPart[]; replay?: boolean }
  "tool-result": { call: ToolCallPart; result: ToolResult }
}

export type AcpBackendOptions = {
  agent: AcpResolvedAgent
  /** Reuse a shared local ACP broker when eligible (defaults to automatic for `agy`). */
  broker?: boolean | Partial<AcpBrokerConnectOptions>
  cwd: string
  env?: NodeJS.ProcessEnv
  /** Opt-in remote MCP servers forwarded to the ACP agent (empty by default so ACP agents don't get duplicates). */
  extraMcpServers?: readonly AcpHttpMcpServer[]
  /** Optional extra system hint appended to session creation/fork metadata (e.g. side-branch panel). */
  extraSystemHint?: string
  /** Chronological excerpt from a parent thread, injected on the first turn when `session/fork` is unavailable. */
  fallbackContext?: string
  /** Parent ACP session id to fork on startup via `session/fork` (falls back to `session/new` + `fallbackContext`). */
  forkFromSessionId?: string
  logger?: Logger
  mode?: string
  model?: string
  onElicitation?: AcpElicitationHandler
  onPermission?: AcpPermissionHandler
  /**
   * How long work the agent runs outside our prompts may stay quiet before the
   * status settles back to idle (defaults to `OUT_OF_TURN_SETTLE_MS`).
   */
  outOfTurnSettleMs?: number
  /**
   * How long a model turn the agent started on its own may stay quiet, with no
   * tool call pending, before it is settled without its result (defaults to
   * `OUT_OF_TURN_TURN_CAP_MS`).
   */
  outOfTurnTurnCapMs?: number
  /** Enforce read-only permission guard on the primary session (used for external `/btw` panels). */
  readOnly?: boolean
  reasoning?: string
  /** Resume the most recent workspace session on startup when `sessionId` is not explicitly given. */
  resumeLatest?: boolean
  sessionId?: string
  /** Write live PID state JSON (`true` = default path, string = custom path). */
  stateFile?: boolean | string
  /** Directory for Rex reboot restore snapshots (defaults to ~/.local/state/zaly/rex-restore when stateFile === true). */
  restoreDir?: string | false
  /** Built-in Zaly tools bridged to the ACP agent via local HTTP MCP (empty = pure standard agent). */
  tools?: readonly AcpBridgeToolName[]
  /** Trigger `agy-quota-resume` service when quota-stuck inside Rex (default true when stateFile is enabled). */
  triggerQuotaResume?: boolean
  version?: string
}

const VALID_REASONING = new Set<string>(["off", "minimal", "low", "medium", "high", "xhigh", "max"])

function isReasoningEffort(value?: string): value is ReasoningEffort {
  return value !== undefined && VALID_REASONING.has(value)
}

function normalizeTitle(title?: string): string | undefined {
  const trimmed = title?.trim()
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined
}

function normalizePlanStatus(raw: unknown): PlanEntryStatus {
  if (typeof raw !== "string") return "pending"
  switch (raw.trim().toLowerCase()) {
    case "completed":
    case "done": {
      return "completed"
    }
    case "in_progress":
    case "in-progress":
    case "active":
    case "running": {
      return "in_progress"
    }
    case "skipped": {
      return "skipped"
    }
    case "failed":
    case "error": {
      return "failed"
    }
    default: {
      return "pending"
    }
  }
}

function readPlanEntryText(rec: Record<string, unknown>): string {
  if (typeof rec.content === "string") return rec.content
  if (typeof rec.title === "string") return rec.title
  if (typeof rec.text === "string") return rec.text
  return ""
}

export function parseAcpPlanEntries(raw: unknown): PlanEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: PlanEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const content = readPlanEntryText(rec).replace(/\s+/g, " ").trim()
    if (!content) continue
    const rawPriority = typeof rec.priority === "string" ? rec.priority.trim().toLowerCase() : ""
    const priority =
      rawPriority === "high" || rawPriority === "medium" || rawPriority === "low"
        ? rawPriority
        : undefined
    entries.push({
      content,
      ...(priority ? { priority } : {}),
      status: normalizePlanStatus(rec.status),
    })
  }
  return entries
}

/**
 * Long-lived ACP execution backend that drives an external ACP stdio agent
 * (such as `agy acp` or `opencode acp`) and emits UI-ready events for Zaly.
 */
export class AcpBackend extends Emitter<AcpBackendEvents> {
  readonly agent: AcpResolvedAgent
  readonly cwd: string
  readonly #opts: AcpBackendOptions
  #client: AcpClient
  #logger?: Logger
  #initResult?: AcpInitializeResult
  #sessionId = ""
  #sessionTitle?: string
  #plan: PlanEntry[] = []
  #configOptions: AcpConfigOption[] = []
  #models: AcpModelEntry[] = []
  #currentModelId?: string
  #modes: AcpModeEntry[] = []
  #currentModeId?: string
  #availableCommands: AcpAvailableCommand[] = []
  #usage = new AcpTokenUsage()
  #contextLimit?: number
  #status: AgentStatus = "idle"
  #lastStop?: AgentStop
  #tools = new Map<string, TrackedToolCall>()
  #elicitationSummaries = new Map<string, string>()
  #queue: Message[][] = []
  #running?: Promise<AgentStopKind>
  #inFlight = new Map<number, Promise<void>>()
  #nextInFlightId = 1
  #lastReplyText = ""
  #replaying = false
  #suppressReplay = false
  #replayUserBuf = ""
  #bridgeTools: AcpBridgeToolName[] = []
  #extraMcpServers: AcpHttpMcpServer[] = []
  #mcpServer?: AcpMcpServer
  #quotaStuck = false
  #quotaError?: string
  #stateFile?: AcpStateFile
  #branchSessions = new Map<string, AcpBranchSession>()
  #forkedFromParent = false
  #pendingFirstTurnPrefix?: string
  #outOfTurn = new OutOfTurnSettle()
  /** The agent runs a model turn of its own whose result has not arrived yet. */
  #autonomousTurn = false
  /** The agent has marked the end of a model turn with a cost-bearing usage update. */
  #turnResultSeen = false
  #preparePromise?: Promise<void>
  #startPromise?: Promise<void>
  #disposed = false

  constructor(opts: AcpBackendOptions) {
    super()
    this.agent = opts.agent
    this.cwd = opts.cwd
    this.#opts = opts
    this.#logger = opts.logger
    this.#bridgeTools = resolveAcpBridgeTools(opts.tools)
    this.#extraMcpServers = opts.extraMcpServers ? [...opts.extraMcpServers] : []
    if (opts.stateFile === true) {
      const restoreDir =
        opts.restoreDir === false ? undefined : (opts.restoreDir ?? defaultRexRestoreDir())
      this.#stateFile = new AcpStateFile(defaultAcpStatePath(), { restoreDir })
    } else if (typeof opts.stateFile === "string") {
      const restoreDir = typeof opts.restoreDir === "string" ? opts.restoreDir : undefined
      this.#stateFile = new AcpStateFile(opts.stateFile, { restoreDir })
    }
    const baseEnv = opts.env ?? process.env
    const clientEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      ZALY_ACP_AGENT: opts.agent.id,
      ZALY_CLIENT: "1",
    }
    let brokerConfig: AcpBrokerConnectOptions | undefined
    if (opts.broker && typeof opts.broker === "object") {
      brokerConfig = {
        agentId: opts.agent.id,
        command: opts.agent.command,
        env: baseEnv,
        logger: opts.logger,
        ...opts.broker,
      }
    } else if (
      opts.broker !== false &&
      canUseAcpBroker({
        agentEnv: opts.agent.env,
        agentId: opts.agent.id,
        command: opts.agent.command,
        env: baseEnv,
      })
    ) {
      brokerConfig = {
        agentId: opts.agent.id,
        command: opts.agent.command,
        env: baseEnv,
        logger: opts.logger,
      }
    }
    this.#client = new AcpClient({
      broker: brokerConfig,
      command: opts.agent.command,
      cwd: opts.cwd,
      env: clientEnv,
      logger: opts.logger,
      onElicitation: opts.onElicitation ? this.#wrapElicitation(opts.onElicitation) : undefined,
      onPermission: this.#wrapPermission(opts.onPermission),
    })
    this.#client.on("update", ({ sessionId, update }) => {
      const branch = this.#branchSessions.get(sessionId)
      if (branch) {
        branch.handleUpdate(update)
        return
      }
      if (this.#sessionId && sessionId !== this.#sessionId) return
      this.#handleUpdate(update)
    })
    this.#client.on("exit", ({ code, exitSignal }) => {
      if (this.#disposed) return
      this.#discardQueue()
      const err = new Error(
        `ACP agent \`${this.agent.label}\` exited unexpectedly (${exitSignal ?? `code ${code ?? "unknown"}`})`
      )
      for (const branch of this.#branchSessions.values()) {
        branch.handleProcessExit(err)
      }
      this.#branchSessions.clear()
      this.#lastStop = { error: err, kind: "error", reason: err.message }
      this.#outOfTurn.cancel()
      this.#autonomousTurn = false
      this.#setStatus("idle")
      void this.emit("stop", { ...this.#lastStop, status: this.#status })
    })
  }

  static async connect(opts: AcpBackendOptions): Promise<AcpBackend> {
    const backend = new AcpBackend(opts)
    try {
      await backend.start()
      return backend
    } catch (error) {
      await backend.dispose()
      throw error
    }
  }

  /**
   * Connect to the ACP server (via shared broker when eligible, or direct child)
   * and complete the `initialize` handshake. Safe to call ahead of `start()`
   * to overlap connection setup with UI initialization.
   */
  prepare(): Promise<void> {
    return (this.#preparePromise ??= this.#prepare(this.#opts))
  }

  start(): Promise<void> {
    return (this.#startPromise ??= this.#bootstrap(this.#opts))
  }

  get usingBroker(): boolean {
    return this.#client.usingBroker
  }

  set onElicitation(handler: AcpElicitationHandler | undefined) {
    this.#client.onElicitation = handler ? this.#wrapElicitation(handler) : undefined
  }

  set onPermission(handler: AcpPermissionHandler | undefined) {
    this.#client.onPermission = this.#wrapPermission(handler)
  }

  #wrapPermission(handler: AcpPermissionHandler | undefined): AcpPermissionHandler {
    return async (req) => {
      if (
        (this.#opts.readOnly === true || this.#branchSessions.has(req.sessionId)) &&
        isMutatingAcpPermissionRequest(req)
      ) {
        return rejectPermissionResult(req)
      }
      if (!handler) return { outcome: { outcome: "cancelled" } }
      return handler(req)
    }
  }

  #wrapElicitation(handler: AcpElicitationHandler): AcpElicitationHandler {
    return async (req, signal) => {
      const result = await handler(req, signal)
      if (typeof req.toolCallId === "string" && req.toolCallId.length > 0) {
        const summary = formatElicitationSummary(req, result)
        if (summary) this.#elicitationSummaries.set(req.toolCallId, summary)
      }
      return result
    }
  }

  get sessionId(): string {
    return this.#sessionId
  }

  get sessionTitle(): string | undefined {
    return this.#sessionTitle
  }

  get plan(): readonly PlanEntry[] {
    return this.#plan
  }

  get agentName(): string {
    return this.#initResult?.agentInfo?.name ?? this.agent.label
  }

  get agentVersion(): string | undefined {
    return this.#initResult?.agentInfo?.version
  }

  get status(): AgentStatus {
    return this.#status
  }

  get lastStop(): AgentStop | undefined {
    return this.#lastStop
  }

  get lastReplyText(): string {
    return this.#lastReplyText
  }

  get quotaStuck(): boolean {
    return this.#quotaStuck
  }

  get quotaError(): string | undefined {
    return this.#quotaError
  }

  get stateFilePath(): string | undefined {
    return this.#stateFile?.path
  }

  get bridgeTools(): readonly AcpBridgeToolName[] {
    return this.#bridgeTools
  }

  get usage(): AcpTokenUsage {
    return this.#usage
  }

  get supportsImage(): boolean {
    return this.#initResult?.agentCapabilities?.promptCapabilities?.image === true
  }

  get supportsLoadSession(): boolean {
    const caps = this.#initResult?.agentCapabilities
    return caps?.loadSession === true || caps?.sessionCapabilities?.load !== undefined
  }

  get supportsListSessions(): boolean {
    return this.#initResult?.agentCapabilities?.sessionCapabilities?.list !== undefined
  }

  get supportsForkSession(): boolean {
    return this.#initResult?.agentCapabilities?.sessionCapabilities?.fork !== undefined
  }

  /** True when this backend booted by forking a parent ACP session via `session/fork`. */
  get forkedFromParent(): boolean {
    return this.#forkedFromParent
  }

  get availableCommands(): readonly AcpAvailableCommand[] {
    return this.#availableCommands
  }

  hasCommand(name: string): boolean {
    return this.#availableCommands.some((c) => c.name === name)
  }

  #findConfigOption(category: string, fallbackId?: string): AcpConfigOption | undefined {
    return (
      this.#configOptions.find((o) => o.category === category) ??
      this.#configOptions.find((o) => o.id === (fallbackId ?? category))
    )
  }

  get currentModelId(): string | undefined {
    return this.#findConfigOption("model")?.currentValue ?? this.#currentModelId
  }

  get currentReasoningId(): string | undefined {
    return this.#findConfigOption("thought_level")?.currentValue
  }

  get currentReasoning(): ReasoningEffort | undefined {
    const val = this.currentReasoningId
    return isReasoningEffort(val) ? val : undefined
  }

  get currentModeId(): string | undefined {
    return this.#findConfigOption("mode")?.currentValue ?? this.#currentModeId
  }

  /**
   * Lightweight `Model`-compatible object consumed by Zaly's footer widgets
   * (`model`, `reasoning`, `context`).
   */
  get displayModel(): Model | undefined {
    const id = this.currentModelId
    if (!id) return undefined
    const choice = this.listModels().find((m) => m.id === id)
    return {
      id,
      spec: {
        contextSize: this.#contextLimit ?? 0,
        id,
        input: this.supportsImage ? ["text", "image"] : ["text"],
        name: choice?.name ?? id,
        output: ["text"],
        provider: {
          id: this.agent.id,
          name: this.agent.label,
        },
        reasoning: this.listReasoningLevels().length > 0,
      },
    } as unknown as Model
  }

  listModels(): AcpSelectChoice[] {
    const opt = this.#findConfigOption("model")
    if (opt?.options?.length) {
      return opt.options.map((o) => ({
        description: o.description,
        id: o.value,
        name: o.name,
      }))
    }
    return this.#models.map((m) => ({
      description: m.description,
      id: m.modelId,
      name: m.name ?? m.modelId,
    }))
  }

  listReasoningLevels(): AcpSelectChoice[] {
    const opt = this.#findConfigOption("thought_level")
    if (!opt?.options?.length) return []
    return opt.options.map((o) => ({
      description: o.description,
      id: o.value,
      name: o.name,
    }))
  }

  listModes(): AcpSelectChoice[] {
    const opt = this.#findConfigOption("mode")
    if (opt?.options?.length) {
      return opt.options.map((o) => ({
        description: o.description,
        id: o.value,
        name: o.name,
      }))
    }
    return this.#modes.map((m) => ({
      description: m.description,
      id: m.id,
      name: m.name,
    }))
  }

  async setModel(modelId: string): Promise<void> {
    const opt = this.#findConfigOption("model")
    if (opt) {
      const state = await this.#client.setConfigOption(this.#sessionId, opt.id, modelId)
      this.#applySessionState(state)
    } else {
      await this.#client.setModel(this.#sessionId, modelId)
      this.#currentModelId = modelId
    }
    void this.emit("state", {})
  }

  async setReasoning(level: string): Promise<void> {
    const opt = this.#findConfigOption("thought_level")
    if (!opt) throw new Error(`Agent \`${this.agent.label}\` does not expose reasoning levels`)
    const state = await this.#client.setConfigOption(this.#sessionId, opt.id, level)
    this.#applySessionState(state)
    void this.emit("state", {})
  }

  async setMode(modeId: string): Promise<void> {
    const opt = this.#findConfigOption("mode")
    if (opt) {
      const state = await this.#client.setConfigOption(this.#sessionId, opt.id, modeId)
      this.#applySessionState(state)
    } else {
      await this.#client.setMode(this.#sessionId, modeId)
      this.#currentModeId = modeId
    }
    void this.emit("state", {})
  }

  async listSessions(): Promise<AcpSessionSummary[]> {
    const collected: AcpSessionSummary[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < 10; page += 1) {
      // oxlint-disable-next-line no-await-in-loop
      const res = await this.#client.listSessions(
        cursor ? { cursor, cwd: this.cwd } : { cwd: this.cwd }
      )
      for (const s of res.sessions) {
        if (seen.has(s.sessionId)) continue
        seen.add(s.sessionId)
        collected.push(s)
      }
      if (!res.nextCursor || res.nextCursor === cursor) break
      cursor = res.nextCursor
    }

    const targetCwd = normPath(this.cwd)
    const filtered = collected.filter((s) => s.cwd === undefined || normPath(s.cwd) === targetCwd)
    return filtered.toSorted((a, b) => {
      const ta = a.updatedAt ? Date.parse(a.updatedAt) : Number.NaN
      const tb = b.updatedAt ? Date.parse(b.updatedAt) : Number.NaN
      const va = Number.isFinite(ta)
      const vb = Number.isFinite(tb)
      if (va && vb) return tb - ta
      if (va !== vb) return vb ? 1 : -1
      return 0
    })
  }

  async createBranchSession(opts?: AcpCreateBranchOptions): Promise<AcpBranchSession> {
    if (this.#disposed) throw new Error("ACP backend is disposed")
    await this.#ensureMcpServer()
    const extras = this.#sessionExtras({
      extraSystemHint: opts?.systemHint ?? SIDE_BRANCH_SYSTEM_HINT,
    })

    let sessionId = ""
    let forked = false
    let state: AcpSessionState = {}
    if (this.supportsForkSession && this.#sessionId) {
      try {
        const res = await this.#client.forkSession({
          cwd: this.cwd,
          ...extras,
          sessionId: this.#sessionId,
        })
        sessionId = res.sessionId
        forked = true
        state = res
      } catch (error) {
        this.#logger?.warn(
          `ACP session/fork failed (${toError(error).message}); falling back to session/new with context`
        )
      }
    }

    if (!sessionId) {
      const res = await this.#client.newSession({ cwd: this.cwd, ...extras })
      sessionId = res.sessionId
      forked = false
      state = res
    }

    if (opts?.reasoning) await this.#setBranchReasoning(sessionId, state, opts.reasoning)

    const branch = new AcpBranchSession({
      client: this.#client,
      fallbackContext: opts?.fallbackContext,
      forked,
      onClose: () => {
        this.#branchSessions.delete(sessionId)
      },
      sessionId,
      settleMs: this.#opts.outOfTurnSettleMs,
      systemHint: opts?.systemHint,
    })
    this.#branchSessions.set(sessionId, branch)
    return branch
  }

  /**
   * Set the reasoning level on a branch session without touching the parent's
   * state. Best effort: a branch left at the agent's own level still answers.
   */
  async #setBranchReasoning(
    sessionId: string,
    state: AcpSessionState,
    level: string
  ): Promise<void> {
    const own =
      state.configOptions?.find((o) => o.category === "thought_level") ??
      state.configOptions?.find((o) => o.id === "thought_level")
    const opt = own ?? this.#findConfigOption("thought_level")
    if (!opt?.options?.some((o) => o.value === level)) return
    if (own?.currentValue === level) return
    try {
      await this.#client.setConfigOption(sessionId, opt.id, level)
    } catch (error) {
      this.#logger?.warn(
        `Failed to set reasoning \`${level}\` on ACP branch session: ${toError(error).message}`
      )
    }
  }

  async #closeAllBranches(): Promise<void> {
    const branches = [...this.#branchSessions.values()]
    this.#branchSessions.clear()
    await Promise.all(branches.map((branch) => branch.close().catch(() => {})))
  }

  async loadSession(sessionId: string, opts?: { title?: string }): Promise<void> {
    if (!this.supportsLoadSession) {
      throw new Error(`Agent \`${this.agent.label}\` does not support resuming sessions via ACP`)
    }
    this.stop()
    await this.waitIdle()
    await this.#closeAllBranches()
    const prevId = this.#sessionId
    this.#tools.clear()
    this.#elicitationSummaries.clear()
    this.#usage = new AcpTokenUsage()
    this.#sessionTitle = normalizeTitle(opts?.title)
    this.#plan = []
    this.#sessionId = sessionId
    this.#dropOutOfTurn()
    this.#replayUserBuf = ""
    this.#replaying = true
    void this.emit("session-reset", {})
    try {
      await this.#ensureMcpServer()
      const state = await this.#client.loadSession({
        cwd: this.cwd,
        ...this.#sessionExtras(),
        sessionId,
      })
      this.#flushReplayUser()
      this.#quotaStuck = false
      this.#quotaError = undefined
      this.#applySessionState(state)
      this.#persistState()
      void this.emit("step-end", {})
      void this.emit("state", {})
    } finally {
      this.#replaying = false
    }
    if (prevId && prevId !== sessionId) {
      await this.#client.closeSession(prevId).catch(() => {})
    }
  }

  async newSession(): Promise<void> {
    this.stop()
    await this.waitIdle()
    await this.#closeAllBranches()
    const prevId = this.#sessionId
    this.#tools.clear()
    this.#elicitationSummaries.clear()
    this.#usage = new AcpTokenUsage()
    this.#sessionTitle = undefined
    this.#plan = []
    await this.#ensureMcpServer()
    const res = await this.#client.newSession({ cwd: this.cwd, ...this.#sessionExtras() })
    this.#sessionId = res.sessionId
    this.#dropOutOfTurn()
    this.#quotaStuck = false
    this.#quotaError = undefined
    this.#applySessionState(res)
    this.#persistState()
    void this.emit("session-reset", {})
    void this.emit("state", {})
    if (prevId && prevId !== res.sessionId) {
      await this.#client.closeSession(prevId).catch(() => {})
    }
  }

  /**
   * Toggle or update Zaly's local MCP bridge tools live.
   * When supported by the ACP server (`session/load`), reloads the active
   * session in place without replaying history so toggling between Zaly-tool
   * mode and pure standard agent mode takes effect on the very next turn.
   */
  async setBridgeTools(tools: boolean | readonly string[]): Promise<boolean> {
    await this.waitIdle()
    const next = resolveAcpBridgeTools(tools)
    if (
      next.length === this.#bridgeTools.length &&
      next.every((name, idx) => name === this.#bridgeTools[idx])
    ) {
      return false
    }
    this.#bridgeTools = next
    await this.#ensureMcpServer()
    if (this.#sessionId && this.supportsLoadSession) {
      this.#suppressReplay = true
      try {
        const state = await this.#client.loadSession({
          cwd: this.cwd,
          ...this.#sessionExtras(),
          sessionId: this.#sessionId,
        })
        this.#applySessionState(state)
      } finally {
        this.#suppressReplay = false
      }
    }
    this.#persistState()
    void this.emit("state", {})
    return true
  }

  get supportsConcurrentPrompt(): boolean {
    if (this.agent.id === "agy") return true
    const cmd0 = this.agent.command[0]
    if (cmd0 && /(?:^|[/\\])agy(?:\.exe)?$/i.test(cmd0)) return true
    const name = this.#initResult?.agentInfo?.name?.toLowerCase()
    return name !== undefined && (name === "agy" || name.includes("antigravity"))
  }

  send(message: Message | Message[]): void {
    if (this.#disposed) return
    const messages = Array.isArray(message) ? message : [message]
    if (messages.length === 0) return
    for (const m of messages) m.id ??= uuidv7()
    void this.emit("pending", { messages })
    if (this.supportsConcurrentPrompt && this.#sessionId) {
      void this.#dispatchConcurrent(messages)
      return
    }
    this.#queue.push(messages)
    if (!this.#running) void this.#drain()
  }

  stop(): void {
    this.#discardQueue()
    if ((this.#turnOpen() || this.#autonomousTurn) && this.#sessionId) {
      this.#client.cancel(this.#sessionId)
    }
  }

  async waitIdle(): Promise<void> {
    while (this.#running || this.#inFlight.size > 0) {
      if (this.#running) {
        // oxlint-disable-next-line no-await-in-loop
        await this.#running
      }
      if (this.#inFlight.size > 0) {
        // oxlint-disable-next-line no-await-in-loop
        await Promise.all(this.#inFlight.values())
      }
    }
  }

  async runSingle(prompt: string): Promise<string> {
    this.send({ content: prompt, role: "user" })
    await this.waitIdle()
    if (this.#lastStop?.kind === "error") {
      throw this.#lastStop.error ?? new Error(this.#lastStop.reason ?? "ACP prompt failed")
    }
    if (this.#lastStop?.kind === "aborted") {
      throw new Error(this.#lastStop.reason ?? "ACP prompt cancelled")
    }
    return this.#lastReplyText.trim()
  }

  sessionSummary(): string {
    const lines = [
      `## Current ACP session (${this.agent.label})`,
      `- **agent:** \`${this.agentName}${this.agentVersion ? ` v${this.agentVersion}` : ""}\``,
      `- **command:** \`${this.agent.command.join(" ")}\``,
      `- **session id:** \`${this.#sessionId}\``,
      `- **cwd:** \`${prettyPath(this.cwd, "~")}\``,
    ]
    if (this.#sessionTitle) lines.push(`- **title:** ${this.#sessionTitle}`)
    if (this.currentModelId) lines.push(`- **model:** \`${this.currentModelId}\``)
    if (this.currentReasoning) lines.push(`- **reasoning:** \`${this.currentReasoning}\``)
    if (this.currentModeId) lines.push(`- **mode:** \`${this.currentModeId}\``)
    lines.push(
      `- **zaly tools:** ${
        this.#bridgeTools.length > 0
          ? this.#bridgeTools.map((t) => `\`${t}\``).join(", ")
          : "`off` (pure standard)"
      }`
    )
    if (this.#extraMcpServers.length > 0) {
      lines.push(
        `- **forwarded remote mcp:** ${this.#extraMcpServers.map((s) => `\`${s.name}\``).join(", ")}`
      )
    }
    if (this.#usage.contextSize > 0) {
      const limit = this.#contextLimit ? ` / ${formatNumber(this.#contextLimit)}` : ""
      lines.push(
        `- **context:** \`${formatNumber(this.#usage.contextSize)}${limit}\` (↑\`${formatNumber(this.#usage.input)}\` ↓\`${formatNumber(this.#usage.output)}\`)`
      )
    }
    return `${lines.join("\n")}\n`
  }

  async dispose(opts?: { preserveRestore?: boolean }): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    this.#outOfTurn.cancel()
    this.#discardQueue()
    await this.#closeAllBranches()
    this.#stateFile?.remove({ preserveRestore: opts?.preserveRestore })
    if (this.#sessionId && !this.#client.closed) {
      await Promise.race([
        this.#client.closeSession(this.#sessionId).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 400)),
      ])
    }
    await this.#mcpServer?.close()
    this.#mcpServer = undefined
    await this.#client.dispose()
  }

  async #ensureMcpServer(): Promise<void> {
    if (this.#bridgeTools.length === 0) {
      if (this.#mcpServer) {
        await this.#mcpServer.close()
        this.#mcpServer = undefined
      }
      return
    }
    if (!this.#mcpServer) {
      this.#mcpServer = new AcpMcpServer({
        cwd: this.cwd,
        logger: this.#logger,
        tools: this.#bridgeTools,
        version: this.#opts.version,
      })
      await this.#mcpServer.start()
      return
    }
    await this.#mcpServer.setTools(this.#bridgeTools)
  }

  #sessionExtras(opts?: { extraSystemHint?: string }): {
    _meta?: Record<string, unknown>
    mcpServers: AcpHttpMcpServer[]
  } {
    const mcpServers: AcpHttpMcpServer[] = []
    if (this.#bridgeTools.length > 0 && this.#mcpServer?.url) {
      mcpServers.push(this.#mcpServer.acpConfig())
    }
    if (this.#extraMcpServers.length > 0) {
      mcpServers.push(...this.#extraMcpServers)
    }
    const cmd0 = this.agent.command[0]
    const isAgy =
      this.agent.id === "agy" || Boolean(cmd0 && /(?:^|[/\\])agy(?:\.exe)?$/i.test(cmd0))
    const activeBridgeTools =
      this.#bridgeTools.length > 0 && this.#mcpServer?.url ? this.#bridgeTools : []
    const baseHint = isAgy ? buildAgySystemPromptAppend(activeBridgeTools) : undefined
    const effectiveExtraHint = opts?.extraSystemHint ?? this.#opts.extraSystemHint
    const hintParts = [baseHint, isAgy ? effectiveExtraHint : undefined].filter(
      (part): part is string => Boolean(part?.trim())
    )
    const hint = hintParts.length > 0 ? hintParts.join("\n\n") : undefined
    return {
      ...(hint ? { _meta: { antigravity: { systemPrompt: { append: hint } } } } : {}),
      mcpServers,
    }
  }

  async #loadBootstrapSession(sessionId: string, title?: string): Promise<void> {
    this.#sessionTitle = normalizeTitle(title)
    this.#sessionId = sessionId
    this.#replayUserBuf = ""
    this.#replaying = true
    try {
      const loaded = await this.#client.loadSession({
        cwd: this.cwd,
        ...this.#sessionExtras(),
        sessionId,
      })
      this.#flushReplayUser()
      this.#applySessionState(loaded)
      void this.emit("step-end", {})
    } finally {
      this.#replaying = false
    }
  }

  async #prepare(opts: AcpBackendOptions): Promise<void> {
    await this.#ensureMcpServer()
    await this.#client.connect()
    this.#initResult = await this.#client.initialize({
      clientCapabilities: {
        ...(this.#client.hasElicitationHandler ? { elicitation: { form: {} } } : {}),
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: {
        name: "zaly",
        version: opts.version ?? "0.5.0",
      },
      protocolVersion: 1,
    })
  }

  async #bootstrap(opts: AcpBackendOptions): Promise<void> {
    await this.prepare()

    let resumed = false
    if (opts.forkFromSessionId) {
      if (this.supportsForkSession) {
        this.#replayUserBuf = ""
        this.#replaying = true
        try {
          const forked = await this.#client.forkSession({
            cwd: this.cwd,
            ...this.#sessionExtras(),
            sessionId: opts.forkFromSessionId,
          })
          this.#sessionId = forked.sessionId
          this.#forkedFromParent = true
          this.#flushReplayUser()
          this.#applySessionState(forked)
          void this.emit("step-end", {})
          resumed = true
        } catch (error) {
          this.#logger?.warn(
            `ACP session/fork failed for \`${opts.forkFromSessionId}\` (${toError(error).message}); falling back to session/new with context`
          )
          this.#sessionId = ""
          this.#tools.clear()
          this.#elicitationSummaries.clear()
          this.#usage = new AcpTokenUsage()
          this.#replayUserBuf = ""
        } finally {
          this.#replaying = false
        }
      }
      if (!resumed) {
        const ctxParts: string[] = []
        const hint = opts.extraSystemHint?.trim()
        if (hint) ctxParts.push(hint)
        const excerpt = opts.fallbackContext?.trim()
        if (excerpt) ctxParts.push(`Context from the main conversation:\n${excerpt}`)
        if (ctxParts.length > 0) {
          this.#pendingFirstTurnPrefix = `<side_branch_context>\n${ctxParts.join("\n\n")}\n</side_branch_context>\n\n`
        }
      } else if (opts.extraSystemHint?.trim()) {
        // Non-agy ACP agents ignore `_meta.antigravity.systemPrompt.append`, so
        // reinforce the side-branch hint on the first turn there as well.
        this.#pendingFirstTurnPrefix = `<side_branch_context>\n${opts.extraSystemHint.trim()}\n</side_branch_context>\n\n`
      }
    } else if (opts.sessionId) {
      if (!this.supportsLoadSession) {
        throw new Error(`Agent \`${this.agent.label}\` does not support \`--session\` resume`)
      }
      await this.#loadBootstrapSession(opts.sessionId)
      resumed = true
    } else if (opts.resumeLatest && this.supportsListSessions && this.supportsLoadSession) {
      const latest = await this.listSessions()
        .then((list) => list[0])
        .catch((error) => {
          this.#logger?.warn(
            `Failed to list ACP sessions for auto-resume: ${toError(error).message}`
          )
          return undefined
        })
      if (latest) {
        try {
          await this.#loadBootstrapSession(latest.sessionId, latest.title)
          resumed = true
        } catch (error) {
          this.#logger?.warn(
            `Failed to auto-resume ACP session \`${latest.sessionId}\`; starting a new session: ${toError(error).message}`
          )
          this.#sessionId = ""
          this.#sessionTitle = undefined
          this.#tools.clear()
          this.#elicitationSummaries.clear()
          this.#usage = new AcpTokenUsage()
          this.#replayUserBuf = ""
          void this.emit("session-reset", {})
        }
      }
    }

    if (!resumed) {
      const created = await this.#client.newSession({ cwd: this.cwd, ...this.#sessionExtras() })
      this.#sessionId = created.sessionId
      this.#applySessionState(created)
      if (!this.#pendingFirstTurnPrefix && !opts.forkFromSessionId) {
        const ctxParts: string[] = []
        const hint = opts.extraSystemHint?.trim()
        if (hint) ctxParts.push(hint)
        const excerpt = opts.fallbackContext?.trim()
        if (excerpt) ctxParts.push(`Context from the main conversation:\n${excerpt}`)
        if (ctxParts.length > 0) {
          this.#pendingFirstTurnPrefix = `<side_branch_context>\n${ctxParts.join("\n\n")}\n</side_branch_context>\n\n`
        }
      }
    }

    if (opts.model) {
      const match = findAcpModel(this.listModels(), opts.model)
      if (match) {
        if (match.id !== this.currentModelId) await this.setModel(match.id)
      } else {
        this.#logger?.warn(`ACP model \`${opts.model}\` not found in available models`)
      }
    }

    if (opts.reasoning) {
      const match = this.listReasoningLevels().find((r) => r.id === opts.reasoning)
      if (match && match.id !== this.currentReasoningId) await this.setReasoning(match.id)
    }

    if (opts.mode) {
      const match = this.listModes().find(
        (m) => m.id === opts.mode || m.name.toLowerCase() === opts.mode?.toLowerCase()
      )
      if (match && match.id !== this.currentModeId) await this.setMode(match.id)
    }

    this.#quotaStuck = false
    this.#quotaError = undefined
    this.#persistState()
    void this.emit("state", {})
  }

  #persistState(statusOverride?: AgentStatus | "starting"): void {
    if (!this.#stateFile || this.#disposed || !this.#sessionId) return
    this.#stateFile.write({
      agent: this.agent.id,
      agentTools: [...this.#bridgeTools],
      cwd: this.cwd,
      ...(this.currentModeId ? { mode: this.currentModeId } : {}),
      ...(this.currentModelId ? { model: this.currentModelId } : {}),
      pid: process.pid,
      ...(this.#quotaError ? { quotaError: this.#quotaError } : {}),
      quotaStuck: this.#quotaStuck,
      ...(this.currentReasoning ? { reasoning: this.currentReasoning } : {}),
      ...((this.#opts.env?.REX_BLOCK ?? process.env.REX_BLOCK)
        ? { rexBlock: this.#opts.env?.REX_BLOCK ?? process.env.REX_BLOCK }
        : {}),
      ...((this.#opts.env?.REX_SESSION ?? process.env.REX_SESSION)
        ? { rexSession: this.#opts.env?.REX_SESSION ?? process.env.REX_SESSION }
        : {}),
      sessionId: this.#sessionId,
      status: statusOverride ?? this.#status,
      ...(this.#sessionTitle ? { title: this.#sessionTitle } : {}),
      updatedAt: Math.floor(Date.now() / 1000),
    })
  }

  #markQuotaStuck(message: string): void {
    const wasStuck = this.#quotaStuck
    this.#quotaStuck = true
    this.#quotaError = message
    this.#persistState("idle")
    if (
      !wasStuck &&
      supportsQuotaResumeAgent(this.agent.id) &&
      this.#stateFile !== undefined &&
      this.#opts.triggerQuotaResume !== false
    ) {
      triggerQuotaResumeService(this.#opts.env ?? process.env)
    }
  }

  #applySessionState(state?: AcpSessionState): void {
    if (!state) return
    if (state.configOptions) this.#configOptions = state.configOptions
    if (state.models?.availableModels) this.#models = state.models.availableModels
    if (state.models?.currentModelId) this.#currentModelId = state.models.currentModelId
    if (state.modes?.availableModes) this.#modes = state.modes.availableModes
    if (state.modes?.currentModeId) this.#currentModeId = state.modes.currentModeId
    this.#persistState()
  }

  #setStatus(status: AgentStatus): void {
    if (this.#status === status) return
    this.#status = status
    this.#persistState(status)
    void this.emit("status", { status })
  }

  /** Whether a prompt we sent is still waiting for its response. */
  #turnOpen(): boolean {
    return this.#running !== undefined || this.#inFlight.size > 0
  }

  /**
   * Status change driven by a `session/update`. Outside a prompt of ours no
   * response will end the work, so it is settled once the updates stop.
   */
  #noteActivity(status?: AgentStatus): void {
    if (status) this.#setStatus(status)
    if (this.#turnOpen()) return
    if (this.#autonomousTurn) {
      // The turn's result ends it, so a quiet gap is the model thinking between
      // steps. The caps only cover a result that never arrives.
      const capMs = hasPendingTool(this.#tools)
        ? OUT_OF_TURN_TOOL_CAP_MS
        : (this.#opts.outOfTurnTurnCapMs ?? OUT_OF_TURN_TURN_CAP_MS)
      this.#outOfTurn.arm(() => this.#settleOutOfTurn(true), capMs)
      return
    }
    this.#outOfTurn.arm(
      () => this.#settleOutOfTurn(),
      this.#opts.outOfTurnSettleMs ?? OUT_OF_TURN_SETTLE_MS
    )
  }

  /**
   * A tool call the agent started outside our prompts means it is running a
   * model turn of its own (claude-agent-acp answering a finished background
   * task, a scheduled wakeup). Agents that mark the end of a turn keep the
   * status busy until that mark instead of settling on the first quiet gap.
   */
  #noteAutonomousToolCall(): void {
    if (this.#turnResultSeen && !this.#turnOpen()) this.#autonomousTurn = true
  }

  /** The agent reported the result of a model turn. */
  #noteTurnResult(): void {
    this.#turnResultSeen = true
    if (!this.#autonomousTurn) return
    this.#autonomousTurn = false
    if (!this.#turnOpen()) this.#noteActivity()
  }

  /**
   * Forget work the agent was running on its own in a session we just left:
   * its updates no longer reach us, so nothing else would end it.
   */
  #dropOutOfTurn(): void {
    this.#outOfTurn.cancel()
    this.#autonomousTurn = false
    if (!this.#turnOpen()) this.#setStatus("idle")
  }

  #settleOutOfTurn(force = false): void {
    if (this.#disposed || this.#turnOpen()) return
    if (!force && hasPendingTool(this.#tools)) {
      this.#outOfTurn.arm(() => this.#settleOutOfTurn(true), OUT_OF_TURN_TOOL_CAP_MS)
      return
    }
    this.#autonomousTurn = false
    this.#tools.clear()
    this.#elicitationSummaries.clear()
    void this.emit("step-end", {})
    this.#setStatus("idle")
  }

  #discardQueue(): void {
    if (this.#queue.length === 0) return
    const dropped = this.#queue.splice(0).flat()
    if (dropped.length > 0) {
      void this.emit("pending-discard", { messages: dropped })
    }
  }

  #applyPendingFirstTurnPrefix(
    prompt: ReturnType<typeof messagesToAcpPrompt>
  ): ReturnType<typeof messagesToAcpPrompt> {
    const prefix = this.#pendingFirstTurnPrefix
    if (!prefix || prompt.length === 0) return prompt
    this.#pendingFirstTurnPrefix = undefined
    const first = prompt[0]!
    if (first.type === "text") {
      return [{ ...first, text: `${prefix}${first.text}` }, ...prompt.slice(1)]
    }
    return [{ text: prefix.trimEnd(), type: "text" }, ...prompt]
  }

  #dispatchConcurrent(batch: Message[]): Promise<void> {
    const rawPrompt = messagesToAcpPrompt(batch)
    for (const m of batch) void this.emit("message", { message: m })
    if (rawPrompt.length === 0) return Promise.resolve()
    const prompt = this.#applyPendingFirstTurnPrefix(rawPrompt)

    const hadInFlight = this.#inFlight.size > 0
    if (!hadInFlight) {
      this.#tools.clear()
      this.#elicitationSummaries.clear()
      this.#quotaStuck = false
      this.#quotaError = undefined
    }
    this.#lastReplyText = ""
    this.#outOfTurn.cancel()
    this.#autonomousTurn = false
    this.#setStatus("streaming")

    const id = this.#nextInFlightId++
    const task = (async () => {
      try {
        const res = await this.#client.prompt({ prompt, sessionId: this.#sessionId })
        this.#usage.addPromptUsage(res.usage)
        const kind: AgentStopKind = res.stopReason === "cancelled" ? "aborted" : "natural"
        this.#lastStop = { kind, reason: res.stopReason }
        this.#inFlight.delete(id)

        if (this.#inFlight.size === 0) {
          this.#tools.clear()
          this.#elicitationSummaries.clear()
          void this.emit("step-end", {})
          void this.emit("state", {})
          this.#setStatus("idle")
          void this.emit("stop", { ...this.#lastStop, status: this.#status })
        } else {
          void this.emit("state", {})
        }
      } catch (error) {
        const err = toError(error)
        this.#lastStop = { error: err, kind: "error", reason: err.message }
        if (isQuotaRpcError(error)) {
          this.#markQuotaStuck(err.message)
        }
        this.#inFlight.delete(id)

        if (this.#inFlight.size === 0) {
          this.#tools.clear()
          this.#elicitationSummaries.clear()
          void this.emit("step-end", {})
          this.#setStatus("idle")
          void this.emit("stop", { ...this.#lastStop, status: this.#status })
        } else {
          void this.emit("state", {})
        }
      }
    })()

    this.#inFlight.set(id, task)
    return task
  }

  #drain(): Promise<AgentStopKind> {
    if (this.#running) return this.#running
    this.#running = this.#runLoop().finally(() => {
      this.#running = undefined
    })
    return this.#running
  }

  async #runLoop(): Promise<AgentStopKind> {
    let lastKind: AgentStopKind = "natural"
    while (this.#queue.length > 0 && !this.#disposed) {
      const batch = this.#queue.shift()!
      const rawPrompt = messagesToAcpPrompt(batch)
      for (const m of batch) void this.emit("message", { message: m })
      if (rawPrompt.length === 0) continue
      const prompt = this.#applyPendingFirstTurnPrefix(rawPrompt)

      this.#lastReplyText = ""
      this.#tools.clear()
      this.#elicitationSummaries.clear()
      this.#quotaStuck = false
      this.#quotaError = undefined
      this.#outOfTurn.cancel()
      this.#autonomousTurn = false
      this.#setStatus("streaming")
      try {
        // oxlint-disable-next-line no-await-in-loop
        const res = await this.#client.prompt({ prompt, sessionId: this.#sessionId })
        this.#usage.addPromptUsage(res.usage)
        void this.emit("step-end", {})
        void this.emit("state", {})
        lastKind = res.stopReason === "cancelled" ? "aborted" : "natural"
        this.#lastStop = { kind: lastKind, reason: res.stopReason }
      } catch (error) {
        const err = toError(error)
        this.#discardQueue()
        void this.emit("step-end", {})
        this.#lastStop = { error: err, kind: "error", reason: err.message }
        this.#setStatus("idle")
        if (isQuotaRpcError(error)) {
          this.#markQuotaStuck(err.message)
        }
        void this.emit("stop", { ...this.#lastStop, status: this.#status })
        return "error"
      }
    }
    this.#setStatus("idle")
    void this.emit("stop", {
      ...(this.#lastStop ?? { kind: lastKind }),
      status: this.#status,
    })
    return lastKind
  }

  #flushReplayUser(): void {
    if (!this.#replayUserBuf) return
    const text = this.#replayUserBuf
    this.#replayUserBuf = ""
    const message: Message<"user"> = {
      content: text,
      id: uuidv7(),
      role: "user",
    }
    void this.emit("pending", { messages: [message] })
    void this.emit("message", { message })
  }

  #handleUpdate(update: AcpSessionUpdate): void {
    switch (update.sessionUpdate) {
      case "user_message_chunk": {
        if (!this.#replaying || this.#suppressReplay) return
        const block = update.content
        if (block.type === "text" && block.text) this.#replayUserBuf += block.text
        return
      }
      case "agent_thought_chunk": {
        if (this.#suppressReplay) return
        this.#flushReplayUser()
        const block = update.content
        if (block.type === "text" && block.text) {
          if (!this.#replaying) this.#noteActivity("streaming")
          void this.emit("stream-event", {
            event: { delta: block.text, type: "reasoning-delta" },
          })
        }
        return
      }
      case "agent_message_chunk": {
        if (this.#suppressReplay) return
        this.#flushReplayUser()
        const block = update.content
        if (block.type === "text" && block.text) {
          if (!this.#replaying) {
            this.#noteActivity("streaming")
            this.#lastReplyText += block.text
          }
          void this.emit("stream-event", {
            event: { delta: block.text, type: "text-delta" },
          })
        }
        return
      }
      case "tool_call":
      case "tool_call_update": {
        if (this.#suppressReplay) return
        this.#flushReplayUser()
        const toolUpdate = update
        const existing = this.#tools.get(toolUpdate.toolCallId)
        const { result, tracked } = mapToolCallUpdate(toolUpdate, existing)
        this.#tools.set(tracked.id, tracked)
        if (!this.#replaying) {
          if (toolUpdate.sessionUpdate === "tool_call" && !isCompactionToolCall(toolUpdate)) {
            this.#noteAutonomousToolCall()
          }
          this.#noteActivity(tracked.completed ? undefined : "running-tools")
        }
        void this.emit("tool-calls", { calls: [tracked.call], replay: this.#replaying })
        if (result) {
          const summary = this.#elicitationSummaries.get(toolUpdate.toolCallId)
          if (summary !== undefined) {
            this.#elicitationSummaries.delete(toolUpdate.toolCallId)
            if (!result.isError && !hasExplicitToolOutput(toolUpdate)) {
              result.content = summary
            }
          }
          void this.emit("tool-result", { call: tracked.call, result })
        }
        return
      }
      case "usage_update": {
        if (typeof update.size === "number" && update.size > 0) {
          this.#contextLimit = update.size
        }
        if (typeof update.used === "number") {
          this.#usage.setContextUsed(update.used)
        }
        if (update.cost && !this.#replaying) this.#noteTurnResult()
        void this.emit("state", {})
        return
      }
      case "config_option_update": {
        if (Array.isArray(update.configOptions)) {
          this.#configOptions = update.configOptions
          this.#persistState()
          void this.emit("state", {})
        }
        return
      }
      case "current_mode_update": {
        if (typeof update.currentModeId === "string") {
          this.#currentModeId = update.currentModeId
          this.#persistState()
          void this.emit("state", {})
        }
        return
      }
      case "available_commands_update": {
        if (Array.isArray(update.availableCommands)) {
          this.#availableCommands = update.availableCommands
          void this.emit("commands", { commands: this.#availableCommands })
          void this.emit("state", {})
        }
        return
      }
      case "session_info_update": {
        if (typeof update.title === "string") {
          this.#sessionTitle = update.title
          this.#persistState()
          void this.emit("state", {})
        }
        return
      }
      case "plan": {
        if (Array.isArray(update.entries)) {
          this.#plan = parseAcpPlanEntries(update.entries)
          void this.emit("state", {})
        }
        return
      }
      default: {
        return
      }
    }
  }
}

/**
 * Wire an `AcpBackend` to Zaly's reactive `AgentState` / `AppState` store.
 */
/**
 * Resolve a user-supplied model (`--model`) against the agent's model list.
 * Exact id/name wins; otherwise a family alias such as `fable` matches a name
 * word (`Fable 5.2`) or id segment (`claude-fable-5-2[1m]`), so the alias keeps
 * working when the agent bumps versions.
 */
export function findAcpModel(
  models: AcpSelectChoice[],
  query: string
): AcpSelectChoice | undefined {
  const q = query.trim().toLowerCase()
  if (!q) return undefined
  const exact =
    models.find((m) => m.id === query) ??
    models.find((m) => m.id.toLowerCase() === q || m.name.toLowerCase() === q)
  if (exact) return exact
  const candidates = models.filter((m) => m.id !== "default")
  return (
    candidates.find((m) => m.id.toLowerCase().startsWith(q)) ??
    candidates.find(
      (m) =>
        m.name.toLowerCase().split(/\s+/).includes(q) ||
        m.id
          .toLowerCase()
          .split(/[-/[\]:@\s]+/)
          .includes(q)
    )
  )
}

export function acpAgentState(backend: AcpBackend, state: AgentState): () => void {
  const sync = () => {
    state.agentName = backend.agent.label
    state.agentMode = backend.currentModeId
    state.agentTools = backend.bridgeTools
    state.cwd = backend.cwd
    state.model = backend.displayModel
    state.plan = backend.plan.length > 0 ? backend.plan : undefined
    state.reasoning = backend.currentReasoning
    state.sessionTitle = backend.sessionTitle
    state.usage = backend.usage as unknown as TokenUsage
  }

  const onStatus = ({ status }: { status: AgentStatus }) => {
    const busy = status !== "idle" && status !== "paused"
    if (busy) {
      state.lastError = undefined
    } else if (status === "idle") {
      state.lastReplyText = backend.lastReplyText || undefined
    }
    state.busy = busy
    state.status = status === "idle" ? "ready" : status
  }

  const onStop = ({ error, kind }: AgentStop & { status: AgentStatus }) => {
    if (kind !== "error") return
    state.lastError = error?.message
    state.status = "error"
    state.busy = false
    if (error) console.error(`${error.name}: ${error.message}`)
  }

  backend
    .on("state", sync)
    .on("step-end", sync)
    .on("session-reset", sync)
    .on("status", onStatus)
    .on("stop", onStop)

  sync()

  return () => {
    backend
      .off("state", sync)
      .off("step-end", sync)
      .off("session-reset", sync)
      .off("status", onStatus)
      .off("stop", onStop)
  }
}
