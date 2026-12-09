import type { Message, ReasoningEffort } from "@zaly/ai"
import type { Agent } from "../agent.ts"
import type { AgentEvents } from "../events.ts"
import type { ContextPressure } from "../types.ts"
import type { ToolStatOptions } from "./utils.ts"

import { toXml } from "@zaly/ai"
import { SUMMARY_HEADER, SUMMARY_PROMPT, SYSTEM_PROMPT } from "./prompt.ts"
import {
  extractBashUsage,
  extractConversation,
  extractFileUsage,
  formatBashUsage,
  formatFileUsage,
  messageTail,
} from "./utils.ts"

export type CompactionOptions = {
  enabled: boolean
  threshold?: number
  /** Prepare and apply automatic compaction without pausing the foreground loop. */
  backgroundEnabled?: boolean
  backgroundThreshold?: number
  /** Existing messages up to this many tokens will be preserved in the context */
  keepTokens: number
  maxToolResultLen: number
  summaryTokens: number
  bash: ToolStatOptions
  files: ToolStatOptions
  signal?: AbortSignal
  reasoning?: ReasoningEffort
  trigger?: "manual" | "auto"
  background?: boolean
}

const defaults: CompactionOptions = {
  backgroundEnabled: true,
  backgroundThreshold: 0.9,
  bash: { limit: 50, minCount: 2, minScore: 0.5, sort: "score" },
  enabled: true,
  files: { limit: 50, minCount: 1, minScore: 0.5, sort: "score" },
  keepTokens: 20_000,
  maxToolResultLen: 2000,
  reasoning: "low",
  summaryTokens: 10_000,
  threshold: 0.95,
}

export class Compaction {
  #opts: CompactionOptions
  #agent: Agent

  constructor(agent: Agent, opts: Partial<CompactionOptions> = {}) {
    this.#agent = agent
    this.#opts = { ...defaults, ...opts }
  }

  async #setup(session: Agent["session"], pressure: ContextPressure) {
    const snapshot = [...session.messages]
    if (!snapshot.length) return

    const nodes = await session.nodes()
    const messageIds = new Set(snapshot.map((m) => m.id).filter((id): id is string => !!id))

    const masker = await this.#agent.ctx.masker()
    this.#opts.signal?.throwIfAborted()
    const masked = masker ? await masker.mask(snapshot, pressure) : snapshot
    this.#opts.signal?.throwIfAborted()

    const tail = messageTail(masked, { keepTokens: this.#opts.keepTokens })
    const prefix = [...structuredClone(tail.length > 0 ? masked.slice(0, -tail.length) : masked)]
    let prefixSnapshot = snapshot.slice(0, prefix.length)

    const event: AgentEvents["compact-before"] = {
      active: structuredClone(snapshot),
      background: this.#opts.background ?? false,
      bashUsage: extractBashUsage(prefixSnapshot, this.#opts.bash),
      contextSize: pressure.used,
      fileUsage: extractFileUsage(prefixSnapshot, this.#opts.files),
      messages: prefix,
      nodes: structuredClone(nodes),
      signal: this.#opts.signal,
      trigger: this.#opts.trigger ?? "manual",
    }

    if (!(await this.#agent.emitSerial("compact-before", event))) return
    this.#opts.signal?.throwIfAborted()

    if (event.messages.length === 0) return

    const to =
      event.messages.findLast((m) => messageIds.has(m.id ?? ""))?.id ?? prefixSnapshot.at(-1)?.id
    if (!to) return
    const from = snapshot[0]?.id
    if (!from) throw new Error("Compaction snapshot messages must have IDs")

    prefixSnapshot = []
    for (const m of snapshot) {
      prefixSnapshot.push(m)
      if (m.id === to) break
    }

    return {
      bashUsage: extractBashUsage(prefixSnapshot, this.#opts.bash),
      contextSize: event.contextSize,
      fileUsage: extractFileUsage(prefixSnapshot, this.#opts.files),
      from,
      instructions: event.instructions,
      messages: event.messages,
      summary: event.summary,
      to,
    }
  }

  async compact(pressure: ContextPressure): Promise<void> {
    const now = performance.now()
    const { model, session } = this.#agent
    if (!model) throw new Error("model must be loaded to compact")

    const input = await this.#setup(session, pressure)
    if (!input) return

    const bashUsage = formatBashUsage(input.bashUsage)
    const fileUsage = formatFileUsage(input.fileUsage)

    let summary = input.summary

    if (!summary) {
      // Conversation summary is based on the older messages, not the tail — the tail is what we keep
      const conversation = extractConversation(input.messages, {
        maxToolResultLen: this.#opts.maxToolResultLen,
      })

      const instructions = input.instructions?.trim()
      const request: Message<"user"> = {
        content: [
          { text: conversation, type: "text" },
          { text: fileUsage, type: "text" },
          { text: bashUsage, type: "text" },
          ...(instructions
            ? [
                {
                  text: `Additional compaction instructions:\n${instructions}`,
                  type: "text" as const,
                },
              ]
            : []),
          { text: SUMMARY_PROMPT, type: "text" },
        ],
        role: "user",
      }

      summary = await this.#summarize(request, model, session.id)
      this.#opts.signal?.throwIfAborted()
    }

    // The bash + file usage tables are deterministic, ground-truth signals
    // — pricier to ask the model to reproduce than to copy verbatim. Carry
    // them through to the resumed agent so it has the same working-set
    // visibility the summarizer had, without paying for output tokens.
    const summaryMessage: Message<"system"> = {
      content: [
        { text: SUMMARY_HEADER, type: "text" },
        { text: toXml(summary, "compaction-summary", { indent: false }), type: "text" },
        { text: fileUsage, type: "text" },
        { text: bashUsage, type: "text" },
      ],
      kind: "compaction-summary",
      role: "system",
    }

    if (this.#agent.session !== session) throw new Error("Compaction session changed")
    await session.compact({
      durationMs: Math.round(performance.now() - now),
      from: input.from,
      preTokens: input.contextSize,
      signal: this.#opts.signal,
      summary: summaryMessage,
      to: input.to,
      trigger: this.#opts.trigger,
    })
    const masker = await this.#agent.ctx.masker()
    masker?.reset()
  }

  async #summarize(
    message: Message<"user">,
    model: NonNullable<Agent["model"]>,
    sessionId: string
  ): Promise<string> {
    const m = await model.stream(
      {
        messages: [message],
        prompt: [SYSTEM_PROMPT],
        sessionId,
      },
      {
        caching: false,
        maxTokens: this.#opts.summaryTokens,
        reasoning: this.#opts.reasoning,
        signal: this.#opts.signal,
      }
    )
    if (typeof m.content === "string") return m.content
    const parts = m.content.filter((p) => p.type === "text").map((p) => p.text)
    return parts.join("\n")
  }
}
