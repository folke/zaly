import type {
  Client,
  DiscoverResult,
  ListToolsResult,
  ServerCapabilities,
} from "@modelcontextprotocol/client"
import type { Logger } from "@zaly/shared/logger"
import type { McpServerConfig, McpStatus } from "./mcp.ts"
import type { McpTool } from "./tools.ts"

import { isDeepStrictEqual } from "node:util"
import { McpResourceMatcher } from "./resource.ts"

const CONNECT_TIMEOUT = 10_000
const SUPPORTED_PROTOCOL_VERSIONS = ["2026-07-28", "2025-11-25"]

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

/** One SDK connection and its current catalog. Reconnect with a new instance. */
export class McpClient {
  #opts: McpClientOptions
  #matcher: McpResourceMatcher
  #controller = new AbortController()
  #client?: Client
  #tools: McpTool[] = []
  #pending?: Promise<void>
  #closing?: Promise<void>
  #status: McpStatus = "disconnected"

  constructor(opts: McpClientOptions) {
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

  prompt(visible: (action: string) => boolean = () => true): string | undefined {
    const names = this.tools({ enabled: true })
      .filter(({ name }) => visible(name))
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

  tools(opts: { enabled?: boolean } = {}): readonly Readonly<McpTool>[] {
    if (opts.enabled === undefined) return this.#tools
    if (opts.enabled && this.config.tools?.enabled === false) return []
    return this.#tools.filter(({ enabled }) => enabled === opts.enabled)
  }

  connect(): Promise<void> {
    this.signal.throwIfAborted()
    if (this.#status === "connected") return Promise.resolve()
    if (this.#pending) return this.#pending
    this.#status = "connecting"
    return (this.#pending = this.#connect())
  }

  async #connect(): Promise<void> {
    const { signal, id, config } = this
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
            probe: { timeoutMs: config.type === "stdio" ? 1000 : CONNECT_TIMEOUT },
          },
        }
      )
      const transport = await this.#transport()
      signal.throwIfAborted()
      this.#client = client
      await client.connect(transport, { signal, timeout: CONNECT_TIMEOUT })
      signal.throwIfAborted()
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- SDK callback
      client.onclose = () => {
        if (!signal.aborted) void this.#fail()
      }
      if (this.capabilities?.tools) {
        const initial = this.#tools
        const { tools } = await client.listTools(undefined, { signal, timeout: CONNECT_TIMEOUT })
        signal.throwIfAborted()
        if (this.#tools === initial) this.#updateTools(tools)
      }
      this.#status = "connected"
    } catch (error) {
      await this.#fail()
      throw new Error(
        `Could not connect to MCP server ${id}. Check its configuration and whether it is reachable.`,
        { cause: error }
      )
    } finally {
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

  async #transport() {
    const config = this.config
    if (config.type === "stdio") {
      const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio")
      return new StdioClientTransport({
        args: config.args,
        command: config.command,
        cwd: this.cwd,
        env: resolveEnv(config.env),
        stderr: "ignore",
      })
    }
    const url = new URL(config.url)
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash)
      throw new Error("MCP requires an HTTP(S) URL without user info")
    const headers = resolveEnv(config.headers)
    if (
      headers &&
      Object.keys(headers).length &&
      url.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      throw new Error("MCP headers require HTTPS outside loopback")
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client")
    return new StreamableHTTPClientTransport(url, { requestInit: { headers, redirect: "error" } })
  }

  async #fail(): Promise<void> {
    if (this.signal.aborted) return
    this.#status = "failed"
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
