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
import type { PluginApi } from "./api.ts"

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

type Source = "agent" | "context" | "session" | "tasks" | "custom" | "local"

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

const events = {
  "agent:attach": eventSource<{ attach: {} }>("local")("attach"),
  "agent:context": agentEvent("context", { mutable: true }),
  "agent:cwd": contextEvent("cwd"),
  "agent:end": agentEvent("stop"),
  "agent:init": agentEvent("init", { event: () => ({}) }),
  "agent:message-end": agentEvent("message-end", { mutable: true }),
  "agent:message-start": agentEvent("message-start", {
    event: (data: AgentEvents["message-start"]) => ({ message: structuredClone(data.message) }),
  }),
  "agent:message-update": agentEvent("message-update", {
    event: (data: AgentEvents["message-update"]) => ({ message: structuredClone(data.message) }),
  }),
  "agent:model": contextEvent("model"),
  "agent:reasoning": contextEvent("reasoning"),
  "agent:start": agentEvent("start", { event: () => ({}) }),
  "agent:status": agentEvent("status"),
  "agent:step-end": agentEvent("step-end"),
  "agent:step-start": agentEvent("step-start"),
  "agent:task-end": taskEvent("task-settled", {
    event: (data: TasksEvents["task-settled"]) => ({ task: structuredClone(data.task) }),
  }),
  "agent:task-start": taskEvent("task-start", {
    event: (data: TasksEvents["task-start"]) => ({ task: structuredClone(data.task) }),
  }),
  "agent:task-update": taskEvent("task-progress", {
    event: (data: TasksEvents["task-progress"]) => ({ task: structuredClone(data.task) }),
  }),
  "agent:tool-call": agentEvent("tool-call", {
    abortOnError: true,
    abortable: true,
    desc: "Tool call",
    mutable: true,
  }),
  "agent:tool-result": agentEvent("tool-result-before", { mutable: true }),
  "agent:turn-end": agentEvent("turn-end"),
  "agent:turn-start": agentEvent("turn-start"),
  session: contextEvent("session"),
  "session:close": sessionEvent("close"),
  "session:compact": sessionEvent("compact"),
  "session:compact-before": agentEvent("compact-before", { abortable: true, mutable: true }),
  "session:navigate": sessionEvent("navigate"),
  "session:node": sessionEvent("node"),
  "session:start": sessionEvent("start"),
  "session:switch": contextEvent("switch-session", {
    abortable: true,
    desc: "Switch session",
    mutable: true,
  }),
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
export type Events = Emitter<PluginEvents>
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

export class EventsApi {
  #emitter: Events = new Emitter<PluginEvents>()
  #plugin: Plugin
  #session?: Session
  #sessionController?: AbortController
  #sources = new WeakMap<object, ListenerCtx>()
  #wrapped = new Map<ApiEventType | typeof ANY, WeakMap<Listener<any>, WrappedListener<any>>>()

  constructor(plugin: Plugin) {
    plugin.assertActive()
    this.#plugin = plugin
    this.#emitter.onEmitError = (error) => plugin.logger.error("Error in event listener:", error)

    const { agent, events: hostEvents } = plugin.host
    if (agent) {
      this.#attachAgent(agent)
      if (plugin.activating) void this.#notifyAttach()
    } else {
      hostEvents.once(
        "agent",
        ({ agent: attached }) => {
          this.#attachAgent(attached)
          void this.#notifyAttach()
        },
        { signal: plugin.signal }
      )
    }

    this.#attach(custom, "custom")
  }

  async #notifyAttach(): Promise<void> {
    const activation = this.#plugin.activating
    if (activation && !(await activation)) return
    if (!this.#plugin.exiting) await this.#emitter.emit("agent:attach")
  }

  #attachAgent(agent: Agent) {
    this.#attach(agent, "agent")
    this.#attach(agent.tasks, "tasks")
    this.#attach(agent.ctx, "context")
    this.#attachSession(agent.ctx.session)
    agent.ctx.on("session", ({ session }) => this.#attachSession(session), {
      signal: this.#plugin.signal,
    })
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

  /** Broadcast a transient notification to all active plugins, including this one. */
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

  on<K extends ApiEventType>(type: K, fn: Listener<K>, opts: ListenerOpts = {}): this {
    this.#plugin.assertActive()
    this.#emitter.on(type, this.#wrap(type, fn), { signal: this.#signal(opts.signal) })
    return this
  }

  onAny(fn: Listener<ApiEventType>, opts: ListenerOpts = {}): this {
    this.#plugin.assertActive()
    this.#emitter.onAny(this.#wrap(ANY, fn), { signal: this.#signal(opts.signal) })
    return this
  }

  offAny(fn: Listener<ApiEventType>): this {
    const wrapped = this.#wrapped.get(ANY)?.get(fn)
    if (wrapped) this.#emitter.offAny(wrapped)
    return this
  }

  once<K extends ApiEventType>(type: K, fn: Listener<K>, opts: ListenerOpts = {}): this {
    this.#plugin.assertActive()
    this.#emitter.once(type, this.#wrap(type, fn), { signal: this.#signal(opts.signal) })
    return this
  }

  off<K extends ApiEventType>(type: K, fn: Listener<K>): this {
    const wrapped = this.#wrapped.get(type)?.get(fn)
    if (wrapped) this.#emitter.off(type, wrapped as WrappedListener<K>)
    return this
  }
}
