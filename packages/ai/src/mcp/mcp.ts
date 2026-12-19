import type { Logger } from "@zaly/shared/logger"
import type { McpClient, McpToolFilter } from "./client.ts"
import type { McpAuthStore, McpSignInCallbacks } from "./oauth.ts"
import type { McpTool, McpToolContext } from "./tools.ts"

export type McpServerConfig = {
  /** One sentence description of what this server is for.
   * If not set, the server's instructions is used instead. */
  description?: string
} & (
  | {
      type: "stdio"
      command: string
      args?: string[]
      env?: Record<string, string>
    }
  | { type: "http"; url: string; headers?: Record<string, string> }
)

export type McpRegistration = {
  /** Server ID to register. */
  id: string
  /** Server configuration to register. */
  config: McpServerConfig
  /** Plugin entry path, when registered by a plugin. */
  plugin?: string
  source?: string
  scope?: "user" | "project"
}

export type McpStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "failed"
  | "sign-in-required"
  | "credentials-rejected"

export type McpOptions = {
  servers: Partial<Record<string, McpServerConfig>>
  toolEnabled?: (tool: McpTool) => boolean
  logger: Logger
  cwd: string
  /** File for endpoint-bound OAuth credentials. Omit for in-memory credentials. */
  authPath?: string
}

/** Owns server connections and the tool allowlists for one CLI instance. */
export class McpManager {
  #clients = new Map<string, McpClient>()
  #loading?: Promise<void>
  #closed = false
  #opts: McpOptions
  #auth?: Promise<McpAuthStore>
  #signingIn = new Map<string, Promise<McpClient | undefined>>()

  constructor(opts: McpOptions) {
    this.#opts = opts
  }

  /** Reconcile enabled servers without reconnecting for catalog policy changes. */
  load(opts: Partial<Omit<McpOptions, "authPath">> = {}): Promise<void> {
    if (this.#closed) return Promise.resolve()
    const next = { ...this.#opts, ...opts }
    this.#opts = next
    const loading = (this.#loading ?? Promise.resolve())
      .then(() => {
        if (!this.#closed && next === this.#opts) return this.#reconcile()
      })
      .finally(() => {
        if (this.#loading === loading) this.#loading = undefined
      })
    return (this.#loading = loading)
  }

  async #reconcile() {
    const opts = this.#opts
    const { cwd, logger, servers } = opts
    const retired = new Map<string, Promise<void>>()
    for (const [id, client] of this.#clients) {
      const config = Object.hasOwn(servers, id) ? servers[id] : undefined
      if (!config || !client.configure({ config, cwd, toolEnabled: opts.toolEnabled })) {
        this.#clients.delete(id)
        retired.set(id, client.close())
      }
    }
    const opening = Object.entries(servers).map(async ([id, config]) => {
      if (!config || this.#clients.has(id)) return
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

  #assertOpen() {
    if (this.#closed) throw new Error("MCP manager is closed")
  }

  #authStore(): Promise<McpAuthStore> {
    return (this.#auth ??= import("./oauth.ts").then(
      ({ McpAuthStore }) => new McpAuthStore(this.#opts.authPath)
    ))
  }

  async #connect(id: string, config: McpServerConfig): Promise<McpClient> {
    const [{ McpClient }, auth] = await Promise.all([import("./client.ts"), this.#authStore()])
    this.#assertOpen()
    const { cwd, logger, servers, toolEnabled } = this.#opts
    if (!Object.hasOwn(servers, id) || servers[id] !== config)
      throw new Error(`MCP server ${id} changed before connecting`)
    const client =
      this.#clients.get(id) ??
      new McpClient({ config, cwd, id, logger: logger.child(id), toolEnabled }, auth)
    this.#clients.set(id, client)
    await client.connect()
    return client
  }

  /** Connect or retry an enabled server. */
  async client(id: string): Promise<McpClient> {
    await this.waitReady()
    this.#assertOpen()
    const { servers } = this.#opts
    const config = Object.hasOwn(servers, id) ? servers[id] : undefined
    if (!config) throw new Error(`Unknown MCP server ${id}`)
    const existing = this.#clients.get(id)
    if (existing?.signal.aborted) this.#clients.delete(id)
    return this.#connect(id, config)
  }

  /** Replace the connection to an enabled server. */
  async reconnect(id: string): Promise<McpClient> {
    await this.waitReady()
    const existing = this.#clients.get(id)
    if (existing) {
      this.#clients.delete(id)
      await existing.close()
    }
    return this.client(id)
  }

  /** Explicitly authorize an enabled HTTP server. */
  async signIn(id: string, callbacks: McpSignInCallbacks): Promise<McpClient | undefined> {
    await this.waitReady()
    this.#assertOpen()
    if (callbacks.signal?.aborted) return
    const [{ McpClient }, auth] = await Promise.all([import("./client.ts"), this.#authStore()])
    await this.waitReady()
    this.#assertOpen()
    if (callbacks.signal?.aborted) return
    const { cwd, logger, servers, toolEnabled } = this.#opts
    const config = Object.hasOwn(servers, id) ? servers[id] : undefined
    if (!config) throw new Error(`Unknown MCP server ${id}`)
    if (config.type !== "http") throw new Error(`MCP server ${id} does not use HTTP`)
    const pending = this.#signingIn.get(id)
    if (pending) return pending
    const existing = this.#clients.get(id)
    if (existing?.status === "connected") return existing
    const client = new McpClient({ config, cwd, id, logger: logger.child(id), toolEnabled }, auth)
    this.#clients.set(id, client)
    const signingIn = (async () => {
      try {
        await existing?.close()
        await client.connect(callbacks)
        client.signal.throwIfAborted()
        return client
      } catch (error) {
        const { McpAuthCancelledError } = await import("./oauth.ts")
        if (
          callbacks.signal?.aborted ||
          error instanceof McpAuthCancelledError ||
          this.#clients.get(id) !== client
        )
          return
        throw error
      } finally {
        this.#signingIn.delete(id)
      }
    })()
    this.#signingIn.set(id, signingIn)
    return signingIn
  }

  clients(opts: { id?: string } = {}): McpClient[] {
    return [...this.#clients.values()].filter(
      (client) => opts.id === undefined || client.id === opts.id
    )
  }

  actions(opts: McpToolFilter = {}): Map<string, McpTool> {
    const actions = new Map<string, McpTool>()
    for (const client of this.#clients.values()) {
      for (const tool of client.tools({ enabled: true, ...opts })) {
        actions.set(tool.name, tool)
      }
    }
    return actions
  }

  tools(opts: McpToolFilter = {}): McpTool[] {
    return [...this.actions(opts).values()]
  }

  async call(tool: McpTool, args: unknown, ctx: McpToolContext) {
    const { callMcpTool } = await import("./tools.ts")
    return callMcpTool(tool, args, ctx, {
      enabled: () => !this.#loading && this.actions().get(tool.name) === tool,
      ready: () => this.waitReady(),
    })
  }

  async waitReady(): Promise<void> {
    // A settings change may queue another load while this one is running.
    // oxlint-disable-next-line no-await-in-loop
    while (this.#loading) await this.#loading
  }

  async close(): Promise<void> {
    this.#closed = true
    const clients = [...this.#clients.values()]
    this.#clients.clear()
    await Promise.all([
      this.#loading,
      ...clients.map((client) => client.close()),
      Promise.allSettled(this.#signingIn.values()),
    ])
  }

  prompt(opts: McpToolFilter = {}): string {
    const clients = this.clients().toSorted((a, b) => a.id.localeCompare(b.id))
    const sections = clients.map((client) => client.prompt(opts)).filter(Boolean)
    const help = [
      '- Find functions by task with `mcp_search({ query: "list entities by area" })`.',
      '- Get details and input/output types with `mcp_inspect({ tools: ["namespace.functionName"] })`.',
      "- In `mcp_run`, call `await namespace.functionName(args)` and use `console.log()` to return only what you need, including images.",
      "",
      `\`\`\`ts\n${types.trim()}\n\`\`\``,
    ]
    return sections.length ? ["## MCP Servers", help.join("\n"), ...sections].join("\n\n") : ""
  }
}

const types = `
type Resource = {
  type: "resource"
  resource: {
    uri: string
    mimeType?: string
  } & ({ /** base64 */ blob: string } | { text: string })
}

type ResourceLink = {
  type: "resource_link"
  uri: string
  name: string
  description?: string
  mimeType?: string
}

/** data is base64-encoded. */
type Media<T> = { type: T; mimeType: string; data: string }

type McpResult<T = never> = {
  result?: T
  text?: string
  images?: Media<"image">[]
  audio?: Media<"audio">[]
  links?: ResourceLink[]
  resources?: Resource[]
}

/** MCP function errors throw */
const r = await namespace.functionName({ /* args */ }) // → McpResult<OptionalStructuredResultType>

console.log(r) // Get back full result
console.log(r.result ?? r.text) // Get back structured result or text only
console.log(r.images) // Get back images only
`
