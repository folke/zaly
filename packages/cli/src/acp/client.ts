import type { Logger } from "@zaly/shared/logger"
import type { ChildProcessWithoutNullStreams } from "node:child_process"
import type { Socket } from "node:net"
import type { AcpBrokerConnectOptions } from "./broker.ts"
import type {
  AcpCreateElicitationParams,
  AcpCreateElicitationResult,
  AcpInitializeParams,
  AcpInitializeResult,
  AcpRequestPermissionParams,
  AcpRequestPermissionResult,
  AcpSessionForkParams,
  AcpSessionForkResult,
  AcpSessionListParams,
  AcpSessionListResult,
  AcpSessionLoadParams,
  AcpSessionLoadResult,
  AcpSessionNewParams,
  AcpSessionNewResult,
  AcpSessionPromptParams,
  AcpSessionPromptResult,
  AcpSessionState,
  AcpSessionUpdateNotification,
  JsonRpcError,
  JsonRpcId,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
} from "./types.ts"

import { Emitter, toError } from "@zaly/shared"
import { spawn } from "node:child_process"
import { connectAcpBroker, resolveAgyExecutable } from "./broker.ts"

export type AcpClientEvents = {
  exit: { code?: number; exitSignal?: NodeJS.Signals }
  stderr: { line: string }
  update: AcpSessionUpdateNotification
}

export type AcpPermissionHandler = (
  req: AcpRequestPermissionParams
) => Promise<AcpRequestPermissionResult>

export type AcpElicitationHandler = (
  req: AcpCreateElicitationParams,
  signal: AbortSignal
) => Promise<AcpCreateElicitationResult>

export type AcpClientOptions = {
  broker?: AcpBrokerConnectOptions
  command: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  logger?: Logger
  onElicitation?: AcpElicitationHandler
  onPermission?: AcpPermissionHandler
}

type PendingRequest = {
  method: string
  reject: (error: Error) => void
  resolve: (value: unknown) => void
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && Boolean(value) && !Array.isArray(value)
}

export class AcpRpcError extends Error {
  readonly code: number
  readonly data?: unknown
  readonly method: string
  readonly rpcMessage: string

  constructor(method: string, error: JsonRpcError) {
    super(`ACP ${method} failed (${error.code}): ${error.message}`)
    this.name = "AcpRpcError"
    this.code = error.code
    this.data = error.data
    this.method = method
    this.rpcMessage = error.message
  }
}

function formatRpcError(method: string, error: JsonRpcError): AcpRpcError {
  return new AcpRpcError(method, error)
}

/**
 * Low-level stdio/Unix-socket JSON-RPC 2.0 client for Agent Client Protocol (ACP) servers.
 */
export class AcpClient extends Emitter<AcpClientEvents> {
  #proc?: ChildProcessWithoutNullStreams
  #socket?: Socket
  #connectPromise?: Promise<void>
  #usingBroker = false
  #nextId = 1
  #pending = new Map<JsonRpcId, PendingRequest>()
  #stdoutBuf = ""
  #stderrBuf = ""
  #recentStderr: string[] = []
  #closed = false
  #opts: AcpClientOptions
  #onElicitation?: AcpElicitationHandler
  #onPermission?: AcpPermissionHandler
  #elicitationAborts = new Map<JsonRpcId, { ac: AbortController; sessionId?: string }>()

  constructor(opts: AcpClientOptions) {
    super()
    this.#opts = opts
    this.#onElicitation = opts.onElicitation
    this.#onPermission = opts.onPermission
  }

  get hasElicitationHandler(): boolean {
    return this.#onElicitation !== undefined
  }

  get usingBroker(): boolean {
    return this.#usingBroker
  }

  set onElicitation(handler: AcpElicitationHandler | undefined) {
    this.#onElicitation = handler
  }

  set onPermission(handler: AcpPermissionHandler | undefined) {
    this.#onPermission = handler
  }

  get closed(): boolean {
    return this.#closed
  }

  async connect(): Promise<void> {
    if (this.#socket || this.#proc || this.#closed) return
    if (this.#connectPromise) return this.#connectPromise
    this.#connectPromise = (async () => {
      if (this.#opts.broker) {
        const attached = await connectAcpBroker({
          ...this.#opts.broker,
          hasElicitation: this.#opts.broker.hasElicitation ?? this.hasElicitationHandler,
          logger: this.#opts.broker.logger ?? this.#opts.logger,
        })
        if (this.#closed) {
          attached?.socket.destroy()
          return
        }
        if (attached) {
          this.#attachSocket(attached.socket, attached.buffered)
          return
        }
      }
      if (!this.#closed) this.start()
    })().finally(() => {
      this.#connectPromise = undefined
    })
    return this.#connectPromise
  }

  #attachSocket(socket: Socket, buffered: string): void {
    this.#socket = socket
    this.#usingBroker = true
    socket.setEncoding("utf8")
    socket.on("data", (chunk: string) => this.#onStdout(chunk))
    socket.on("error", (error) => {
      if (this.#closed) return
      this.#failAll(new Error(`ACP broker connection error: ${error.message}`))
    })
    socket.on("close", () => {
      const wasClosed = this.#closed
      this.#closed = true
      this.#socket = undefined
      if (wasClosed) return
      this.#failAll(new Error("ACP broker connection closed unexpectedly"))
      void this.emit("exit", { code: 1 })
    })
    if (buffered.length > 0) {
      this.#onStdout(buffered)
    }
  }

  start(): void {
    if (this.#proc || this.#socket) return
    const resolved = resolveAgyExecutable(this.#opts.command, this.#opts.env ?? process.env)
    const [cmd, ...args] = resolved
    if (!cmd) throw new Error("ACP command cannot be empty")
    const proc = spawn(cmd, args, {
      cwd: this.#opts.cwd,
      env: this.#opts.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    })
    this.#proc = proc

    proc.stdout.setEncoding("utf8")
    proc.stdout.on("data", (chunk: string) => this.#onStdout(chunk))

    proc.stderr.setEncoding("utf8")
    proc.stderr.on("data", (chunk: string) => this.#onStderr(chunk))

    proc.on("error", (error) => {
      this.#failAll(
        new Error(`Failed to start ACP agent \`${this.#opts.command.join(" ")}\`: ${error.message}`)
      )
    })

    proc.on("close", (code, signal) => {
      this.#closed = true
      this.#proc = undefined
      const detail = this.#recentStderr.slice(-5).join("\n").trim()
      const suffix = detail ? `\n${detail}` : ""
      const exitDesc = signal ? `signal ${signal}` : `exit code ${code ?? "unknown"}`
      this.#failAll(new Error(`ACP agent exited (${exitDesc})${suffix}`))
      void this.emit("exit", {
        code: code ?? undefined,
        exitSignal: signal ?? undefined,
      })
    })
  }

  #onStdout(chunk: string): void {
    this.#stdoutBuf += chunk
    for (;;) {
      const idx = this.#stdoutBuf.indexOf("\n")
      if (idx === -1) break
      const line = this.#stdoutBuf.slice(0, idx).replace(/\r$/, "")
      this.#stdoutBuf = this.#stdoutBuf.slice(idx + 1)
      if (!line.trim()) continue
      this.#handleLine(line)
    }
  }

  #onStderr(chunk: string): void {
    this.#stderrBuf += chunk
    for (;;) {
      const idx = this.#stderrBuf.indexOf("\n")
      if (idx === -1) break
      const line = this.#stderrBuf.slice(0, idx).replace(/\r$/, "")
      this.#stderrBuf = this.#stderrBuf.slice(idx + 1)
      if (!line.trim()) continue
      this.#recentStderr.push(line)
      if (this.#recentStderr.length > 30) this.#recentStderr.shift()
      this.#opts.logger?.debug(`[acp stderr] ${line}`)
      void this.emit("stderr", { line })
    }
  }

  #handleLine(line: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      this.#opts.logger?.debug(`[acp stdout non-json] ${line}`)
      return
    }
    if (!isObject(parsed)) return

    // Server -> Client request (both `id` and `method`)
    if ("method" in parsed && "id" in parsed && typeof parsed.method === "string") {
      void this.#handleServerRequest(parsed as unknown as JsonRpcRequest)
      return
    }

    // Response to our outgoing request
    if ("id" in parsed && !("method" in parsed)) {
      const resp = parsed as unknown as JsonRpcResponse
      const pending = this.#pending.get(resp.id)
      if (!pending) return
      this.#pending.delete(resp.id)
      if (resp.error) pending.reject(formatRpcError(pending.method, resp.error))
      else pending.resolve(resp.result)
      return
    }

    // Server -> Client notification
    if ("method" in parsed && typeof parsed.method === "string") {
      const notif = parsed as unknown as JsonRpcNotification
      if (notif.method === "session/update" && isObject(notif.params)) {
        void this.emit("update", notif.params as unknown as AcpSessionUpdateNotification)
      }
    }
  }

  async #handleServerRequest(req: JsonRpcRequest): Promise<void> {
    if (req.method === "session/request_permission") {
      const params = req.params as AcpRequestPermissionParams
      try {
        const result: AcpRequestPermissionResult = this.#onPermission
          ? await this.#onPermission(params)
          : { outcome: { outcome: "cancelled" } }
        this.#write({ id: req.id, jsonrpc: "2.0", result })
      } catch (error) {
        this.#opts.logger?.error("ACP permission handler failed:", toError(error))
        this.#write({
          id: req.id,
          jsonrpc: "2.0",
          result: { outcome: { outcome: "cancelled" } } satisfies AcpRequestPermissionResult,
        })
      }
      return
    }

    if (req.method === "elicitation/create" && this.#onElicitation) {
      const params = req.params as AcpCreateElicitationParams
      const ac = new AbortController()
      this.#elicitationAborts.set(req.id, { ac, sessionId: params.sessionId })
      let result: AcpCreateElicitationResult = { action: "cancel" }
      try {
        result = await this.#onElicitation(params, ac.signal)
      } catch (error) {
        this.#opts.logger?.error("ACP elicitation handler failed:", toError(error))
        result = { action: "cancel" }
      } finally {
        this.#elicitationAborts.delete(req.id)
      }
      if (!this.#closed) {
        try {
          this.#write({ id: req.id, jsonrpc: "2.0", result })
        } catch (error) {
          this.#opts.logger?.debug("ACP elicitation reply skipped:", toError(error))
        }
      }
      return
    }

    // Unsupported client capability method
    this.#write({
      error: {
        code: -32_601,
        message: `Method not implemented by client: ${req.method}`,
      },
      id: req.id,
      jsonrpc: "2.0",
    })
  }

  #write(payload: JsonRpcNotification | JsonRpcRequest | JsonRpcResponse): void {
    if (this.#closed) {
      throw new Error("ACP agent process is not running")
    }
    const socket = this.#socket
    if (socket) {
      if (socket.destroyed) throw new Error("ACP broker connection is closed")
      socket.write(`${JSON.stringify(payload)}\n`)
      return
    }
    const proc = this.#proc
    if (!proc || proc.stdin.destroyed) {
      throw new Error("ACP agent process is not running")
    }
    proc.stdin.write(`${JSON.stringify(payload)}\n`)
  }

  #abortElicitations(sessionId?: string): void {
    for (const [id, entry] of this.#elicitationAborts) {
      if (sessionId !== undefined && entry.sessionId && entry.sessionId !== sessionId) continue
      entry.ac.abort()
      this.#elicitationAborts.delete(id)
    }
  }

  #failAll(error: Error): void {
    this.#abortElicitations()
    for (const [, pending] of this.#pending) pending.reject(error)
    this.#pending.clear()
  }

  request<T>(method: string, params?: unknown): Promise<T> {
    if (!this.#proc && !this.#socket) this.start()
    const id = this.#nextId++
    const { promise, reject, resolve } = Promise.withResolvers<T>()
    this.#pending.set(id, {
      method,
      reject,
      resolve: (value) => resolve(value as T),
    })
    try {
      this.#write({ id, jsonrpc: "2.0", method, params })
    } catch (error) {
      this.#pending.delete(id)
      reject(toError(error))
    }
    return promise
  }

  notify(method: string, params?: unknown): void {
    if ((!this.#proc && !this.#socket) || this.#closed) return
    try {
      this.#write({ jsonrpc: "2.0", method, params })
    } catch (error) {
      this.#opts.logger?.debug(`ACP notify ${method} failed:`, toError(error))
    }
  }

  initialize(params: AcpInitializeParams): Promise<AcpInitializeResult> {
    return this.request<AcpInitializeResult>("initialize", params)
  }

  newSession(params: AcpSessionNewParams): Promise<AcpSessionNewResult> {
    return this.request<AcpSessionNewResult>("session/new", params)
  }

  loadSession(params: AcpSessionLoadParams): Promise<AcpSessionLoadResult> {
    return this.request<AcpSessionLoadResult>("session/load", params)
  }

  forkSession(params: AcpSessionForkParams): Promise<AcpSessionForkResult> {
    return this.request<AcpSessionForkResult>("session/fork", params)
  }

  listSessions(params: AcpSessionListParams = {}): Promise<AcpSessionListResult> {
    return this.request<AcpSessionListResult>("session/list", params)
  }

  closeSession(sessionId: string): Promise<unknown> {
    return this.request("session/close", { sessionId })
  }

  prompt(params: AcpSessionPromptParams): Promise<AcpSessionPromptResult> {
    return this.request<AcpSessionPromptResult>("session/prompt", params)
  }

  cancel(sessionId: string): void {
    this.#abortElicitations(sessionId)
    this.notify("session/cancel", { sessionId })
  }

  setConfigOption(sessionId: string, configId: string, value: string): Promise<AcpSessionState> {
    return this.request<AcpSessionState>("session/set_config_option", {
      configId,
      sessionId,
      value,
    })
  }

  setModel(sessionId: string, modelId: string): Promise<unknown> {
    return this.request("session/set_model", { modelId, sessionId })
  }

  setMode(sessionId: string, modeId: string): Promise<unknown> {
    return this.request("session/set_mode", { modeId, sessionId })
  }

  async dispose(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    const socket = this.#socket
    this.#socket = undefined
    const proc = this.#proc
    this.#proc = undefined
    this.#failAll(new Error("ACP client disposed"))
    if (socket) {
      try {
        socket.end()
        socket.destroy()
      } catch {}
    }
    if (!proc) return
    try {
      proc.stdin.end()
    } catch {}
    if (typeof proc.exitCode === "number") return
    proc.kill("SIGTERM")
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          proc.kill("SIGKILL")
        } catch {}
        resolve()
      }, 1500)
      timer.unref()
      proc.once("close", () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}
