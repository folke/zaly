import type { ShikiOpts, ShikiResult, ShikiWorkerMessage, ShikiWorkerRequest } from "./types.ts"
import type { WorkerInstance } from "./worker.ts"

import { toError } from "@zaly/shared"
import { hasColors } from "@zaly/shared/env"
import { isShikiLang } from "../schemas/shiki.ts"
import { resolveShikiTheme, shikiKey } from "./theme.ts"

const MAX_CACHE_SIZE = 100
// The worker processes serially; keep the rest of the queue available for LIFO prioritization.
const MAX_RUNNING = 2
const REQUEST_TIMEOUT = 30_000

type Subscriber = Pick<
  ReturnType<typeof Promise.withResolvers<ShikiResult>>,
  "resolve" | "reject"
> & {
  cleanup: () => void
}

type Job = {
  request: ShikiWorkerRequest
  key: string
  subscribers: Set<Subscriber>
  scheduled: boolean
}

export class ShikiWorkerClient {
  #id = 0
  #cache = new Map<string, string>()
  #pending = new Map<string, Job>()
  #queue = new Map<number, Job>()
  #running = new Set<number>()
  #timeouts = new Map<number, ReturnType<typeof setTimeout>>()
  #worker?: WorkerInstance<ShikiWorkerRequest, ShikiWorkerMessage>
  #workerPromise?: Promise<WorkerInstance<ShikiWorkerRequest, ShikiWorkerMessage>>
  #timeout: number
  #cancelStart?: (error: Error) => void
  #generation = 0
  #updateScheduled = false

  constructor(opts: { timeout?: number } = {}) {
    this.#timeout = opts.timeout ?? REQUEST_TIMEOUT
  }

  highlight(code: string, lang: string, opts: ShikiOpts = {}): Promise<ShikiResult> {
    if (opts.signal?.aborted) return Promise.reject(new Error("Job aborted"))
    const id = ++this.#id
    if (!hasColors)
      return Promise.resolve({ error: "terminal does not support colors", id, value: code })
    if (!isShikiLang(lang))
      return Promise.resolve({ error: `unsupported language: ${lang}`, id, value: code })

    const key = shikiKey({ code, lang, theme: opts.theme })
    const cached = this.#cache.get(key)
    if (cached !== undefined) {
      this.#cache.delete(key)
      this.#cache.set(key, cached)
      return Promise.resolve({ id, value: cached })
    }

    let job = this.#pending.get(key)
    if (!job) {
      job = {
        key,
        request: { code, id, lang, theme: resolveShikiTheme(opts.theme).theme },
        scheduled: false,
        subscribers: new Set(),
      }
      this.#pending.set(key, job)
      this.#queue.set(id, job)
    }
    const promise = this.#subscribe(job, opts.signal)
    this.#update()
    return promise
  }

  dispose(): void {
    this.#cache.clear()
    this.#rejectAll(new Error("Shiki worker disposed"))
  }

  #subscribe(job: Job, signal?: AbortSignal): Promise<ShikiResult> {
    const { promise, resolve, reject } = Promise.withResolvers<ShikiResult>()
    const abort = () => {
      subscriber.cleanup()
      job.subscribers.delete(subscriber)
      reject(new Error("Job aborted"))
      if (!job.subscribers.size) {
        if (this.#pending.get(job.key) === job) this.#pending.delete(job.key)
        // Running work cannot be interrupted. Drain its response without caching it.
        if (!job.scheduled) this.#queue.delete(job.request.id)
      }
    }
    const subscriber: Subscriber = {
      cleanup: () => signal?.removeEventListener("abort", abort),
      reject,
      resolve,
    }
    job.subscribers.add(subscriber)
    signal?.addEventListener("abort", abort, { once: true })
    return promise
  }

  #update(): void {
    if (this.#updateScheduled) return
    this.#updateScheduled = true
    queueMicrotask(() => {
      this.#updateScheduled = false
      if (this.#running.size >= MAX_RUNNING) return
      const jobs = [...this.#queue.values()]
        .filter((job) => !job.scheduled)
        .slice(-(MAX_RUNNING - this.#running.size))
      for (const job of jobs) {
        job.scheduled = true
        this.#running.add(job.request.id)
        const generation = this.#generation
        void this.#request(job).catch((error) => {
          if (generation === this.#generation) this.#fail(error)
        })
      }
    })
  }

  async #request(job: Job): Promise<void> {
    const worker = await this.#createWorker()
    if (!this.#queue.has(job.request.id)) return
    const timeout = setTimeout(
      () =>
        this.#fail(
          new Error(
            `Shiki worker timed out after ${this.#timeout}ms (${job.request.lang}, ${job.key})`
          )
        ),
      this.#timeout
    )
    this.#timeouts.set(job.request.id, timeout)
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    worker.postMessage(job.request)
  }

  async #createWorker(): Promise<WorkerInstance<ShikiWorkerRequest, ShikiWorkerMessage>> {
    if (this.#worker) return this.#worker
    const generation = this.#generation
    this.#workerPromise ??= (async () => {
      const { createWorker } = await import("./worker.ts")
      if (generation !== this.#generation) throw new Error("Shiki worker disposed")
      const worker = await createWorker<ShikiWorkerRequest, ShikiWorkerMessage>()
      if (generation !== this.#generation) {
        worker.terminate()
        throw new Error("Shiki worker disposed")
      }
      const ready = Promise.withResolvers<void>()
      this.#cancelStart = ready.reject
      let started = false
      const timeout = setTimeout(
        () => ready.reject(new Error(`Shiki worker did not start within ${this.#timeout}ms`)),
        this.#timeout
      )
      worker.on("message", (event) => {
        if (event.type === "ready") {
          started = true
          ready.resolve()
        } else if (generation === this.#generation) this.#complete(event)
      })
      worker.on("error", (error) => {
        if (!started) ready.reject(error)
        else if (generation === this.#generation) this.#fail(error)
      })
      try {
        await ready.promise
        if (generation !== this.#generation) throw new Error("Shiki worker disposed")
        this.#worker = worker
        return worker
      } catch (error) {
        worker.terminate()
        throw error
      } finally {
        if (this.#cancelStart === ready.reject) this.#cancelStart = undefined
        clearTimeout(timeout)
      }
    })()
    return this.#workerPromise
  }

  #complete(result: ShikiResult): void {
    const job = this.#queue.get(result.id)
    if (!job) return
    this.#queue.delete(result.id)
    this.#running.delete(result.id)
    clearTimeout(this.#timeouts.get(result.id))
    this.#timeouts.delete(result.id)
    if (this.#pending.get(job.key) === job) this.#pending.delete(job.key)

    if (result.error) {
      const error = new Error(result.error)
      // oxlint-disable-next-line no-console
      console.error("Shiki highlighting failed:", error)
      this.#settle(job, error)
    } else {
      if (job.subscribers.size) {
        this.#cache.set(job.key, result.value)
        while (this.#cache.size > MAX_CACHE_SIZE)
          this.#cache.delete(this.#cache.keys().next().value!)
      }
      this.#settle(job, result)
    }
    // Let render reactions run before selecting the next visible work.
    this.#update()
  }

  #settle(job: Job, result: ShikiResult | Error): void {
    for (const subscriber of job.subscribers) {
      subscriber.cleanup()
      if (result instanceof Error) subscriber.reject(result)
      else subscriber.resolve(result)
    }
    job.subscribers.clear()
  }

  #fail(error: unknown): void {
    // oxlint-disable-next-line no-console
    console.error("Shiki worker failed:", toError(error))
    this.#rejectAll(toError(error))
  }

  #rejectAll(error: Error): void {
    this.#generation++
    this.#cancelStart?.(error)
    this.#cancelStart = undefined
    for (const job of this.#queue.values()) this.#settle(job, error)
    this.#pending.clear()
    this.#queue.clear()
    this.#running.clear()
    for (const timeout of this.#timeouts.values()) clearTimeout(timeout)
    this.#timeouts.clear()
    this.#worker?.terminate()
    this.#worker = undefined
    this.#workerPromise = undefined
  }
}

export const shikiWorker = new ShikiWorkerClient()
