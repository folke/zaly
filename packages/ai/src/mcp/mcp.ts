import type { Logger } from "@zaly/shared/logger"
import type { McpResourceFilter } from "./resource.ts"
import type { McpTool, McpToolContext } from "./tools.ts"

import { McpClient } from "./client.ts"

export type McpServerConfig = {
  /** One sentence description of what this server is for.
   * If not set, the server's instructions is used instead. */
  description?: string
  /** Enable this server. Defaults to false. */
  enabled?: boolean
  /** Filter advertised tool names. Defaults to all tools on an enabled server. */
  tools?: McpResourceFilter
} & (
  | {
      type: "stdio"
      command: string
      args?: string[]
      env?: Record<string, string>
    }
  | { type: "http"; url: string; headers?: Record<string, string> }
)

export type McpStatus = "disconnected" | "connecting" | "connected" | "failed"

export type McpOptions = {
  servers: Partial<Record<string, McpServerConfig>>
  logger: Logger
  cwd: string
}

/** Owns server connections and the tool allowlists for one CLI instance. */
export class McpManager {
  #clients = new Map<string, McpClient>()
  #loading?: Promise<void>
  #closed = false
  #opts: McpOptions

  constructor(opts: McpOptions) {
    this.#opts = opts
  }

  /** Reconcile enabled servers without reconnecting for catalog policy changes. */
  load(opts: Partial<McpOptions> = {}): Promise<void> {
    if (this.#closed) return Promise.resolve()
    const next = { ...this.#opts, ...opts }
    this.#opts = next
    const loading = (this.#loading ?? Promise.resolve())
      .then(() => {
        if (!this.#closed && next === this.#opts) return this.#reconcile(next)
      })
      .finally(() => {
        if (this.#loading === loading) this.#loading = undefined
      })
    return (this.#loading = loading)
  }

  async #reconcile(opts: McpOptions) {
    const { cwd, logger, servers } = opts
    const retired = new Map<string, Promise<void>>()
    for (const [id, client] of this.#clients) {
      const config = Object.hasOwn(servers, id) ? servers[id] : undefined
      if (!config?.enabled || !client.configure({ config, cwd })) {
        this.#clients.delete(id)
        retired.set(id, client.close())
      }
    }
    const opening = Object.entries(servers).map(async ([id, config]) => {
      if (!config?.enabled || this.#clients.has(id)) return
      const closing = retired.get(id)
      if (closing) await closing
      if (this.#closed || opts !== this.#opts) return
      try {
        await this.#connect(id, config)
      } catch (error) {
        if (this.#clients.has(id))
          logger.warn(error instanceof Error ? error.message : String(error))
      }
    })
    await Promise.all([...retired.values(), ...opening])
  }

  async #connect(id: string, config: McpServerConfig): Promise<McpClient> {
    const { cwd, logger } = this.#opts
    const client =
      this.#clients.get(id) ?? new McpClient({ config, cwd, id, logger: logger.child(id) })
    this.#clients.set(id, client)
    await client.connect()
    return client
  }

  /** Open a configured server for inspection, even if it is disabled. */
  async client(id: string): Promise<McpClient> {
    await this.#ready()
    if (this.#closed) throw new Error("MCP manager is closed")
    const { servers } = this.#opts
    const config = Object.hasOwn(servers, id) ? servers[id] : undefined
    if (!config) throw new Error(`Unknown MCP server ${id}`)
    const existing = this.#clients.get(id)
    if (existing?.signal.aborted) this.#clients.delete(id)
    return this.#connect(id, config)
  }

  async clients({
    id,
    enabled = id === undefined ? true : undefined,
  }: { id?: string; enabled?: boolean } = {}): Promise<McpClient[]> {
    await this.#ready()
    return [...this.#clients.values()].filter(
      (client) =>
        (id === undefined || client.id === id) &&
        (enabled === undefined || (client.config.enabled ?? false) === enabled)
    )
  }

  async tools({ server }: { server?: string } = {}): Promise<McpTool[]> {
    const clients = await this.clients({ enabled: true, id: server })
    return clients.flatMap((client) => client.tools({ enabled: true }))
  }

  async call(tool: McpTool, args: unknown, ctx: McpToolContext) {
    const { callMcpTool } = await import("./tools.ts")
    return callMcpTool(tool, args, ctx, {
      enabled: () =>
        !this.#loading &&
        this.#clients.get(tool.client.id) === tool.client &&
        tool.client.config.enabled === true,
      ready: () => this.#ready(),
    })
  }

  async #ready(): Promise<void> {
    // A settings change may queue another load while this one is running.
    // oxlint-disable-next-line no-await-in-loop
    while (this.#loading) await this.#loading
  }

  async close(): Promise<void> {
    this.#closed = true
    const clients = [...this.#clients.values()]
    this.#clients.clear()
    await Promise.all([this.#loading, ...clients.map((client) => client.close())])
  }

  async prompt(): Promise<string> {
    const clients = await this.clients()
    const sections = clients.map((client) => client.prompt()).filter(Boolean)
    const help = [
      '- Find functions by task with `mcp_search({ query: "list entities by area" })`.',
      '- Get details and input/output types with `mcp_inspect({ tools: ["namespace.functionName"] })`.',
      "- In `mcp_run`, call `await namespace.functionName(args)` and use `console.log()` to return only what you need, including images.",
    ]
    return sections.length ? ["## MCP Servers", help.join("\n"), ...sections].join("\n\n") : ""
  }
}
