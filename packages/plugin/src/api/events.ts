import type { Agent, AgentContextEvents, AgentEvents, TasksEvents } from "@zaly/agent"
import type { Session, SessionEvents } from "@zaly/agent/session"
import type {
  EmitArgs,
  EventMap,
  EventOf,
  EventType,
  ListenerCtx,
  ListenerOpts,
} from "@zaly/shared"
import type { LogLevel } from "@zaly/shared/logger"
import type { Plugin } from "../host/plugin.ts"
import type { PluginHostEvents } from "../host/types.ts"
import type { PluginApi } from "./api.ts"
import type { SessionSnapshot } from "./session.ts"

import { Emitter, toError } from "@zaly/shared"

type WrappedEvent<M extends EventMap, E extends EventType<M>> = {
  event?: (data: EventOf<M, E>) => object
  abortable?: boolean
  abortOnError?: boolean
  desc?: string
  mutable?: boolean
  notify?: LogLevel | false
}

type Payload<M extends EventMap, E extends EventType<M>, O> = O extends {
  event: (data: never) => infer T extends object
}
  ? T
  : M[E]

type Source = "agent" | "context" | "session" | "tasks" | "custom" | "host" | "terminal"

type EventDefinition<P extends object> = {
  source: Source
  type: string
  event: (data: object) => P
  abortable: boolean
  abortOnError: boolean
  desc?: string
  mutable: boolean
  notify: LogLevel | false
}

function eventSource<M extends EventMap>(source: Source) {
  return <E extends EventType<M>, const O extends WrappedEvent<M, E> = {}>(type: E, options?: O) =>
    ({
      ...options,
      abortOnError: options?.abortOnError ?? false,
      abortable: options?.abortable ?? false,
      event: (data: object) =>
        (options?.event ? options.event(data as EventOf<M, E>) : data) as Payload<M, E, O>,
      mutable: options?.mutable ?? false,
      notify: options?.notify ?? "warn",
      source,
      type,
    }) as unknown as EventDefinition<Payload<M, E, O>> & Omit<O, "event">
}

const agentEvent = eventSource<AgentEvents>("agent")
const contextEvent = eventSource<AgentContextEvents>("context")
const sessionEvent = eventSource<SessionEvents>("session")
const taskEvent = eventSource<TasksEvents>("tasks")
const hostEvent = eventSource<PluginHostEvents>("host")
const terminalEvent = eventSource<{ blur: {}; focus: {} }>("terminal")

function sessionSnapshot(session: Session): SessionSnapshot {
  return Object.freeze({
    dir: session.dir,
    head: session.head,
    id: session.id,
    path: session.path,
    workspace: session.settings.workspace,
  })
}

const events = {
  /**
   * Awaited before the model request. Mutate or replace `prompt`, or `messages` for
   * this request; stored messages are unaffected.
   */
  "agent:context": agentEvent("context", {
    event: (data: AgentEvents["context"]) =>
      data as Pick<AgentEvents["context"], "prompt" | "messages" | "signal">,
    mutable: true,
  }),
  /** Reports the new and previous working directories. Not awaited. */
  "agent:cwd": contextEvent("cwd"),
  /**
   * Reports the stop kind, usage, and final status after a run ends. Not awaited and cannot
   * extend the run.
   */
  "agent:end": agentEvent("stop"),
  /**
   * Awaited before queued messages and tool-result batches are persisted. For a successful
   * provider response, runs before tool-call hooks and any persistence. Edit or replace
   * `message`, preserving its role and required metadata. Not abortable.
   */
  "agent:message-end": agentEvent("message-end", { mutable: true }),
  /**
   * Awaited before processing a queued message, tool-result batch, or provider response.
   * Carries a detached snapshot; provider responses start empty.
   */
  "agent:message-start": agentEvent("message-start", {
    event: (data: AgentEvents["message-start"]) => ({ message: structuredClone(data.message) }),
  }),
  /**
   * Detached assembled response snapshots during streaming. Listeners do not hold up the
   * stream, but finish before successful message finalization.
   */
  "agent:message-update": agentEvent("message-update", {
    event: (data: AgentEvents["message-update"]) => ({ message: structuredClone(data.message) }),
  }),
  /** Reports the new and previous model after the agent context changes. Not awaited. */
  "agent:model": contextEvent("model"),
  /** Reports changes to effective reasoning effort, including on model switches. Not awaited. */
  "agent:reasoning": contextEvent("reasoning"),
  /** Awaited once per run after initialization and before the first turn. */
  "agent:start": agentEvent("start"),
  /** Reports the new agent status after a transition. Not awaited. */
  "agent:status": agentEvent("status"),
  /** Awaited after a step returns its outcome, before the turn decides what to do next. */
  "agent:step-end": agentEvent("step-end"),
  /** Awaited before the turn attempts a step (one model request and any tool processing). */
  "agent:step-start": agentEvent("step-start"),
  /**
   * Detached final task snapshot on settlement, including queued cancellation without a start
   * event. Not awaited.
   */
  "agent:task-end": taskEvent("task-settled", {
    event: (data: TasksEvents["task-settled"]) => ({ task: structuredClone(data.task) }),
  }),
  /**
   * Detached task snapshot when execution starts after validation and preflight. Not awaited.
   */
  "agent:task-start": taskEvent("task-start", {
    event: (data: TasksEvents["task-start"]) => ({ task: structuredClone(data.task) }),
  }),
  /**
   * Detached non-final task snapshot on progress, including renderer-only updates. Not awaited.
   */
  "agent:task-update": taskEvent("task-progress", {
    event: (data: TasksEvents["task-progress"]) => ({ task: structuredClone(data.task) }),
  }),
  /**
   * Awaited before a validated tool call is persisted. Changed `params` are revalidated;
   * aborting or throwing blocks execution.
   */
  "agent:tool-call": agentEvent("tool-call", {
    abortOnError: true,
    abortable: true,
    desc: "Tool call",
    mutable: true,
  }),
  /**
   * Awaited before each model-facing result delivery, including polls and background
   * completions. Changes to `result` affect only delivery; the original `partial` flag is
   * preserved. Not abortable.
   */
  "agent:tool-result": agentEvent("tool-result-before", { mutable: true }),
  /**
   * Awaited after a turn finishes, before the run decides whether to continue. `continue` is a
   * live read-only prediction, not a way to request continuation.
   */
  "agent:turn-end": agentEvent("turn-end"),
  /** Awaited at the start of each turn, before it attempts any steps. */
  "agent:turn-start": agentEvent("turn-start"),
  /** Awaited after the current session's store closes. Cannot cancel closing. */
  "session:close": sessionEvent("close"),
  /**
   * Reports the committed compaction node after the active message view is rebuilt. Not
   * awaited.
   */
  "session:compact": sessionEvent("compact"),
  /**
   * Awaited before agent compaction generates or commits a summary. Edit `messages` or
   * `instructions`, supply a `summary`, or abort to skip compaction.
   */
  "session:compact-before": agentEvent("compact-before", { abortable: true, mutable: true }),
  /** Reports a newly committed node, not historical nodes. Not awaited. */
  "session:node": sessionEvent("node"),
  /**
   * The active session and branch are available through `api.session`. Fires on startup,
   * plugin reload, and successful session switches or checkouts, after listeners are bound.
   * Does not imply model readiness or completed replay.
   */
  "session:ready": hostEvent("session:ready", {
    event: (
      data: PluginHostEvents["session:ready"]
    ):
      | PluginHostEvents["session:ready"]
      | {
          trigger: "switch"
          action: AgentContextEvents["session"]["action"]
          signal: AbortSignal
        } => data,
  }),
  /**
   * Awaited before an explicit session switch or checkout, not initial startup.
   * Inspect read-only session snapshots, or abort to leave the current state intact.
   */
  "session:switch": contextEvent("switch-session", {
    abortable: true,
    desc: "Switch session",
    event: ({ head, prev, session }: AgentContextEvents["switch-session"]) => ({
      head,
      prev: prev ? sessionSnapshot(prev) : undefined,
      session: sessionSnapshot(session),
    }),
  }),
  /** The terminal window or tab lost focus. Not awaited. Not emitted in headless mode. */
  "terminal:blur": terminalEvent("blur"),
  /** The terminal window or tab gained focus. Not awaited. Not emitted in headless mode. */
  "terminal:focus": terminalEvent("focus"),
}

type CustomEvents = { custom: { name: `custom:${string}`; data: unknown } }
const custom = new Emitter<CustomEvents>()
const customEvent = eventSource<CustomEvents>("custom")("custom")

type PayloadOf<D> = D extends EventDefinition<infer P> ? P : never
type BuiltinEventType = keyof typeof events

export type PluginEvents = { [K in BuiltinEventType]: PayloadOf<(typeof events)[K]> } & Record<
  `custom:${string}`,
  { data: unknown }
>
type Events = Emitter<PluginEvents>
export type ApiEventType = keyof PluginEvents
export type AbortableEventType = {
  [K in BuiltinEventType]: (typeof events)[K] extends { abortable: true } ? K : never
}[BuiltinEventType]

function definitionFor(type: ApiEventType) {
  return type.startsWith("custom:") ? customEvent : events[type as BuiltinEventType]
}

type EventPayload<T extends ApiEventType> = T extends BuiltinEventType
  ? (typeof events)[T] extends { mutable: true }
    ? PluginEvents[T]
    : Readonly<PluginEvents[T]>
  : Readonly<PluginEvents[T]>

type AbortEvent = { readonly abort: (reason?: string) => void; readonly signal: AbortSignal }

export type ApiEvent<T extends ApiEventType = ApiEventType> = T extends ApiEventType
  ? { readonly type: T } & EventPayload<T> & (T extends AbortableEventType ? AbortEvent : {})
  : never

export type Listener<T extends ApiEventType> = (
  event: ApiEvent<T>,
  ctx: PluginApi
) => void | Promise<void>

type WrappedListener<T extends ApiEventType> = (
  data: EventOf<PluginEvents, T>,
  e: Events,
  ctx: ListenerCtx
) => void | Promise<void>

const ANY = Symbol("any")

/** Subscribe to live host events and exchange transient custom events with other plugins. */
export class EventsApi {
  #emitter: Events = new Emitter<PluginEvents>()
  #plugin: Plugin
  #session?: Session
  #sessionController?: AbortController
  #sources = new WeakMap<object, ListenerCtx>()
  #wrapped = new Map<ApiEventType | typeof ANY, WeakMap<Listener<any>, WrappedListener<any>>>()

  /** @internal */
  constructor(plugin: Plugin) {
    plugin.assertActive()
    this.#plugin = plugin
    this.#emitter.onEmitError = (error) => plugin.logger.error("Error in event listener:", error)

    if (plugin.agent) {
      this.#attachAgent(plugin.agent)
    } else {
      plugin.host.events.once("agent", ({ agent }) => this.#attachAgent(agent), {
        signal: plugin.signal,
      })
    }

    this.#attach(custom, "custom")
    this.#attach(plugin.host.events, "host")
    plugin.host.renderer?.input.on(
      "terminal-focus",
      ({ gained }, _, ctx) => this.#forward(gained ? "terminal:focus" : "terminal:blur", {}, ctx),
      { signal: plugin.signal }
    )
  }

  #attachAgent(agent: Agent) {
    this.#attach(agent, "agent")
    this.#attach(agent.tasks, "tasks")
    this.#attach(agent.ctx, "context")
    this.#attachSession(agent.ctx.session)
    agent.ctx.on(
      "session",
      ({ action, session }, _, { signal }) => {
        this.#attachSession(session)
        return this.#emitter.emit("session:ready", { action, signal, trigger: "switch" })
      },
      { signal: this.#plugin.signal }
    )
  }

  #attach<M extends EventMap>(
    emitter: Pick<Emitter<M>, "onAny">,
    source: Source,
    signal = this.#plugin.signal
  ) {
    const definitions = new Map(
      Object.entries(events)
        .filter(([, definition]) => definition.source === source)
        .map(([type, definition]) => [
          definition.type,
          { ...definition, type: type as BuiltinEventType },
        ])
    )
    emitter.onAny(
      (data, _, ctx) => {
        if (signal.aborted) return
        if (source === "custom") {
          const event = data as EventOf<CustomEvents, "custom">
          return this.#forward(event.name, { data: event.data }, ctx)
        }
        const definition = definitions.get(data.type)
        if (definition) {
          return this.#forward(
            definition.type,
            definition.event(data) as PluginEvents[BuiltinEventType],
            ctx
          )
        }
      },
      { signal }
    )
  }

  #attachSession(session: Session) {
    if (session === this.#session) return
    this.#sessionController?.abort()
    this.#session = session
    this.#sessionController = new AbortController()
    this.#attach(
      session,
      "session",
      AbortSignal.any([this.#plugin.signal, this.#sessionController.signal])
    )
  }

  /**
   * Broadcast a transient `custom:` event and await all listeners, including this plugin's.
   * `data` defaults to `{}` and is shared by reference. Host events cannot be emitted here.
   */
  async emit(name: `custom:${string}`, data: unknown = {}): Promise<void> {
    this.#plugin.assertActive()
    if (!name.startsWith("custom:")) throw new Error("Plugins can only emit custom: events")
    await custom.emit("custom", { data, name })
  }

  async #forward<K extends ApiEventType>(
    type: K,
    data: PluginEvents[K],
    ctx: ListenerCtx
  ): Promise<void> {
    if (ctx.signal.aborted) return
    const eventDefinition = definitionFor(type)
    // The plugin event name is metadata; payload writes still reach the host event.
    const event = new Proxy(data, {
      get: (payload, key) => {
        if (key === "type") return type
        if (key === "signal" && eventDefinition.abortable) return ctx.signal
        return Reflect.get(payload, key)
      },
      set: (payload, key, value) => key === "type" || Reflect.set(payload, key, value),
    })
    const args = [event] as EmitArgs<PluginEvents[K]>
    this.#sources.set(event, ctx)
    try {
      await (ctx.serial
        ? this.#emitter.emitSerial(type, ...args)
        : this.#emitter.emit(type, ...args))
    } finally {
      this.#sources.delete(event)
    }
  }

  #wrap<K extends ApiEventType>(type: K | typeof ANY, fn: Listener<K>): WrappedListener<K> {
    let wrapped = this.#wrapped.get(type)
    if (!wrapped) this.#wrapped.set(type, (wrapped = new WeakMap()))
    const existing = wrapped.get(fn)
    if (existing) return existing
    const ret: WrappedListener<K> = async (data, _, ctx) => {
      const eventType = type === ANY ? data.type : type
      const definition = definitionFor(eventType)
      const controls = definition.abortable
        ? {
            abort: (reason?: string) => {
              const source = this.#sources.get(data)
              if (!source || source.signal.aborted || ctx.signal.aborted) return
              Reflect.set(data, "reason", reason)
              source.abort(reason)
              ctx.abort(reason)
              if (definition.notify !== false) {
                const message = `${definition.desc ?? eventType} aborted by ${this.#plugin.name}`
                const content = reason === undefined ? message : `${message}:\n${reason}`
                this.#plugin.host.notify(/[.!?]$/.test(content) ? content : `${content}.`, {
                  level: definition.notify,
                })
              }
            },
            signal: ctx.signal,
          }
        : {}
      const writable = (key: PropertyKey) =>
        definition.mutable && key !== "type" && !Object.hasOwn(controls, key)
      const event = new Proxy(data, {
        defineProperty: (target, key, descriptor) =>
          writable(key) && Reflect.defineProperty(target, key, descriptor),
        deleteProperty: (target, key) => writable(key) && Reflect.deleteProperty(target, key),
        get: (target, key) => {
          if (key === "type") return eventType
          if (Object.hasOwn(controls, key)) return Reflect.get(controls, key)
          return Reflect.get(target, key)
        },
        getOwnPropertyDescriptor: (target, key) => {
          if (key === "type")
            return { configurable: true, enumerable: true, value: eventType, writable: false }
          const control = Reflect.getOwnPropertyDescriptor(controls, key)
          return control
            ? { ...control, writable: false }
            : Reflect.getOwnPropertyDescriptor(target, key)
        },
        has: (target, key) =>
          key === "type" || Object.hasOwn(controls, key) || Reflect.has(target, key),
        ownKeys: (target) => [
          ...new Set(["type", ...Reflect.ownKeys(target), ...Reflect.ownKeys(controls)]),
        ],
        set: (target, key, value) => writable(key) && Reflect.set(target, key, value),
      }) as ApiEvent<K>
      try {
        await fn(event, this.#plugin.api)
      } catch (error) {
        if (definition.abortOnError && "abort" in controls) {
          controls.abort?.(`Event hook failed: ${toError(error).message}`)
        }
        throw error
      }
    }
    wrapped.set(fn, ret)
    return ret
  }

  #signal(signal?: AbortSignal): AbortSignal {
    return signal ? AbortSignal.any([this.#plugin.signal, signal]) : this.#plugin.signal
  }

  /**
   * Subscribe to a named event. The callback receives the event and this plugin's API.
   * Plugin unload or `opts.signal` abort removes the listener without interrupting its callback.
   */
  on<K extends ApiEventType>(type: K, fn: Listener<K>, opts: ListenerOpts = {}): this {
    this.#plugin.assertActive()
    this.#emitter.on(type, this.#wrap(type, fn), { signal: this.#signal(opts.signal) })
    return this
  }

  /**
   * Subscribe to all events, including `custom:` events. Narrow the payload using `event.type`.
   * Runs after this plugin's named listeners start (or finish for serial hooks).
   * The same lifetime rules as `on` apply.
   */
  onAny(fn: Listener<ApiEventType>, opts: ListenerOpts = {}): this {
    this.#plugin.assertActive()
    this.#emitter.onAny(this.#wrap(ANY, fn), { signal: this.#signal(opts.signal) })
    return this
  }

  /** Remove a wildcard subscription using the same callback passed to `onAny`. */
  offAny(fn: Listener<ApiEventType>): this {
    const wrapped = this.#wrapped.get(ANY)?.get(fn)
    if (wrapped) this.#emitter.offAny(wrapped)
    return this
  }

  /**
   * Subscribe to the next dispatch of a named event. The listener is removed before it runs;
   * the same lifetime rules as `on` apply.
   */
  once<K extends ApiEventType>(type: K, fn: Listener<K>, opts: ListenerOpts = {}): this {
    this.#plugin.assertActive()
    this.#emitter.once(type, this.#wrap(type, fn), { signal: this.#signal(opts.signal) })
    return this
  }

  /** Remove a named subscription using the original event name and callback. */
  off<K extends ApiEventType>(type: K, fn: Listener<K>): this {
    const wrapped = this.#wrapped.get(type)?.get(fn)
    if (wrapped) this.#emitter.off(type, wrapped as WrappedListener<K>)
    return this
  }
}
