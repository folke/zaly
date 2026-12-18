import type { JsonValue } from "../json.ts"
import type { QuickJSLogPart, QuickJSLogReference, Request, Response, Run } from "./protocol.ts"

import { readFile } from "node:fs/promises"
import { Worker } from "node:worker_threads"
import { MAX_RESULT_PAYLOAD } from "./protocol.ts"

export type { QuickJSLogPart, QuickJSLogReference } from "./protocol.ts"

export type QuickJSHostLogBinding = {
  /** Own-property path to an object or array in the returned JSON; [] marks the whole value. */
  readonly path: readonly (string | number)[]
  readonly ref: QuickJSLogReference
}

const hostResult = Symbol("QuickJSHostResult")

export type QuickJSHostResult = {
  readonly [hostResult]: true
  readonly value: JsonValue
  readonly references: readonly QuickJSHostLogBinding[]
}

/** Return JSON normally to the guest, but log marked objects by identity rather than as JSON. */
export function quickJSHostResult(
  value: JsonValue,
  references: readonly QuickJSHostLogBinding[]
): QuickJSHostResult {
  return { [hostResult]: true, references, value }
}

export type QuickJSHostFunction = (
  args: unknown[],
  signal: AbortSignal
) => JsonValue | QuickJSHostResult | Promise<JsonValue | QuickJSHostResult>

export type QuickJSBindings = { readonly [name: string]: QuickJSHostFunction | QuickJSBindings }

export type QuickJSRunOptions = {
  /** Explicit global functions and namespaces, e.g. `{ docs: { search } }`. */
  globals?: QuickJSBindings
  signal?: AbortSignal
  /** Wall-clock budget in milliseconds, including time spent waiting on host calls. */
  timeout?: number
  /** QuickJS heap limit in bytes (not a limit on total worker memory). */
  memoryLimit?: number
  /** Maximum captured text and reference ID size in JS code units, plus one per output item. */
  outputLimit?: number
}

export type QuickJSRunResult = {
  /** Text and serialized JSON, without references. */
  logs: string[]
  /** Console output in order, with adjacent text grouped per call. Each reference ID appears once at most. */
  output: QuickJSLogPart[]
  truncated: boolean
}

/** A failed run, with any console output captured before it stopped. */
export class QuickJSRunError extends Error {
  constructor(
    message: string,
    readonly partial: QuickJSRunResult,
    cause: unknown
  ) {
    super(message, { cause })
    this.name = "QuickJSRunError"
  }
}

let compiled: Promise<WebAssembly.Module> | undefined

function loadWasm(): Promise<WebAssembly.Module> {
  return (compiled ??= (async () => {
    const path = new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm"))
    return WebAssembly.compile(await readFile(path))
  })().catch((error: unknown) => {
    compiled = undefined
    throw error
  }))
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`Invalid ${name}`)
  return value
}

/** Run an async script body in a fresh QuickJS VM. Only captured logs are returned. */
export async function runQuickJS(
  source: string,
  options: QuickJSRunOptions = {}
): Promise<QuickJSRunResult> {
  const timeout = positiveInteger(options.timeout ?? 10_000, "QuickJS timeout")
  if (timeout > 2_147_483_647) throw new RangeError("Invalid QuickJS timeout")
  const memoryLimit = positiveInteger(
    options.memoryLimit ?? 32 * 1024 * 1024,
    "QuickJS memory limit"
  )
  const outputLimit = positiveInteger(options.outputLimit ?? 64 * 1024, "QuickJS output limit")
  const functions = new Map<string, QuickJSHostFunction>()
  const bindings: Run["functions"] = []
  const add = (path: string[], fn: QuickJSHostFunction) => {
    const id = String(bindings.length)
    bindings.push({ id, path })
    functions.set(id, fn)
  }
  const bind = (tree: QuickJSBindings, path: string[]) => {
    for (const [name, value] of Object.entries(tree)) {
      const next = [...path, name]
      if (typeof value === "function") add(next, value)
      else bind(value, next)
    }
  }
  bind(options.globals ?? {}, [])
  const { signal } = options
  signal?.throwIfAborted()

  const lifetime = new AbortController()
  const result = Promise.withResolvers<QuickJSRunResult>()
  const output: QuickJSLogPart[] = []
  let truncated = false
  const captured = (): QuickJSRunResult => ({
    logs: output.flatMap((part) => {
      if (typeof part === "string") return [part]
      return "json" in part ? [part.json] : []
    }),
    output,
    truncated,
  })
  // Bun cannot terminate a worker while it is executing a tight WASM loop.
  const interrupted = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  let worker: Worker | undefined
  const stop = (error: unknown) => {
    if (lifetime.signal.aborted) return
    lifetime.abort(error)
    result.reject(
      new QuickJSRunError(
        error instanceof Error ? error.message : "QuickJS execution stopped",
        captured(),
        error
      )
    )
  }
  const abort = () => stop(signal?.reason)
  const timer = setTimeout(() => stop(new Error(`QuickJS timed out after ${timeout}ms`)), timeout)
  signal?.addEventListener("abort", abort, { once: true })

  // Keep the timeout active while WASM loads, but don't launch a worker if the run has ended.
  void loadWasm()
    .then((wasm) => {
      if (lifetime.signal.aborted) return
      const active = new Worker(new URL(import.meta.resolve("#quickjs-worker")), { env: {} })
      worker = active
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      const send = (message: Request) => active.postMessage(message)
      active.on("error", stop)
      active.on("exit", (code) => stop(new Error(`QuickJS worker exited (${code})`)))
      active.on("message", (message: Response) => {
        if (lifetime.signal.aborted) return
        switch (message.type) {
          case "output": {
            for (const part of message.parts) output.push(part)
            truncated ||= message.truncated
            break
          }
          case "done": {
            result.resolve(captured())
            break
          }
          case "error": {
            stop(new Error(message.message))
            break
          }
          case "call": {
            void (async () => {
              let reply: Request
              try {
                const fn = functions.get(message.name)
                if (!fn) throw new Error("Unknown QuickJS host function")
                const args: unknown = JSON.parse(message.json)
                if (!Array.isArray(args)) throw new Error("Invalid QuickJS host arguments")
                const value = await fn(args, lifetime.signal)
                const wrapped = value && typeof value === "object" && hostResult in value
                const json = JSON.stringify({
                  references: wrapped ? value.references : [],
                  value: wrapped ? value.value : value,
                })
                if (json.length > MAX_RESULT_PAYLOAD)
                  throw new Error("QuickJS host result is too large")
                reply = { id: message.id, json, type: "reply" }
              } catch (error) {
                const text = error instanceof Error ? error.message : "QuickJS host call failed"
                reply = { error: true, id: message.id, json: text.slice(0, 4096), type: "reply" }
              }
              if (!lifetime.signal.aborted) send(reply)
            })().catch(stop)
            break
          }
        }
      })
      send({
        functions: bindings,
        interrupted,
        memoryLimit,
        outputLimit,
        source,
        type: "run",
        wasm,
      })
    })
    .catch(stop)

  try {
    return await result.promise
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", abort)
    Atomics.store(interrupted, 0, 1)
    lifetime.abort()
    void worker?.terminate()
  }
}
