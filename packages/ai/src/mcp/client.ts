import type {
  Client,
  DiscoverResult,
  ListToolsResult,
  ServerCapabilities,
} from "@modelcontextprotocol/client"
import type { Logger } from "@zaly/shared/logger"
import type { McpServerConfig, McpStatus } from "./mcp.ts"
import type { McpAuthStatus, McpAuthStore, McpSignInCallbacks } from "./oauth.ts"
import type { McpTool } from "./tools.ts"

import { SdkError, SdkErrorCode } from "@modelcontextprotocol/client"
import { isDeepStrictEqual } from "node:util"
import { isLoopback, McpAuthCancelledError, McpAuthError, McpOAuth } from "./oauth.ts"
import { McpResourceMatcher } from "./resource.ts"

const CONNECT_TIMEOUT = 10_000
const SUPPORTED_PROTOCOL_VERSIONS = ["2026-07-28", "2025-11-25"]

function authStatus(error: unknown): McpAuthStatus | undefined {
  if (error instanceof McpAuthError) return error.status
  if (error instanceof SdkError && error.code === SdkErrorCode.ClientHttpAuthentication)
    return "credentials-rejected"
}

export type McpToolDefinition = ListToolsResult["tools"][number]

function resolveEnv(values?: Record<string, string>): Record<string, string> | undefined {
  if (!values) return
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
        const resolved = process.env[name]
        if (resolved === undefined) throw new Error(`Missing environment variable ${name}`)
        return resolved
      }),
    ])
  )
}

function transportConfig(config: McpServerConfig, cwd: string) {
  return config.type === "stdio"
    ? [config.type, config.command, config.args, config.env, cwd]
    : [config.type, config.url, config.headers]
}

function norm(s: string): string {
  return s.replaceAll(/[^A-Za-z0-9_]+/g, "_")
}

// Prefix server IDs that cannot be used as bare bindings in an async script.
const reservedNamespaces = new Set(
  "arguments await break case catch class console const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof let new null package private protected public return static super switch this throw true try typeof undefined var void while with yield".split(
    " "
  )
)

function namespace(id: string): string {
  const name = norm(id)
  return /^\d/.test(name) || reservedNamespaces.has(name) ? `_${name}` : name
}

export type McpClientOptions = {
  id: string
  cwd: string
  config: McpServerConfig
  logger?: Logger
}

export type McpToolFilter = {
  enabled?: boolean
  server?: string
  filter?: (tool: McpTool) => boolean
}

/** One SDK connection and its current catalog. Reconnect with a new instance. */
export class McpClient {
  #opts: McpClientOptions
  #matcher: McpResourceMatcher
  #controller = new AbortController()
  #client?: Client
  #oauth?: McpOAuth
  #tools: McpTool[] = []
  #pending?: Promise<void>
  #closing?: Promise<void>
  #status: McpStatus = "disconnected"

  constructor(
    opts: McpClientOptions,
    private auth?: McpAuthStore
  ) {
    this.#opts = opts
    this.#matcher = new McpResourceMatcher(opts.config.tools)
  }

  get config(): McpServerConfig {
    return this.#opts.config
  }

  configure(opts: { config?: McpServerConfig; cwd?: string } = {}): boolean {
    const { config, cwd } = { ...this.#opts, ...opts }
    if (!isDeepStrictEqual(transportConfig(this.config, this.cwd), transportConfig(config, cwd)))
      return false
    if (!isDeepStrictEqual(this.config.tools, config.tools)) {
      this.#matcher = new McpResourceMatcher(config.tools)
      for (const tool of this.#tools) tool.enabled = this.#matcher.match(tool.def.name)
    }
    this.#opts = { ...this.#opts, config, cwd }
    return true
  }

  prompt(opts: McpToolFilter): string | undefined {
    const names = this.tools({ enabled: true, ...opts })
      .map(({ name }) => name.split(".").pop() ?? "")
      .toSorted()
    if (!names.length) return
    const description = (this.config.description ?? this.instructions)
      ?.trim()
      .split(/\n\s*\n/, 1)[0]
      ?.slice(0, 300)
    return [
      `### ${this.id}`,
      description,
      `- Namespace: ${namespace(this.id)}`,
      `- Functions: ${names.join(", ")}`,
    ]
      .filter(Boolean)
      .join("\n\n")
  }

  get instructions(): string | undefined {
    return this.#client?.getInstructions()
  }

  get id(): string {
    return this.#opts.id
  }

  get cwd(): string {
    return this.#opts.cwd
  }

  /** Whether this connection has received a Bearer challenge eligible for OAuth. */
  get canSignIn(): boolean {
    return this.#oauth?.canSignIn ?? false
  }

  get status(): McpStatus {
    return this.#status
  }

  get #logger(): Logger | undefined {
    return this.#opts.logger
  }

  get sdk(): Client | undefined {
    return this.status === "connected" ? this.#client : undefined
  }

  get signal(): AbortSignal {
    return this.#controller.signal
  }

  get discovery(): DiscoverResult | undefined {
    return this.#client?.getDiscoverResult()
  }

  get capabilities(): ServerCapabilities | undefined {
    return this.#client?.getServerCapabilities()
  }

  tools(opts: McpToolFilter = {}): readonly Readonly<McpTool>[] {
    if (opts.enabled && this.config.tools?.enabled === false) return []
    return this.#tools.filter(
      (t) =>
        (opts.enabled === undefined || t.enabled === opts.enabled) &&
        (opts.filter?.(t) ?? true) &&
        (opts.server === undefined || t.client.id === opts.server)
    )
  }

  connect(callbacks?: McpSignInCallbacks): Promise<void> {
    this.signal.throwIfAborted()
    if (this.#status === "connected") return Promise.resolve()
    if (this.#pending) return this.#pending
    this.#status = "connecting"
    return (this.#pending = this.#connect(callbacks))
  }

  async #connect(callbacks?: McpSignInCallbacks): Promise<void> {
    const { id, config } = this
    const signal = callbacks?.signal
      ? AbortSignal.any([this.signal, callbacks.signal])
      : this.signal
    const timeout = callbacks ? 310_000 : CONNECT_TIMEOUT
    const logger = this.#logger
    try {
      const { Client } = await import("@modelcontextprotocol/client")
      const client = new Client(
        { name: "zaly", version: "1" },
        {
          capabilities: {},
          defaultCacheTtlMs: 60_000,
          listChanged: {
            tools: {
              onChanged: (error, tools) => {
                if (signal.aborted) return
                if (error) logger?.warn(`Could not refresh MCP tools for ${id}`)
                else if (tools) this.#updateTools(tools)
              },
            },
          },
          logger,
          supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
          versionNegotiation: {
            mode: "auto",
            probe: { timeoutMs: config.type === "stdio" ? 1000 : timeout },
          },
        }
      )
      const transport = await this.#transport(callbacks)
      signal.throwIfAborted()
      this.#client = client
      await client.connect(transport, { signal, timeout })
      signal.throwIfAborted()
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- SDK callback
      client.onclose = () => {
        if (!this.signal.aborted) void this.#fail()
      }
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- SDK callback
      client.onerror = (error) => {
        const status = authStatus(error)
        if (status && this.status === "connected") void this.#fail(status)
      }
      if (this.capabilities?.tools) {
        const initial = this.#tools
        const { tools } = await client.listTools(undefined, { signal, timeout })
        signal.throwIfAborted()
        if (this.#tools === initial) this.#updateTools(tools)
      }
      this.#status = "connected"
    } catch (error) {
      const status = authStatus(error)
      await this.#fail(status ?? (callbacks?.signal?.aborted ? "sign-in-required" : "failed"))
      if (error instanceof McpAuthCancelledError || (callbacks && error instanceof McpAuthError))
        throw error
      if (status) {
        // oxlint-disable-next-line eslint/preserve-caught-error -- Do not propagate upstream auth response bodies.
        throw new Error(
          `MCP server ${id}: ${status === "sign-in-required" ? "sign-in required" : "credentials rejected"}.`
        )
      }
      throw new Error(
        `Could not connect to MCP server ${id}. Check its configuration and whether it is reachable.`,
        { cause: error }
      )
    } finally {
      this.#oauth?.finishSignIn()
      this.#pending = undefined
    }
  }

  #updateTools(defs: McpToolDefinition[]): void {
    const ret: McpTool[] = []
    for (const def of defs) {
      const method = norm(def.name)
      const name = `${namespace(this.id)}.${/^\d/.test(method) ? `_${method}` : method}`
      ret.push({
        client: this,
        def,
        enabled: this.#matcher.match(def.name),
        name,
      })
    }
    this.#tools = ret
  }

  async #transport(callbacks?: McpSignInCallbacks) {
    const config = this.config
    if (config.type === "stdio") {
      const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio")
      return new StdioClientTransport({
        args: config.args,
        command: config.command,
        cwd: this.cwd,
        env: resolveEnv(config.env),
        maxBufferSize: 32 * 1024 * 1024,
        stderr: "ignore",
      })
    }
    const url = new URL(config.url)
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash)
      throw new Error("MCP requires an HTTP(S) URL without user info")
    const headers = new Headers(resolveEnv(config.headers))
    const secure = url.protocol === "https:" || isLoopback(url)
    if (headers.keys().next().done === false && !secure)
      throw new Error("MCP headers require HTTPS outside loopback")
    const store = secure && !headers.has("Authorization") ? this.auth : undefined
    if (callbacks && !store) throw new McpAuthError("credentials-rejected")
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client")
    if (store)
      this.#oauth = new McpOAuth(url, store, this.signal, {
        callbacks,
        credentials: await store.get(url.href),
        name: this.id,
      })
    return new StreamableHTTPClientTransport(url, {
      authProvider: this.#oauth ?? {
        onUnauthorized: () => {
          throw new McpAuthError("credentials-rejected")
        },
        token: async () => undefined,
      },
      onInsufficientScope: "throw",
      requestInit: { headers, redirect: "error" },
    })
  }

  async #fail(status: McpStatus = "failed"): Promise<void> {
    if (this.signal.aborted) return
    this.#status = status
    await this.#dispose()
  }

  close(): Promise<void> {
    this.#status = "disconnected"
    return this.#dispose()
  }

  #dispose(): Promise<void> {
    this.#controller.abort()
    this.#tools = []
    return (this.#closing ??= this.#client?.close().catch(() => {}) ?? Promise.resolve())
  }
}
