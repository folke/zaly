import type { LogEntry, LogLevel, LogReporter } from "@zaly/shared/logger"
import type { InspectOpts } from "../style/inspect.ts"
import type { LogState } from "../widgets/log.ts"

import { Node } from "../core/node.ts"
import { inspectFormat, isMarkdown } from "../style/inspect.ts"
import { log } from "../widgets/log.ts"

/** Minimal stream surface the logger needs. Stream satisfies this. */
export interface LoggerStream {
  append: (node: () => Node, log: LogEntry) => unknown
}

export type LogEntryFactory = (level: LogLevel, msg: unknown[]) => Node

export type LogStyleOverride = Omit<LogState, "level" | "content">

export interface TuiReporterOpts extends InspectOpts {
  /** Render string messages as markdown when they look like it.
   *  Default: `true`. */
  markdown?: boolean
  /** Per-level overrides for the default `log()` widget style fields. */
  styles?: Partial<Record<LogLevel, LogStyleOverride>>
  /** Override the node produced per entry. Default uses `log()`. */
  factory?: LogEntryFactory
  wrap?: (node: Node) => Node
  /** Fallback writer for when no stream is attached. Defaults to
   *  `process.stdout/stderr`. Injectable for tests. */
  write?: (text: string, kind: "stdout" | "stderr") => void
  defaultStyle?: LogStyleOverride
}

const ERR_LEVELS = new Set<LogLevel>(["error", "fatal", "warn"])

function defaultWrite(text: string, kind: "stdout" | "stderr"): void {
  if (typeof process === "undefined") return
  const stream = kind === "stderr" ? process.stderr : process.stdout
  stream.write(text)
}

export class TuiReporter implements LogReporter {
  #stream?: LoggerStream
  #opts: TuiReporterOpts
  #factory: LogEntryFactory

  constructor(opts: TuiReporterOpts = {}) {
    this.#opts = opts
    this.#factory = opts.factory ?? ((level, msg) => this.#defaultFactory(level, msg))
  }

  attach(stream: LoggerStream): this {
    this.#stream = stream
    return this
  }

  detach(): this {
    this.#stream = undefined
    return this
  }

  $log(entry: LogEntry): void {
    if (this.#stream) {
      this.#stream.append(() => {
        const node = this.#factory(entry.level, entry.msg)
        return this.#opts.wrap?.(node) ?? node
      }, entry)
      return
    }
    this.#writeFallback(entry.level, entry.msg)
  }

  #defaultFactory(level: LogLevel, msg: unknown[]): Node {
    const nodes = msg.filter((m): m is Node => m instanceof Node)
    msg = msg.filter((m) => !(m instanceof Node))

    // Convert Error objects to their message unless stacktrace is requested.
    msg = this.#opts.stacktrace ? msg : msg.map((v) => (v instanceof Error ? v.message : v))

    // If all remaining messages are strings, join them into one string for the log content.
    if (msg.length && msg.every((m) => typeof m === "string")) msg = [msg.join(" ")]

    // If there's exactly one string message, use it as the log content;
    // otherwise, leave it undefined to be formatted with `inspect()`.
    // Text allow markdown if the message looks like markdown and the option is enabled.
    let text = msg.length === 1 && typeof msg[0] === "string" ? msg[0] : undefined
    if (msg.length === 0) text = ""
    const markdown = (this.#opts.markdown ?? true) && text !== undefined && isMarkdown(text)
    const overrides = this.#opts.styles?.[level] ?? {}
    return log(
      {
        ...this.#opts.defaultStyle,
        content: text ?? ((ctx) => inspectFormat(msg, { ...this.#opts, style: ctx.style })),
        level,
        markdown,
        ...overrides,
      },
      ...nodes
    )
  }

  /** String path for the no-stream fallback — builds a plain inspected
   *  line (no prefix chrome) and writes it to stdout/stderr. Keeps the
   *  fallback synchronous and ordered. */
  #writeFallback(level: LogLevel, msg: unknown[]): void {
    const str = inspectFormat(msg, this.#opts)
    const kind: "stdout" | "stderr" = ERR_LEVELS.has(level) ? "stderr" : "stdout"
    const write = this.#opts.write ?? defaultWrite
    write(`${str}\n`, kind)
  }
}
