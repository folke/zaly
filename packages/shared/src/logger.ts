// oxlint-disable typescript/no-unnecessary-type-parameters
import { isPromiseLike } from "./utils.ts"

export type LogLevel = (typeof LOG_LEVELS)[number]
export type LogFn = (...msg: unknown[]) => void
export type LogLevelFn = (level: LogLevel, ...msg: unknown[]) => void
export type LogApi = Record<LogLevel, LogFn> & {
  $log: LogLevelFn
}

export type LogMeta = { name: string }

export type LogEntry<T extends LogMeta = LogMeta> = {
  meta: T
  level: LogLevel
  ts: number
  msg: unknown[]
}

export type LogReporter<T extends LogMeta = LogMeta> = {
  $log: (entry: LogEntry<T>, logger: Logger<T>) => void
}

export type LogSinkFn<T extends LogMeta> = (data: LogEntry<T>, logger: Logger<T>) => void
export type LogSink<T extends LogMeta> = LogSinkFn<T> | LogReporter<T>

export type TryResult<R> = R extends PromiseLike<infer U> ? Promise<U | undefined> : R | undefined
export type TrackResult<R> = R extends PromiseLike<infer U> ? Promise<U> : R

export function consoleSink<T extends LogMeta = LogMeta>(data: LogEntry<T>) {
  const { level, msg, ts: _ts, ...rest } = data
  let method = level === "cancel" ? "warn" : level
  method = method === "success" ? "info" : method
  method = method === "fatal" ? "error" : method
  console[method](...msg, rest)
}

export type LoggerOptions = {
  level?: LogLevel
  filter?: (entry: LogEntry<any>) => boolean | undefined
}

export const LOG_LEVELS = [
  "trace",
  "debug",
  "log",
  "info",
  "success",
  "cancel",
  "warn",
  "error",
  "fatal",
] as const

// oxlint-disable-next-line sort-keys
export const LOG_PRIORITY: Readonly<Record<LogLevel, number>> = {
  trace: 0,
  debug: 1,
  log: 2,
  info: 2,
  success: 2,
  cancel: 2,
  warn: 3,
  error: 4,
  fatal: 5,
}

export function maxLogLevel(levels: LogLevel[]): LogLevel {
  return levels.reduce(
    (max, level) => (LOG_PRIORITY[level] > LOG_PRIORITY[max] ? level : max),
    "trace"
  )
}

export function isLogLevel(level: string): level is LogLevel {
  return (LOG_LEVELS as readonly string[]).includes(level)
}

export function shouldLog(level: string, minLevel?: LogLevel): boolean {
  if (!isLogLevel(level)) return true
  return LOG_PRIORITY[level] >= LOG_PRIORITY[minLevel ?? "log"]
}

export abstract class BaseLogger implements LogApi {
  cancel!: LogFn
  info!: LogFn
  success!: LogFn
  warn!: LogFn
  error!: LogFn
  debug!: LogFn
  fatal!: LogFn
  log!: LogFn
  trace!: LogFn

  constructor() {
    for (const level of LOG_LEVELS) this[level] = (...msg: unknown[]) => this.$log(level, ...msg)
  }

  abstract $log(level: LogLevel, ...msg: unknown[]): void
}

export class Logger<T extends LogMeta = LogMeta> extends BaseLogger {
  #sinks = new Map<string, LogSink<any>>()
  #level: LogLevel
  #meta: T
  #parent?: Logger<any>
  #filter?: (entry: LogEntry<any>) => boolean | undefined

  constructor(meta: T = { name: "logger" } as T, opts: LoggerOptions = {}) {
    super()
    this.#meta = meta
    this.#level = opts.level ?? "log"
    this.#filter = opts.filter
  }

  get sinks(): ReadonlyMap<string, LogSink<any>> {
    return this.#sinks
  }

  attach(name: string, sink: LogSink<T>): this {
    this.root.#sinks.set(name, sink)
    return this
  }

  detach(name: string): this {
    this.root.#sinks.delete(name)
    return this
  }

  get level(): LogLevel {
    return this.#level
  }

  set level(level: LogLevel) {
    this.#level = level
  }

  get root(): Logger<any> {
    return this.#parent?.root ?? this
  }

  get parent(): Logger<any> | undefined {
    return this.#parent
  }

  get name() {
    return this.#meta.name
  }

  get meta(): Readonly<T> {
    return { ...this.#meta }
  }

  child(name: string, opts?: LoggerOptions): Logger<T>
  child<D extends LogMeta = LogMeta>(meta: D, opts?: LoggerOptions): Logger<Omit<T, keyof D> & D>
  child<D extends LogMeta = LogMeta>(m: string | D, opts?: LoggerOptions) {
    const meta = (typeof m === "string" ? { name: m } : m) as D
    const child = new Logger<Omit<T, keyof D> & D>(
      { ...this.#meta, ...meta },
      { filter: this.#filter, level: this.#level, ...opts }
    )
    child.#parent = this
    return child
  }

  $log = (level: LogLevel, ...msg: unknown[]) => {
    const root = this.root
    if (!shouldLog(level, this.level)) return
    const entry: LogEntry = {
      level,
      meta: { ...this.#meta },
      msg,
      ts: Date.now(),
    }
    if (this.#filter?.(entry) === false) return
    for (const sink of root.#sinks.values()) {
      if (typeof sink === "function") sink(entry, this)
      else sink.$log(entry, this)
    }
  }

  try<R, D extends LogMeta = LogMeta>(fn: () => R, meta?: string | D): TryResult<R> {
    return this.#try(fn, meta, { throw: false })
  }

  track<R, D extends LogMeta = LogMeta>(fn: () => R, meta?: string | D): TrackResult<R> {
    return this.#try(fn, meta, { throw: true }) as TrackResult<R>
  }

  #try<R, D extends LogMeta = LogMeta>(
    fn: () => R,
    meta?: string | D,
    opts?: { throw?: boolean }
  ): TryResult<R> {
    const logger = meta === undefined ? this : this.child(meta as D)
    const fail = (error: unknown) => {
      logger.error(error)
      if (opts?.throw) throw error
      return undefined as TryResult<R>
    }
    try {
      const ret = fn()
      if (isPromiseLike(ret)) {
        return ret.then(
          (r) => r,
          (error) => fail(error)
        ) as TryResult<R>
      }
      return ret as TryResult<R>
    } catch (error) {
      return fail(error)
    }
  }
}

/** Installs the logger by monkey-patching the global `console` methods. Returns
 * a function to restore the original methods. */
export function installLogger(logger: LogApi) {
  const saved: Partial<Record<LogLevel, LogFn>> = {}
  const c = console as unknown as Record<string, unknown>
  for (const level of LOG_LEVELS) {
    if (typeof c[level] !== "function") continue
    saved[level] = c[level] as LogFn
    c[level] = logger[level]
  }
  return () => {
    for (const [level, fn] of Object.entries(saved))
      if (c[level] === logger[level as LogLevel]) c[level] = fn
  }
}
