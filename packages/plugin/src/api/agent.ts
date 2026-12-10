import type { AgentStatus, AgentStop, AnyTool, SendMode } from "@zaly/agent"
import type { Content, Message, Model, ReasoningEffort } from "@zaly/ai"
import type { Plugin } from "../host/plugin.ts"

import { TokenUsage } from "@zaly/agent"

/** Plugin-only shorthand for a kind-tagged system message. */
export type CustomMessage = Omit<Message<"system">, "role" | "kind"> & {
  role?: never
  kind: string
}

type MessageInput = Message | CustomMessage

function toMessage(message: MessageInput): Message {
  return message.role === undefined ? { ...message, role: "system" } : message
}

function isMessage(obj: unknown): obj is MessageInput {
  return (
    typeof obj === "object" &&
    obj !== null &&
    "content" in obj &&
    ("role" in obj || ("kind" in obj && typeof obj.kind === "string"))
  )
}

/** Inspect and control the host's current agent. */
export class AgentApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /** Whether an agent context is available, even if the agent has not initialized. */
  get loaded(): boolean {
    return !!this.#plugin.ctx
  }

  get #ctx() {
    return this.#plugin.ctx
  }

  /** The active conversation's model-facing messages, or an empty array before attachment. */
  get messages(): readonly Message[] {
    return this.#ctx?.agent.messages ?? []
  }

  /** The host's active model, if one is selected. */
  get model(): Model | undefined {
    return this.#plugin.host.model.active
  }

  /** Change the host's active model. The selection is not rolled back on unload. */
  set model(model: Model | undefined) {
    this.#plugin.host.model.active = model
  }

  /** Latest-step and cumulative token usage, or empty usage before attachment. */
  get usage(): TokenUsage {
    return this.#ctx?.agent.usage ?? new TokenUsage()
  }

  /** Estimated conversation size in tokens from the most recent response's input and output usage. */
  get contextSize(): number {
    return this.#ctx?.agent.contextSize ?? 0
  }

  /** The agent's working directory, falling back to the configured cwd before attachment. */
  get cwd() {
    return this.#ctx?.cwd ?? this.#plugin.config.paths.cwd
  }

  /** The current agent status, or `undefined` before attachment. */
  get status(): AgentStatus | undefined {
    return this.#ctx?.status
  }

  /** The most recent run's stop outcome, if available. */
  get lastStop(): AgentStop | undefined {
    return this.#ctx?.agent.lastStop
  }

  /**
   * Current request cancellation signal, replaced for each request and cleared
   * when the run ends. Unlike `api.signal`, this is not the plugin lifetime.
   */
  get signal(): AbortSignal | undefined {
    return this.#ctx?.agent.signal
  }

  /** The agent's reasoning effort, or `"off"` before attachment. */
  get reasoning(): ReasoningEffort {
    return this.#ctx?.reasoning ?? "off"
  }

  /** Change reasoning effort for the active agent. Throws if no agent is attached. */
  set reasoning(r: ReasoningEffort) {
    if (!this.#ctx) throw new Error("No active agent context")
    this.#ctx.reasoning = r
  }

  /** The tools resolved from the host's current selection. */
  get tools(): AnyTool[] {
    return this.#plugin.host.tools.resolved
  }

  /** Replace the host's tool selection. The selection is not rolled back on unload. */
  set tools(tools: AnyTool[]) {
    this.#plugin.host.tools.active = tools
  }

  /** Queued messages that can continue a run; passive batched notifications are excluded. */
  get queued(): number {
    return this.#ctx?.agent.queued ?? 0
  }

  /**
   * Queue content as a user message, or send messages with explicit roles. A
   * kind-tagged message without a role becomes a system message. Adds plugin
   * provenance when `meta.source` is absent.
   *
   * The default `inject` mode delivers before the next model step; `append`
   * waits for a natural turn end and for injections to drain. Starts or resumes
   * an idle or paused agent unless `run` is `false`. Requires an attached agent.
   */
  send(
    content: Content | MessageInput | MessageInput[],
    opts: { mode?: SendMode; run?: boolean } = {}
  ): void {
    this.#plugin.assertLoaded()
    if (!this.#ctx) throw new Error("No active agent context")
    const messages: Message[] = []
    if (typeof content === "string") messages.push({ content, role: "user" })
    else if (Array.isArray(content)) {
      if (content.every(isMessage)) messages.push(...content.map(toMessage))
      else messages.push({ content, role: "user" })
    } else messages.push(toMessage(content))

    this.#ctx.agent.send(
      // oxlint-disable-next-line oxc/no-map-spread
      messages.map((message) => ({
        ...message,
        meta: {
          ...message.meta,
          source: message.meta?.source ?? `plugin:${this.#plugin.name}`,
        },
      })),
      opts
    )
  }

  /**
   * Queue tagged metadata to batch into a system message at the next step.
   * Does not start or continue a run by itself.
   */
  notify(type: string, data: Content | Record<string, unknown>): void {
    this.#plugin.assertLoaded()
    if (!this.#ctx) throw new Error("No active agent context")
    this.#ctx.agent.notify(type, data)
  }

  /** Request a stop. By default, aborts in-flight work; pass `abort: false` to let it finish. */
  stop(opts: { abort?: boolean; reason?: string } = {}): void {
    this.#plugin.assertLoaded()
    this.#ctx?.agent.stop(opts)
  }

  /**
   * Wait for the current run to exit or for `timeout` milliseconds to elapse,
   * then return the current status. Do not await from a hook that the run awaits.
   */
  waitIdle(timeout?: number): Promise<AgentStatus> {
    this.#plugin.assertLoaded()
    return this.#ctx?.agent.waitIdle(timeout) ?? Promise.resolve("idle")
  }

  /** Request manual context compaction and wait for it to finish, if an agent is attached. */
  compact(): Promise<void> {
    this.#plugin.assertLoaded()
    return this.#ctx?.agent.compact() ?? Promise.resolve()
  }
}
