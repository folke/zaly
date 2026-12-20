import type { Message, StreamEvent, TokenCount, Tool, ToolCallPart, ToolResult } from "@zaly/ai"
import type { BashUsage, FileUsage } from "./compaction/utils.ts"
import type { SessionNode } from "./session/types.ts"

// ── Agent event map ──────────────────────────────────────────────────────

/** Status of an agent session — at most one transition per moment.
 *  `paused` covers both explicit pause and post-error states; the
 *  `lastError` field on the session disambiguates. */
export type AgentStatus = "idle" | "streaming" | "running-tools" | "compacting" | "paused"

/** Reason the loop stopped this turn. Distinct from the provider's
 *  `finishReason` (which describes why one round-trip ended). */
export type AgentStopKind =
  | "natural"
  | "max-steps"
  | "token-budget"
  | "loop-detected"
  | "max-tool-errors"
  | "context-overflow"
  | "paused"
  | "aborted"
  | "error"

/** Outcome kind of a single step (one provider round-trip + tool batch).
 *  Returned from `step()` so custom drivers can interleave their own
 *  logic between steps. */
export type StepKind = "natural" | "tool-calls" | "context-overflow" | "error"

export type AgentStop = {
  kind: AgentStopKind
  reason?: string // human-readable; pulled from lastError.message or pauseRequested
  error?: Error // present when kind is aborted/error
}

/** Events emitted by an `Agent`. Initialization, run/turn/step boundaries, and
 *  message-start/end await listeners in order. Status/stream/update notifications
 *  do not apply backpressure. Listener errors go to `onEmitError` so the loop keeps running.
 *
 *  Conversation-shape events (new message committed, head moved, …)
 *  live on the `Session`, not here — subscribe via `agent.session.on(…)`. */
export type AgentEvents = {
  status: { status: AgentStatus }
  /** Once per Agent instance, before run startup. */
  init: {}
  /** Once per run, before the first turn. */
  start: {}
  dispose: {}
  "stream-event": { event: StreamEvent }
  /** Awaited before processing queued messages, tool-result batches, or provider responses.
   * Queued/tool messages are complete; generated assistant messages start with empty content. */
  "message-start": { message: Readonly<Message>; signal?: AbortSignal }
  /** Detached assembled provider-response snapshots; async observers finish before message-end. */
  "message-update": { message: Readonly<Message>; signal?: AbortSignal }
  /** Awaited, mutable same-role finalization before persistence. Queued messages and
   * tool-result batches finalize in add; provider responses finalize inside collect. */
  "message-end": { message: Message; signal?: AbortSignal }
  /** Awaited before persistence. Params are validated/defaulted; mutations are revalidated. */
  "tool-call": {
    readonly id: string
    readonly name: string
    params: unknown
    reason?: string
  }
  "tool-calls": { calls: ToolCallPart[] }
  /** Awaited for every model-facing delivery, including polling and background completion.
   * call identifies the originating tool; requester identifies a forwarding task_poll call. */
  "tool-result-before": { call: ToolCallPart; requester?: ToolCallPart; result: ToolResult }
  "tool-result": { call: ToolCallPart; result: ToolResult }
  "step-start": { step: number }
  "step-end": { step: number; outcome: StepKind }
  "turn-start": { turn: number }
  "turn-end": {
    turn: number
    outcome: AgentStopKind
    reason?: string
    /** Live queue-based continuation decision; passive notifications do not count. */
    readonly continue: boolean
  }
  /** Emitted once after a run releases its in-flight state. Listeners may send new work. */
  stop: AgentStop & {
    usage: TokenCount
    status: AgentStatus
  }
  context: {
    cacheKey?: string
    sessionId?: string
    prompt: string[]
    tools: Tool[]
    messages: Message[]
    signal: AbortSignal
  }
  pending: { messages: Message[] }
  "compact-before": {
    messages: Message[]
    contextSize: number
    /** Additional guidance for the default summarizer. */
    instructions?: string
    summary?: string
    readonly active: readonly Message[]
    readonly nodes: readonly SessionNode[]
    readonly bashUsage: readonly BashUsage[]
    readonly fileUsage: readonly FileUsage[]
    readonly signal?: AbortSignal
    readonly trigger: "auto" | "manual"
    readonly background: boolean
  }
}
