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

export class AgentApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get loaded(): boolean {
    return !!this.#plugin.ctx
  }

  get #ctx() {
    return this.#plugin.ctx
  }

  get messages(): readonly Message[] {
    return this.#ctx?.agent.messages ?? []
  }

  get model(): Model | undefined {
    return this.#plugin.host.model.active
  }

  set model(model: Model | undefined) {
    this.#plugin.host.model.active = model
  }

  get usage(): TokenUsage {
    return this.#ctx?.agent.usage ?? new TokenUsage()
  }

  get contextSize(): number {
    return this.#ctx?.agent.contextSize ?? 0
  }

  get cwd() {
    return this.#ctx?.cwd ?? this.#plugin.config.paths.cwd
  }

  get status(): AgentStatus | undefined {
    return this.#ctx?.status
  }

  get lastStop(): AgentStop | undefined {
    return this.#ctx?.agent.lastStop
  }

  /** Current agent cancellation signal, replaced for each model request and cleared
   * when the run ends. Unlike `api.signal`, this is not the plugin lifetime. */
  get signal(): AbortSignal | undefined {
    return this.#ctx?.agent.signal
  }

  get reasoning(): ReasoningEffort {
    return this.#ctx?.reasoning ?? "off"
  }

  set reasoning(r: ReasoningEffort) {
    if (!this.#ctx) throw new Error("No active agent context")
    this.#ctx.reasoning = r
  }

  get tools(): AnyTool[] {
    return this.#plugin.host.tools.resolved
  }

  set tools(tools: AnyTool[]) {
    this.#plugin.host.tools.active = tools
  }

  /** Queued messages that can continue a run; passive batched notifications are excluded. */
  get queued(): number {
    return this.#ctx?.agent.queued ?? 0
  }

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

  notify(type: string, data: Content | Record<string, unknown>): void {
    this.#plugin.assertLoaded()
    if (!this.#ctx) throw new Error("No active agent context")
    this.#ctx.agent.notify(type, data)
  }

  stop(opts: { abort?: boolean; reason?: string } = {}): void {
    this.#plugin.assertLoaded()
    this.#ctx?.agent.stop(opts)
  }

  waitIdle(timeout?: number): Promise<AgentStatus> {
    this.#plugin.assertLoaded()
    return this.#ctx?.agent.waitIdle(timeout) ?? Promise.resolve("idle")
  }

  compact(): Promise<void> {
    this.#plugin.assertLoaded()
    return this.#ctx?.agent.compact() ?? Promise.resolve()
  }
}
