import type { Agent, AgentStatus } from "@zaly/agent"
import type { ReasoningEffort, ToolCallPart } from "@zaly/ai"
import type { Accessor, Signal } from "@zaly/tui"
import type { AcpBranchSession } from "../acp/backend.ts"
import type { App } from "./app.ts"

import { toError } from "@zaly/shared"
import { memo, signal } from "@zaly/tui"
import { SIDE_BRANCH_SYSTEM_HINT } from "../acp/backend.ts"
import { REASONING_EFFORTS } from "../types.ts"
import { normalizeCopyText } from "./copy-history.ts"

/** Highest reasoning effort a `/btw` side branch starts at. */
export const BTW_MAX_REASONING: ReasoningEffort = "medium"

function reasoningRank(id: string): number {
  return REASONING_EFFORTS.indexOf(id as ReasoningEffort)
}

/**
 * Side questions want a quick answer more than deep reasoning, so a branch
 * starts at the parent's level capped at {@link BTW_MAX_REASONING}. `available`
 * lists the levels an ACP agent offers, so the cap lands on one it accepts. A
 * level outside the known scale, or one no offered level can lower, is kept.
 */
export function capBtwReasoning(level: ReasoningEffort): ReasoningEffort
export function capBtwReasoning(
  level: string | undefined,
  available?: readonly string[]
): string | undefined
export function capBtwReasoning(
  level: string | undefined,
  available?: readonly string[]
): string | undefined {
  if (level === undefined) return undefined
  const max = reasoningRank(BTW_MAX_REASONING)
  if (reasoningRank(level) <= max) return level
  if (!available) return BTW_MAX_REASONING
  // `off` is skipped: capping should lower the effort, not switch thinking off.
  const lower = available.filter((id) => reasoningRank(id) > 0 && reasoningRank(id) <= max)
  return lower.toSorted((a, b) => reasoningRank(b) - reasoningRank(a))[0] ?? level
}

export type BtwBranchStatus = "creating" | "error" | "idle" | "running-tools" | "streaming"

export type BtwToolItem = {
  callId: string
  name: string
  status: "done" | "error" | "running"
  title: string
}

export type BtwUserEntry = {
  id: string
  kind: "user"
  text: string
}

export type BtwAssistantEntry = {
  error: Signal<string | undefined>
  id: string
  kind: "assistant"
  pending: Signal<boolean>
  reasoning: Signal<string>
  text: Signal<string>
  tools: Signal<readonly BtwToolItem[]>
}

export type BtwEntry = BtwAssistantEntry | BtwUserEntry

export type BtwTransportCallbacks = {
  onReasoningDelta: (delta: string) => void
  onStatus: (status: "idle" | "running-tools" | "streaming") => void
  onTextDelta: (delta: string) => void
  onTool: (tool: BtwToolItem) => void
}

export type BtwTransport = {
  readonly forked: boolean
  readonly label: string
  close: () => Promise<void>
  prompt: (text: string, callbacks: BtwTransportCallbacks) => Promise<string>
  stop: () => void
}

export type BtwTransportFactory = () => Promise<BtwTransport>

export type BtwCommandParsed =
  | { inline?: boolean; mode: "close" }
  | { inline?: boolean; mode: "list" }
  | { inline?: boolean; mode: "new"; prompt?: string }
  | { inline?: boolean; mode: "open"; prompt?: string }

const LOCAL_MUTATING_TOOLS = new Set(["edit", "patch", "write"])
const DEFAULT_CONTEXT_MAX_CHARS = 6000
const TITLE_MAX_CHARS = 36

/**
 * Parse raw `/btw ...` arguments without choking on dashes, quotes, or code
 * snippets inside free-form user questions. Only leading control flags
 * (`--new`/`-n`, `--list`/`-l`, `--close`/`-c`, `--inline`/`-i`) are consumed
 * as subcommands.
 */
export function parseBtwCommandArgs(rawArgs?: string): BtwCommandParsed {
  let remaining = rawArgs?.trim() ?? ""
  if (!remaining) return { mode: "open" }

  let inline = false
  let mode: BtwCommandParsed["mode"] = "open"

  while (remaining) {
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(remaining)
    if (!match) break
    const head = match[1]!.toLowerCase()
    const rest = match[2] ? match[2].trim() : ""
    if (head === "--inline" || head === "-i") {
      inline = true
      remaining = rest
      continue
    }
    if ((head === "--new" || head === "-n") && mode === "open") {
      mode = "new"
      remaining = rest
      continue
    }
    if ((head === "--list" || head === "-l") && mode === "open") {
      mode = "list"
      remaining = rest
      continue
    }
    if ((head === "--close" || head === "-c") && mode === "open") {
      mode = "close"
      remaining = rest
      continue
    }
    break
  }

  const prompt = remaining || undefined
  const inlineField = inline ? { inline: true as const } : {}
  if (mode === "list") return { ...inlineField, mode: "list" }
  if (mode === "close") return { ...inlineField, mode: "close" }
  if (mode === "new") return { ...inlineField, mode: "new", ...(prompt ? { prompt } : {}) }
  return { ...inlineField, mode: "open", ...(prompt ? { prompt } : {}) }
}

/**
 * Summarize the first user prompt in a side branch into a concise tab/picker title.
 */
export function formatBranchTitle(prompt: string, maxChars = TITLE_MAX_CHARS): string {
  const oneLine = prompt.replace(/\s+/g, " ").trim()
  if (!oneLine) return "New branch"
  if (oneLine.length <= maxChars) return oneLine
  return `${oneLine.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

/**
 * Collect a compact chronological excerpt of the main conversation for custom
 * ACP agents that do not advertise `sessionCapabilities.fork`.
 */
export function buildMainContextExcerpt(
  app: Pick<App, "copyHistory">,
  maxChars = DEFAULT_CONTEXT_MAX_CHARS
): string | undefined {
  const targets = app.copyHistory.listTargets()
  if (targets.length === 0) return undefined

  const chunks: string[] = []
  let used = 0
  for (let i = targets.length - 1; i >= 0; i -= 1) {
    const entry = targets[i]!
    const body = normalizeCopyText(entry.getText())
    if (!body) continue
    const role = entry.kind === "user" ? "User" : "Assistant"
    const block = `[${role}]\n${body}`
    if (used + block.length > maxChars && chunks.length > 0) break
    const clipped =
      block.length > maxChars ? `${block.slice(0, Math.max(20, maxChars - 1))}…` : block
    chunks.push(clipped)
    used += clipped.length + 2
    if (used >= maxChars) break
  }
  if (chunks.length === 0) return undefined
  return chunks.toReversed().join("\n\n")
}

function summarizeLocalToolCall(call: ToolCallPart): string {
  if (call.params && typeof call.params === "object" && !Array.isArray(call.params)) {
    const rec = call.params as Record<string, unknown>
    for (const key of ["path", "file", "pattern", "query", "command", "url"]) {
      const val = rec[key]
      if (typeof val === "string" && val.trim()) {
        const clean = val.trim().replace(/\s+/g, " ")
        return `${call.name} ${clean.length > 48 ? `${clean.slice(0, 47)}…` : clean}`
      }
    }
  }
  return call.name
}

/**
 * Create a side-branch transport over the active ACP connection using
 * `session/fork` (with automatic `session/new` + context excerpt fallback).
 */
export async function createAcpBtwTransport(app: App): Promise<BtwTransport> {
  const acp = app.acp
  if (!acp) throw new Error("ACP backend is not connected")
  const fallbackContext = acp.supportsForkSession ? undefined : buildMainContextExcerpt(app)
  const reasoning = capBtwReasoning(
    acp.currentReasoningId,
    acp.listReasoningLevels().map((r) => r.id)
  )
  const branch: AcpBranchSession = await acp.createBranchSession({
    fallbackContext,
    ...(reasoning ? { reasoning } : {}),
    systemHint: SIDE_BRANCH_SYSTEM_HINT,
  })
  return {
    close: () => branch.close(),
    forked: branch.forked,
    label: acp.agent.label,
    prompt: async (text, callbacks) => {
      const onText = ({ delta }: { delta: string }) => callbacks.onTextDelta(delta)
      const onReasoning = ({ delta }: { delta: string }) => callbacks.onReasoningDelta(delta)
      const onStatus = ({ status }: { status: "idle" | "running-tools" | "streaming" }) =>
        callbacks.onStatus(status)
      const onTool = (ev: {
        call: ToolCallPart
        status: "done" | "error" | "running"
        title: string
      }) => {
        callbacks.onTool({
          callId: ev.call.id,
          name: ev.call.name,
          status: ev.status,
          title: ev.title,
        })
      }
      branch
        .on("text-delta", onText)
        .on("reasoning-delta", onReasoning)
        .on("status", onStatus)
        .on("tool", onTool)
      try {
        return await branch.prompt(text)
      } finally {
        branch
          .off("text-delta", onText)
          .off("reasoning-delta", onReasoning)
          .off("status", onStatus)
          .off("tool", onTool)
      }
    },
    stop: () => branch.stop(),
  }
}

/**
 * Create a side-branch transport for built-in (non-ACP) Zaly by forking the
 * parent `Session` into an ephemeral in-memory `Session` and running a
 * read-only `Agent` against it so the main conversation stays untouched.
 */
export async function createLocalBtwTransport(app: App): Promise<BtwTransport> {
  const [{ createAgent }, { Session }] = await Promise.all([
    import("@zaly/agent"),
    import("@zaly/agent/session"),
  ])
  const parent = app.agent
  const sideSession = await Session.load()
  await parent.session.fork(sideSession)

  const ctx = app.ctx
  const settings = ctx.config.$
  const sideAgent: Agent = await createAgent({
    allow: async (req) => {
      if (req.access.kind === "write") return false
      const { allow } = await import("./permissions.ts")
      return allow(req, app)
    },
    auth: async () => ctx.auth(),
    bash: settings.system.bash,
    compaction: () => ctx.$.compaction,
    cwd: parent.ctx.cwd,
    env: () => ({
      ...ctx.systemEnv,
      ...ctx.$.bash.env,
      AGENT: "1",
      AI_AGENT: "zaly",
      ZALY: "1",
    }),
    loadModel: async (id) => {
      const m = await ctx.loadModel(id, { notify: false })
      if (!m) throw new Error(`Failed to load model \`${id}\``)
      return m
    },
    logger: ctx.logger.child("btw-agent"),
    mask: () => ctx.$.masking,
    model: parent.model,
    permissions: () => ({
      ...ctx.$.permissions,
      preset: "readonly",
      projectConfigDir: ctx.config.project.dir,
      root: ctx.config.paths.root,
    }),
    prompt: async () => {
      const prompts = await ctx.prompts()
      const model = sideAgent.ctx.model ?? parent.model
      const rendered = model
        ? await prompts.render({
            cwd: sideAgent.ctx.cwd,
            model,
            session: sideAgent.ctx.session,
          })
        : []
      return [...rendered.map((p) => p.text), SIDE_BRANCH_SYSTEM_HINT]
    },
    request: {
      reasoning: capBtwReasoning(parent.ctx.reasoning),
    },
    search: () => ctx.$.search,
    session: sideSession,
    tools: async () => {
      const tools = await ctx.tools()
      const base = await tools.load()
      return [...base, ...ctx.mcp.tools()].filter((t) => !LOCAL_MUTATING_TOOLS.has(t.name))
    },
  })

  if (parent.model && !sideAgent.model) {
    sideAgent.ctx.model = parent.model
  }

  return {
    close: async () => {
      sideAgent.stop()
      await sideAgent.dispose()
    },
    forked: true,
    label: parent.model?.id ?? "zaly",
    prompt: async (text, callbacks) => {
      let replyText = ""
      const onStream = ({ event }: { event: { delta?: string; type: string } }) => {
        if (event.type === "text-delta" && event.delta) {
          replyText += event.delta
          callbacks.onTextDelta(event.delta)
        } else if (event.type === "reasoning-delta" && event.delta) {
          callbacks.onReasoningDelta(event.delta)
        }
      }
      const onToolCalls = ({ calls }: { calls: ToolCallPart[] }) => {
        for (const call of calls) {
          callbacks.onTool({
            callId: call.id,
            name: call.name,
            status: "running",
            title: summarizeLocalToolCall(call),
          })
        }
      }
      const onToolResult = ({
        call,
        result,
      }: {
        call: ToolCallPart
        result: { isError?: boolean }
      }) => {
        callbacks.onTool({
          callId: call.id,
          name: call.name,
          status: result.isError ? "error" : "done",
          title: summarizeLocalToolCall(call),
        })
      }
      const onStatus = ({ status }: { status: AgentStatus }) => {
        if (status === "running-tools") callbacks.onStatus("running-tools")
        else if (status === "streaming" || status === "compacting") callbacks.onStatus("streaming")
        else callbacks.onStatus("idle")
      }

      sideAgent
        .on("stream-event", onStream)
        .on("tool-calls", onToolCalls)
        .on("tool-result", onToolResult)
        .on("status", onStatus)
      try {
        sideAgent.send({ content: text, role: "user" })
        await sideAgent.waitIdle()
        const stop = sideAgent.lastStop
        if (stop?.kind === "error") {
          throw stop.error ?? new Error(stop.reason ?? "Side branch turn failed")
        }
        return replyText.trim()
      } finally {
        sideAgent
          .off("stream-event", onStream)
          .off("tool-calls", onToolCalls)
          .off("tool-result", onToolResult)
          .off("status", onStatus)
      }
    },
    stop: () => sideAgent.stop(),
  }
}

export function createDefaultBtwTransportFactory(app: App): BtwTransportFactory {
  return () => (app.acp ? createAcpBtwTransport(app) : createLocalBtwTransport(app))
}

/**
 * Reactive model for one multi-turn side-branch conversation.
 */
export class BtwBranch {
  readonly id: number
  readonly createdAt = Date.now()
  readonly #factory: BtwTransportFactory
  readonly #title = signal("New branch")
  readonly #entries = signal<readonly BtwEntry[]>([])
  readonly #status = signal<BtwBranchStatus>("creating")
  readonly #activeTool = signal<string | undefined>(undefined)
  readonly #forked = signal(true)
  readonly #label = signal("")
  readonly #lastError = signal<string | undefined>(undefined)
  readonly #queuedCount = signal(0)
  readonly #revision = signal(0)

  #transport?: BtwTransport
  #initPromise?: Promise<BtwTransport>
  #queue: string[] = []
  #draining?: Promise<void>
  #disposed = false
  #nextEntryId = 1
  #hasCustomTitle = false

  readonly turnCount: Accessor<number>

  constructor(id: number, factory: BtwTransportFactory) {
    this.id = id
    this.#factory = factory
    this.turnCount = memo(() => this.#entries.get().filter((e) => e.kind === "user").length)
    // Start forking immediately so the branch captures the current main-thread point right away.
    void this.#ensureTransport().catch(() => {})
  }

  get title(): string {
    return this.#title.get()
  }

  get entries(): readonly BtwEntry[] {
    return this.#entries.get()
  }

  get status(): BtwBranchStatus {
    return this.#status.get()
  }

  get busy(): boolean {
    const s = this.#status.get()
    return s === "creating" || s === "streaming" || s === "running-tools"
  }

  get activeTool(): string | undefined {
    return this.#activeTool.get()
  }

  get forked(): boolean {
    return this.#forked.get()
  }

  get label(): string {
    return this.#label.get()
  }

  get lastError(): string | undefined {
    return this.#lastError.get()
  }

  get queuedCount(): number {
    return this.#queuedCount.get()
  }

  get revision(): number {
    return this.#revision.get()
  }

  get disposed(): boolean {
    return this.#disposed
  }

  #touch(): void {
    this.#revision.set((n) => n + 1)
  }

  async #ensureTransport(): Promise<BtwTransport> {
    if (this.#disposed) throw new Error("Branch is closed")
    if (this.#transport) return this.#transport
    if (!this.#initPromise) {
      this.#status.set("creating")
      this.#lastError.set(undefined)
    }
    this.#initPromise ??= this.#factory()
      .then((transport) => {
        if (this.#disposed) {
          void transport.close().catch(() => {})
          throw new Error("Branch was closed while initializing")
        }
        this.#transport = transport
        this.#forked.set(transport.forked)
        this.#label.set(transport.label)
        if (!this.#draining && this.#queue.length === 0 && this.#status.get() === "creating") {
          this.#status.set("idle")
        }
        this.#touch()
        return transport
      })
      .catch((error) => {
        this.#initPromise = undefined
        const msg = toError(error).message
        if (!this.#disposed) {
          this.#lastError.set(msg)
          this.#status.set("error")
          this.#touch()
        }
        throw toError(error)
      })
    return this.#initPromise
  }

  send(text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed || this.#disposed) return Promise.resolve()
    if (!this.#hasCustomTitle) {
      this.#hasCustomTitle = true
      this.#title.set(formatBranchTitle(trimmed))
    }
    this.#queue.push(trimmed)
    this.#queuedCount.set(this.#queue.length)
    if (this.#status.get() === "idle" || this.#status.get() === "error") {
      this.#status.set("streaming")
    }
    this.#touch()
    this.#draining ??= this.#drain().finally(() => {
      this.#draining = undefined
    })
    return this.#draining
  }

  async #drain(): Promise<void> {
    while (this.#queue.length > 0 && !this.#disposed) {
      const promptText = this.#queue.shift()!
      this.#queuedCount.set(this.#queue.length)

      const userEntry: BtwUserEntry = {
        id: `btw-${this.id}-u-${this.#nextEntryId++}`,
        kind: "user",
        text: promptText,
      }
      const assistantEntry: BtwAssistantEntry = {
        error: signal<string | undefined>(undefined),
        id: `btw-${this.id}-a-${this.#nextEntryId++}`,
        kind: "assistant",
        pending: signal(true),
        reasoning: signal(""),
        text: signal(""),
        tools: signal<readonly BtwToolItem[]>([]),
      }
      this.#entries.set((prev) => [...prev, userEntry, assistantEntry])
      this.#lastError.set(undefined)
      this.#activeTool.set(undefined)
      this.#touch()

      try {
        // oxlint-disable-next-line no-await-in-loop
        const transport = await this.#ensureTransport()
        if (this.disposed) break
        this.#status.set("streaming")
        this.#touch()

        // oxlint-disable-next-line no-await-in-loop
        await transport.prompt(promptText, {
          onReasoningDelta: (delta) => {
            if (this.disposed) return
            assistantEntry.reasoning.set((prev) => prev + delta)
            this.#touch()
          },
          onStatus: (status) => {
            if (this.disposed) return
            this.#status.set(status)
            if (status !== "running-tools") this.#activeTool.set(undefined)
            this.#touch()
          },
          onTextDelta: (delta) => {
            if (this.disposed) return
            assistantEntry.text.set((prev) => prev + delta)
            this.#touch()
          },
          onTool: (tool) => {
            if (this.disposed) return
            assistantEntry.tools.set((prev) => {
              const idx = prev.findIndex((item) => item.callId === tool.callId)
              if (idx === -1) return [...prev, tool]
              const next = [...prev]
              next[idx] = tool
              return next
            })
            if (tool.status === "running") {
              this.#activeTool.set(tool.title)
              this.#status.set("running-tools")
            } else if (this.#activeTool.get() === tool.title) {
              this.#activeTool.set(undefined)
            }
            this.#touch()
          },
        })
      } catch (error) {
        const msg = toError(error).message
        assistantEntry.error.set(msg)
        this.#lastError.set(msg)
        this.#status.set("error")
        this.#queue.length = 0
        this.#queuedCount.set(0)
      } finally {
        assistantEntry.pending.set(false)
        this.#activeTool.set(undefined)
        if (!this.disposed && this.#status.get() !== "error" && this.#queue.length === 0) {
          this.#status.set("idle")
        }
        this.#touch()
      }
    }
  }

  stop(): void {
    this.#queue.length = 0
    this.#queuedCount.set(0)
    this.#transport?.stop()
    this.#touch()
  }

  lastAssistantText(): string | undefined {
    const entries = this.#entries.get()
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]!
      if (entry.kind !== "assistant") continue
      const text = normalizeCopyText(entry.text.get())
      if (text) return text
    }
    return undefined
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    this.#queue.length = 0
    this.#queuedCount.set(0)
    const transport = this.#transport
    this.#transport = undefined
    if (transport) {
      transport.stop()
      await transport.close().catch(() => {})
    }
  }
}
