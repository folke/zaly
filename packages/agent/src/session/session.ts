import type { Message } from "@zaly/ai"
import type { SessionStore } from "./store.ts"
import type {
  CustomEntry,
  MaskCheckpoint,
  PartialNode,
  SessionAction,
  SessionEvents,
  SessionInit,
  SessionMessage,
  SessionNode,
  SessionNodeView,
  SessionOptions,
  SessionSettings,
  SessionUpdate,
  SessionView,
} from "./types.ts"

import { Emitter, normPath } from "@zaly/shared"
import { zalyPaths } from "@zaly/shared/paths"
import { isDeepStrictEqual } from "node:util"
import { join } from "pathe"
import { uuidv7 } from "../utils/uuid.ts"
import { JsonlStore } from "./jsonl.ts"
import { MemoryStore } from "./memory.ts"

const VERSION = 3
export const BUILTIN_STATE = { settings: "session-settings" } as const
const SETTINGS = BUILTIN_STATE.settings

/**
 * Conversation DAG with a bounded active message projection and branch-relative state.
 * State nodes replace one value by kind; compactions checkpoint the state preceding
 * their retained tail so reload never needs to scan summarized history for state.
 * Session settings use the reserved `session-settings` kind.
 *
 * Designed so the loop, the persistor, the TUI, and any replay tool
 * all read from one source of truth and never mutate the DAG behind
 * each other's backs:
 *
 * - **Run loop** (`Agent`) calls `add()` on each new message and
 *   `compact()` on overflow.
 * - **TUI** subscribes to the `node` event for streaming render.
 * - **Persistor** is the `SessionStore` — `MemoryStore` for ephemeral
 *   sessions, `JsonlStore` for file-backed.
 *
 * Construction:
 *   - Use `await Session.load(opts)` for the recommended path — picks
 *     the right store (Memory if no path, JSONL if path).
 *   - For tests / direct embedding, `new Session({ store })` works with
 *     any pre-built store.
 */
export class Session<T extends SessionStore = SessionStore> extends Emitter<SessionEvents> {
  readonly #store: T
  #opts: SessionInit<T>
  #id: string
  #dir: string
  #settings: SessionSettings = {}
  #view: SessionView = { messages: [], nodes: new Map(), state: new Map() }
  #closed = false
  #started = false
  #path?: string
  #head?: string
  #mutations?: Promise<void>

  protected constructor(opts: SessionInit<T>) {
    super()
    this.#opts = opts
    this.#path = opts.path
    this.#store = opts.store
    this.#id = opts.defaults?.sessionId ?? uuidv7()
    this.#dir = normPath(opts.dir ?? join(zalyPaths.env.tmp, "sessions", this.#id))
  }

  /** Recommended one-step path: pick the right store backend, hydrate
   *  if applicable, return a ready-to-use session.
   *
   *  - `path` provided → `JsonlStore` (file-backed, hydrates from disk
   *    if the file exists, opens for append either way).
   *  - No `path` → `MemoryStore` (ephemeral, no persistence). */
  static async load<T extends SessionStore = SessionStore>(
    opts: SessionOptions<T> & { store: T }
  ): Promise<Session<T>>
  static async load(opts: SessionOptions & { path: string }): Promise<Session<JsonlStore>>
  static async load(opts?: SessionOptions & {}): Promise<Session<MemoryStore>>
  static async load(opts: SessionOptions = {}): Promise<Session> {
    const session = await Session.create(opts)
    await session.#rebuild()
    session.#id = session.#settings.sessionId ?? session.#id
    return session
  }

  private static async create(opts: SessionOptions = {}): Promise<Session> {
    const path = opts.path ? normPath(opts.path) : undefined
    const store: SessionStore =
      opts.store ?? (path ? await JsonlStore.load(path) : new MemoryStore())
    const init: SessionInit = { ...opts, path, store }
    return new Session(init)
  }

  /** Efficiently fetch the most recent user message by walking backward until we hit
   * a user message, without reconstructing the full chain. Useful for a session picker. */
  static async lastMessage(opts: SessionOptions = {}): Promise<Message<"user"> | undefined> {
    const session = await Session.create(opts)
    let ret: Message<"user"> | undefined
    await session.#chain({
      stop: (node) => {
        if (node.type === "message" && node.message.role === "user") {
          ret = node.message
          return true
        }
        return false
      },
    })
    void session.close()
    return ret
  }

  /** Copy the selected branch into an empty session without replaying its events. */
  async fork(target: Session, opts: { head?: string } = {}): Promise<void> {
    const head = opts.head ?? this.head
    if (this.#store === target.#store || (this.path && this.path === target.path))
      throw new Error("Cannot fork a session into itself")

    return target.#mutate(async () => {
      if (target.#closed) throw new Error("Session is closed")
      if (target.root) throw new Error("Fork target must be empty")
      if (head === undefined) return

      const nodes = await this.nodes({ head, scope: "branch" })
      if (nodes[0]?.uuid !== head) throw new Error(`Session node not found: ${head}`)
      const settings = nodes.find((node) => node.type === "state" && node.kind === SETTINGS)
      const data: SessionSettings = {
        ...(settings?.type === "state" ? settings.data : {}),
        ...target.#opts.defaults,
        sessionId: target.id,
      }
      if (data.cwd) data.cwd = normPath(data.cwd)
      if (data.workspace) data.workspace = normPath(data.workspace)

      for (const node of structuredClone(nodes.toReversed())) {
        // oxlint-disable-next-line no-await-in-loop
        await target.#store.write(node)
      }
      // Keep historical settings intact; only the fork's new head adopts destination settings.
      await target.#store.write({
        data,
        kind: SETTINGS,
        parentUuid: head,
        ts: Date.now(),
        type: "state",
        uuid: uuidv7(),
        v: VERSION,
      })
      await target.#rebuild()
    })
  }

  async #rebuild(): Promise<void> {
    const chain = await this.#chain()
    this.#view = chain
    this.#settings = chain.settings
  }

  // ── Read ──────────────────────────────────────────────────────────────

  /** Active conversation — chain from current head back to the most
   *  recent compact (exclusive), in chronological order. This is what
   *  the agent sees on the next request. */
  get messages(): readonly Message[] {
    return this.#view.messages
  }

  get maskCheckpoint(): MaskCheckpoint | undefined {
    return this.#view.maskCheckpoint
  }

  get id(): string {
    return this.#id
  }

  get dir(): string {
    return this.#dir
  }

  get path(): string | undefined {
    return this.#path
  }

  get started(): boolean {
    return this.#started
  }

  /** Current session settings, merged with defaults. */
  get settings(): SessionSettings {
    return { ...this.#opts.defaults, ...this.#settings }
  }

  async update(settings: SessionUpdate, opts?: { force?: boolean }): Promise<string> {
    return this.#mutate(() => this.#commit({ data: settings, kind: SETTINGS, type: "state" }, opts))
  }

  /** Start before the first non-marker node is committed. */
  async #autostart(): Promise<void> {
    if (!this.#started) await this.#start()
  }

  /** Write a `session-start` marker once per loaded Session instance.
   *  Subsequent calls only apply the supplied settings. */
  async start(settings?: SessionUpdate): Promise<string | undefined> {
    return this.#mutate(() => this.#start(settings))
  }

  async #start(settings?: SessionUpdate): Promise<string | undefined> {
    if (this.#started)
      return settings
        ? this.#commit({ data: settings, kind: SETTINGS, type: "state" })
        : this.#store.root?.uuid
    this.#started = true
    let action: SessionAction = "new"
    if (this.#view.nodes.size > 0)
      action = this.head === this.#store.root?.uuid ? "resume" : "checkout"
    await this.#commit({ action, type: "session-start" })
    void this.emit("start", { action })
    await this.#commit({ data: settings ?? {}, kind: SETTINGS, type: "state" })
    return this.#store.root?.uuid
  }

  /** Look up the decorated view for a node id — raw node plus the
   *  cumulative meta as of that node's position. Returns the
   *  message-typed view, or `undefined` if the id doesn't refer to a
   *  message in this session. */
  async node(id?: string | Message): Promise<(SessionNodeView & { type: "message" }) | undefined> {
    const m = typeof id === "string" ? { id } : id
    if (!m?.id) return undefined
    const ret = this.#view.nodes.get(m.id)
    return ret?.type === "message" ? ret : undefined
  }

  /** Current head uuid — the root of the store, which is the most
   *  recently appended node. */
  get head(): string | undefined {
    return this.#head ?? this.#store.root?.uuid
  }

  /** Search actual DAG nodes newest-first. Filters see migrated nodes without settings decoration. */
  async nodes(
    opts: {
      scope?: "active" | "branch" | "full"
      head?: string
      timeline?: boolean
      filter?: (node: SessionNode) => boolean
      limit?: number
    } = {}
  ): Promise<SessionNode[]> {
    const limit = opts.limit ?? Infinity
    if (limit <= 0) return []
    const ret: SessionNode[] = []
    if (opts.head && opts.scope !== "branch")
      throw new Error("Head override only allowed for branch scope")
    if (opts.timeline && (opts.scope ?? "active") !== "active")
      throw new Error("Timeline option only allowed for active scope")

    for await (const nodes of this.#findNodes(opts)) {
      for (const node of nodes) {
        this.#migrate(node)
        if (opts.filter?.(node) ?? true) {
          ret.push(node)
          if (ret.length >= limit) return ret
        }
      }
    }
    return ret
  }

  async *#findNodes(
    opts: {
      scope?: "active" | "branch" | "full"
      head?: string
      timeline?: boolean
    } = {}
  ): AsyncIterable<readonly SessionNode[]> {
    const scope = opts.scope ?? "active"
    if (scope === "active") {
      const nodes = [...this.#view.nodes.values()]
        .filter((node) => !opts.timeline || node.timeline !== false)
        .toReversed()
      yield nodes.map((node) => {
        const { settings: _settings, timeline: _timeline, ...raw } = node
        return raw
      })
    } else if (scope === "branch") {
      let cursor = opts.head ?? this.head
      while (cursor) {
        // oxlint-disable-next-line no-await-in-loop
        const node = await this.#store.get(cursor)
        if (!node) break
        yield [node]
        cursor = node.parentUuid
      }
    } else {
      yield* this.#store.scan()
    }
  }

  get root(): SessionNode | undefined {
    return this.#store.root
  }

  // ── Mutate ────────────────────────────────────────────────────────────

  /** Append a message. The new node is parented to the current head,
   *  head advances, and a `node` event fires. Optional `meta` carries
   *  usage / model / finish info — populate it for assistant turns
   *  the agent commits after a step. Returns the assigned uuid.
   *
   *  If `message.id` / `message.ts` are set (e.g. round-tripped from a
   *  prior load), they're used as the node's uuid / timestamp; otherwise
   *  fresh values are generated. The committed message always carries
   *  both — `m.id === node.uuid` and `m.ts === node.ts`. */
  async add(message: Message): Promise<string> {
    const uuid = message.id ?? uuidv7()
    const ts = message.ts ?? Date.now()
    const m = { ...message, id: uuid, ts }
    return this.#mutate(() => this.#commit({ message: m, type: "message" }))
  }

  /** Append timeline data outside model context. Advances the head and emits a node event. */
  async addCustom(entry: CustomEntry): Promise<string> {
    return this.#mutate(() => this.#commit({ ...entry, type: "custom" }))
  }

  /** Effective branch-relative state. Compaction checkpoints make this a direct lookup. */
  getState(kind: string): Record<string, unknown> | undefined {
    const data = this.#view.state.get(kind)?.data
    return data === undefined ? undefined : structuredClone(data)
  }

  /** Replace one branch-relative state value with a full JSON-serializable snapshot. */
  async setState(kind: string, data: Record<string, unknown>): Promise<string> {
    const snapshot = structuredClone(data)
    return this.#mutate(() => this.#commit({ data: snapshot, kind, type: "state" }))
  }

  /** Summarize an active prefix through a message ID, preserving everything
   *  appended after it. Boundary validation and tail calculation share the
   *  serialized commit with the new summary. Legacy tail-only calls remain
   *  supported. Original history stays in the store; state immediately before
   *  the retained tail is checkpointed inside the compact node. */
  async compact(opts: {
    trigger?: "manual" | "auto"
    preTokens?: number
    durationMs?: number
    /** Cancel a queued compaction before its commit begins. */
    signal?: AbortSignal
    /** Prefer an explicit boundary; tail-only calls remain supported. */
    to?: string
    /** Expected first message of the snapshot, including a prior summary if present. */
    from?: string
    tail?: number
    summary: Message<"system">
  }): Promise<string> {
    return this.#mutate(async () => {
      opts.signal?.throwIfAborted()
      let tail = opts.tail
      if (opts.to !== undefined) {
        const index = this.messages.findIndex((m) => m.id === opts.to)
        if (index === -1 || (opts.from !== undefined && this.messages[0]?.id !== opts.from)) {
          throw new Error("Compaction snapshot is no longer part of the active history")
        }
        tail = this.messages.length - index - 1
      }
      if (tail === undefined || !Number.isInteger(tail) || tail < 0) {
        throw new Error("Compaction requires a message boundary or a non-negative integer tail")
      }
      await this.#autostart()
      const kept = tail > 0 ? this.messages.slice(-tail) : []
      const boundary = kept[0]?.id
      const state = new Map<string, SessionNode<"state">>()
      if (boundary && boundary === this.#view.compact?.uuid) {
        // The summary precedes its tail in the message projection, not in DAG order.
        for (const node of this.#view.compact.state ?? []) state.set(node.kind, node)
      } else {
        for (const node of this.#view.nodes.values()) {
          if (node.uuid === boundary) break
          if (node.type === "state") {
            const { settings: _settings, timeline: _timeline, ...raw } = node
            state.delete(node.kind)
            state.set(node.kind, raw)
          }
        }
      }
      const compactUuid = await this.#commit({
        durationMs: opts.durationMs,
        from: opts.from,
        preTokens: opts.preTokens,
        state: [...state.values()],
        summary: opts.summary,
        tail,
        to: opts.to,
        trigger: opts.trigger ?? "manual",
        type: "compact",
      })
      await this.#rebuild()
      const node = this.#view.compact!
      void this.emit("compact", { node })
      return compactUuid
    })
  }

  async addMaskCheckpoint(opts: MaskCheckpoint): Promise<string> {
    return this.#mutate(async () => {
      this.#view.maskCheckpoint = opts
      return this.#commit({ ...opts, type: "mask-checkpoint" })
    })
  }

  async checkout(uuid: string): Promise<void> {
    return this.#mutate(async () => {
      if (this.#closed) throw new Error("Session is closed")
      if (!(await this.#store.get(uuid))) throw new Error(`Session node not found: ${uuid}`)
      this.#head = uuid
      await this.#rebuild()
      void this.emit("navigate", { head: this.head, messages: this.messages })
    })
  }

  /** Pre-active history of the current chain — messages from before
   *  the most recent compact (and earlier compacts), in chronological
   *  order. Useful for TUI scrollback that wants to render context the
   *  agent itself no longer sees.
   *
   *  `limit` truncates from the front (oldest), so the most recent
   *  history messages always make it through. */
  async branch(limit?: number): Promise<readonly Message[]> {
    const chain = await this.#chain({ active: false, limit })
    return chain.messages
  }

  /** Flush + close the underlying store. Subsequent writes throw. */
  async close(): Promise<void> {
    return this.#mutate(async () => {
      if (this.#closed) return
      this.#closed = true
      await this.#store.close?.()
      await this.emit("close").catch(() => {})
    })
  }

  // ── Internals ────────────────────────────────────────────────────────

  // Keep commits and view rebuilds together so appends cannot race a compaction.
  #mutate<R>(fn: () => Promise<R>): Promise<R> {
    const pending = this.#mutations ? this.#mutations.then(fn) : fn()
    const settled = pending.then(
      () => {},
      () => {}
    )
    this.#mutations = settled
    void settled.then(() => {
      if (this.#mutations === settled) this.#mutations = undefined
    })
    return pending
  }

  /** Atomically commit a node: register it in the store, update active
   *  messages, persist, and emit. Single chokepoint for all mutations. */
  async #commit(n: PartialNode, opts: { force?: boolean } = {}): Promise<string> {
    let node: SessionNode = {
      ...n,
      parentUuid: this.head,
      ts: n.type === "message" ? (n.message.ts ?? Date.now()) : Date.now(),
      uuid: n.type === "message" ? (n.message.id ?? uuidv7()) : uuidv7(),
      v: VERSION,
    }

    if (!this.#started && node.type !== "session-start") await this.#autostart()
    if (this.#closed) throw new Error("Session is closed")

    const next: SessionSettings = {
      ...this.#opts.defaults,
      ...this.#settings,
      ...(node.type === "state" && node.kind === SETTINGS ? node.data : {}),
      sessionId: this.#id,
    }
    if (next.cwd) next.cwd = normPath(next.cwd)
    if (next.workspace) next.workspace = normPath(next.workspace)

    if (node.type === "state") {
      const data = node.kind === SETTINGS ? next : node.data
      const previous = this.#view.state.get(node.kind)
      if (!opts.force && previous && isDeepStrictEqual(previous.data, data)) return previous.uuid
      node = { ...node, data }
    }

    node = { ...node, parentUuid: this.head }
    await this.#store.write(node)
    this.#head = undefined // invalidate head cache so it reflects the store's root on next read

    // Decorate the new node with cumulative meta and append to the
    // active chain view
    this.#view.nodes.set(node.uuid, { ...node, settings: next })
    if (node.type === "message") this.#view.messages.push(node.message)
    if (node.type === "state") {
      this.#view.state.delete(node.kind)
      this.#view.state.set(node.kind, node)
    }

    // Session settings retain their existing events while sharing the state-node format.
    if (node.type === "state" && node.kind === SETTINGS) {
      const prev = this.#settings
      this.#settings = next
      this.#emitChanges(prev)
    }

    void this.emit("node", { node })
    return node.uuid
  }

  #emitChanges(prev: SessionSettings): void {
    const next = this.#settings
    if (next.cwd && next.cwd !== prev.cwd) void this.emit("cwd", { cwd: next.cwd, prev: prev.cwd })
    if (next.modelId && next.modelId !== prev.modelId)
      void this.emit("model", { model: next.modelId, prev: prev.modelId })
    if (next.reasoning && next.reasoning !== prev.reasoning)
      void this.emit("reasoning", { effort: next.reasoning, prev: prev.reasoning })
  }

  /** Walk `parentUuid` from the given node back toward the root,
   *  returning the chain as decorated views (each with cumulative meta).
   *  The `active` flag controls what counts:
   *    - `true`      — only the active chain (stops at first compact /
   *                    session-start, with the kept tail spliced in via
   *                    the compact's `tail` field; summary projected into
   *                    messages while nodes retain the compact record).
   *    - `false`     — includes everything back to the root
   *  Returns chronological order. */
  async #chain(
    opts: {
      active?: boolean
      limit?: number
      uuid?: string
      stop?: (node: SessionNode) => boolean
    } = {}
  ): Promise<SessionView & { settings: SessionSettings }> {
    // Backward pass: collect raw nodes (new to old)
    const reverse: SessionNode[] = []
    let cursor = opts.uuid ?? this.head
    let limit = opts.limit ?? Infinity
    let compact: SessionNode<"compact"> | undefined
    const messageNodes: SessionNode<"message">[] = []
    let maskCheckpoint: SessionNode<"mask-checkpoint"> | undefined

    // Walk backward from the head until we hit a compact or the start, collecting nodes.
    while (cursor) {
      // eslint-disable-next-line no-await-in-loop
      const node = await this.#store.get(cursor)
      if (!node || (node.type === "message" && messageNodes.length + 1 > limit)) break
      this.#migrate(node)
      cursor = node.parentUuid
      reverse.push(node)
      // Keep track if the last mask-checkpoint, until we hit a compaction.
      if (node.type === "mask-checkpoint" && !compact && !maskCheckpoint) maskCheckpoint = node
      if (node.type === "message") messageNodes.push(node)
      if (node.type === "compact" && (opts.active ?? true)) {
        compact ??= node
        // Earlier compactions may contain part of the kept tail. Walk through
        // their preserved messages, but never resurrect their summarized history.
        limit = Math.min(limit, messageNodes.length + node.tail)
      }
      if (opts.stop?.(node)) break
      // A checkpoint is the complete baseline; older between-message state must not override it.
      if (compact?.state && messageNodes.length >= limit) break
    }

    // Checkpoint state precedes the retained tail; state changes in that tail win.
    const nodes = new Map<string, SessionNodeView>()
    const state = new Map<string, SessionNode<"state">>()
    let settings: SessionSettings = {}
    const append = (node: SessionNode, timeline?: boolean) => {
      if (nodes.has(node.uuid)) return
      if (node.type === "state") {
        state.delete(node.kind)
        state.set(node.kind, node)
        if (node.kind === SETTINGS) settings = node.data
      }
      nodes.set(node.uuid, { ...node, settings, timeline })
    }
    if ((opts.active ?? true) && compact?.state) {
      for (const node of compact.state) append(node, false)
    }
    for (const node of reverse.toReversed()) append(node)

    const messages: SessionMessage[] = []
    for (const n of messageNodes) {
      // add `id`, `ts` and `modelId` (if assistant turn) to the message
      const m = { ...n.message, id: n.uuid, ts: n.ts }
      if (m.role === "assistant") {
        // Add missing modelId to assistant messages if not present
        const s = nodes.get(n.uuid)?.settings ?? {}
        m.meta = { ...m.meta, modelId: m.meta?.modelId ?? s.modelId }
      }
      n.message = m
      const view = nodes.get(n.uuid)
      if (view?.type === "message") view.message = m
      messages.push(m)
    }

    // Add compaction summary as the first message
    if (compact) {
      messages.push({ ...compact.summary, id: compact.uuid, ts: compact.ts })
    }

    return {
      compact,
      maskCheckpoint,
      messages: messages.toReversed(),
      nodes,
      settings,
      state,
    }
  }

  #migrate(node: SessionNode): void {
    if (node.type === "compact") {
      for (const state of node.state ?? []) this.#migrate(state)
    }
    const version = node.v ?? 0
    if (version >= VERSION) return

    if (version < 1) {
      let message: Message | undefined
      if (node.type === "message") message = node.message
      else if (node.type === "compact") message = node.summary

      if (message) {
        if (message.kind === undefined && message.meta?.kind === undefined) {
          if (node.type === "compact") message.kind = "compaction-summary"
          else if (
            message.role === "system" &&
            Array.isArray(message.content) &&
            message.content[0]?.type === "meta" &&
            message.content[0].tag === "task"
          )
            message.kind = "task"
        }
        if ("hidden" in message || (message.meta && "hidden" in message.meta)) {
          const legacy = message as Message & { hidden?: boolean }
          const { hidden, ...meta } = message.meta ?? {}
          const wasHidden = typeof hidden === "boolean" ? hidden : legacy.hidden
          if (meta.visible === undefined && wasHidden !== undefined) meta.visible = !wasHidden
          delete legacy.hidden
          message.meta = meta
        }
        if (typeof message.meta?.kind === "string") {
          const { kind, ...meta } = message.meta
          message.kind ??= kind
          message.meta = meta
        }
      }
    }

    if (version < 2) {
      const legacy = node as unknown as {
        type: string
        settings: SessionSettings & { version?: number }
      }
      if (legacy.type === "session-settings") {
        const { version: _legacyVersion, ...data } = legacy.settings
        Object.assign(node, { data, kind: SETTINGS, type: "state" })
        Reflect.deleteProperty(node, "settings")
      }
    }
    if (version < 3) {
      const marker = node as { type: string; action?: SessionAction }
      if (marker.type === "session-resume") {
        marker.type = "session-start"
        marker.action = "resume"
      } else if (marker.type === "session-start") {
        marker.action ??= "new"
      }
    }
    node.v = VERSION
  }
}
