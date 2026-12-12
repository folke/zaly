import type { Tool, ToolContext, ToolResult } from "@zaly/ai"
import type { Logger } from "@zaly/shared/logger"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import type { AcpHttpMcpServer, JsonRpcError, JsonRpcId } from "./types.ts"

import { toolRegistry } from "@zaly/agent"
import { runTool, toParts } from "@zaly/ai"
import { randomHash, toError } from "@zaly/shared"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "pathe"

/**
 * Curated Zaly tools bridged to external ACP agents over local HTTP MCP.
 * Kept in canonical order so the MCP tool list (and upstream prompt cache
 * prefix) remains 100% deterministic across restarts and ephemeral ports.
 */
export const DEFAULT_ACP_BRIDGE_TOOLS = ["grep", "find", "fetch"] as const

export type AcpBridgeToolName = (typeof DEFAULT_ACP_BRIDGE_TOOLS)[number]

export const ACP_MCP_SERVER_NAME = "zaly"

const SUPPORTED_SET = new Set<string>(DEFAULT_ACP_BRIDGE_TOOLS)
const MAX_BODY_BYTES = 4 * 1024 * 1024

type McpContentBlock =
  | { data: string; mimeType: string; type: "image" }
  | { text: string; type: "text" }

type McpCallToolResult = {
  content: McpContentBlock[]
  isError?: boolean
}

type RpcEnvelope = {
  id?: JsonRpcId
  jsonrpc?: string
  method?: string
  params?: unknown
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && Boolean(value) && !Array.isArray(value)
}

/**
 * Normalize a config/CLI `agentTools` value into a canonical, deterministic
 * list of supported bridge tool names.
 */
export function resolveAcpBridgeTools(value?: boolean | readonly string[]): AcpBridgeToolName[] {
  if (value === undefined || value === false) return []
  if (value === true) return [...DEFAULT_ACP_BRIDGE_TOOLS]
  const wanted = new Set(value.map((item) => item.trim().toLowerCase()).filter(Boolean))
  return DEFAULT_ACP_BRIDGE_TOOLS.filter((name) => wanted.has(name) && SUPPORTED_SET.has(name))
}

/**
 * Build a compact, 100% static host-context hint for `agy` ACP sessions so the
 * agent knows it is running inside Zaly rather than the standalone `agy` CLI.
 * Contains zero dynamic data (no session ids, paths, or timestamps) to preserve
 * prompt caching across turns and restarts.
 */
export function buildAgyHostPromptHint(): string {
  return "You are running inside Zaly via ACP, not standalone `agy`. For resume instructions, use `zaly --session <id>` / `za --session <id>` or `zaly --resume` (not `agy -r`)."
}

/**
 * Build the combined static `systemPrompt.append` payload for `agy` ACP sessions:
 * always includes the Zaly host hint, and appends the MCP tool hint when local
 * Zaly bridge tools are enabled.
 */
export function buildAgySystemPromptAppend(tools: readonly AcpBridgeToolName[] = []): string {
  const parts = [buildAgyHostPromptHint()]
  const mcpHint = buildAgyMcpPromptHint(tools)
  if (mcpHint) parts.push(mcpHint)
  return parts.join("\n\n")
}

/**
 * Build a compact, 100% static system prompt hint for `agy` so the model can
 * invoke bridged `zaly` MCP tools in a single step without reading schema JSON
 * files first. Contains zero dynamic data (no ports, paths, or timestamps) to
 * preserve prompt caching across restarts.
 */
export function buildAgyMcpPromptHint(tools: readonly AcpBridgeToolName[]): string | undefined {
  if (tools.length === 0) return undefined
  const specs: string[] = []
  if (tools.includes("grep")) {
    specs.push(
      "- `grep`: ripgrep content search (`{pattern, paths?, glob?, fixed_strings?, context?, limit?}`). Prefer over shell grep/rg."
    )
  }
  if (tools.includes("find")) {
    specs.push(
      "- `find`: ripgrep file discovery (`{glob?, paths?, hidden?, ignore?, limit?}`). Prefer over shell find."
    )
  }
  if (tools.includes("fetch")) {
    specs.push(
      "- `fetch`: HTTP fetch with HTML->Markdown conversion, JSON `jsonpath`, and image/PDF support (`{url, method?, headers?, query?, body?, format?, limit?, jsonpath?}`). Prefer over curl for static pages/APIs."
    )
  }
  if (specs.length === 0) return undefined
  return [
    `Zaly exposes local tools on MCP server \`${ACP_MCP_SERVER_NAME}\`. You already have their parameter specs below, so you may invoke them directly in one step via \`call_mcp_tool(ServerName="${ACP_MCP_SERVER_NAME}", ToolName=..., Arguments=...)\` without reading schema files first:`,
    ...specs,
  ].join("\n")
}

function sanitizeSchema(schema: unknown): Record<string, unknown> {
  try {
    const raw = JSON.stringify(schema)
    const cloned = JSON.parse(raw) as unknown
    if (isObject(cloned)) return cloned
  } catch {}
  return { properties: {}, type: "object" }
}

function formatFetchMeta(data: Record<string, unknown>): string {
  const status = typeof data.status === "number" ? data.status : undefined
  const statusText = typeof data.statusText === "string" ? data.statusText : ""
  const format = typeof data.format === "string" ? data.format : undefined
  const title = typeof data.title === "string" ? data.title : undefined
  const warning = typeof data.warning === "string" ? data.warning : undefined
  const parts: string[] = []
  if (status !== undefined) parts.push(`${status}${statusText ? ` ${statusText}` : ""}`)
  if (format) parts.push(format)
  if (title) parts.push(`title: ${JSON.stringify(title)}`)
  const lines: string[] = []
  if (parts.length > 0) lines.push(`[fetch ${parts.join(" · ")}]`)
  if (warning) lines.push(`[warning] ${warning}`)
  if (isObject(data.truncated)) {
    const fullPath =
      typeof data.truncated.fullOutputPath === "string" ? data.truncated.fullOutputPath : undefined
    const totalLines =
      typeof data.truncated.totalLines === "number" ? data.truncated.totalLines : undefined
    if (fullPath) {
      const detail = totalLines !== undefined ? ` (${totalLines} lines)` : ""
      lines.push(`[truncated${detail}: full output saved at ${fullPath}]`)
    }
  }
  return lines.join("\n")
}

async function formatMcpToolResult(
  result: ToolResult,
  sessionDir: string
): Promise<McpCallToolResult> {
  const content: McpContentBlock[] = []
  const parts = toParts(result.content)

  for (const part of parts) {
    if (part.type === "text") {
      if (part.text.length > 0) content.push({ text: part.text, type: "text" })
      continue
    }
    if (part.type === "error") {
      const prefix = part.code ? `${part.code}: ` : ""
      content.push({ text: `${prefix}${part.message}`, type: "text" })
      continue
    }
    if (part.type === "meta") {
      if (part.tag === "fetch" && isObject(part.data)) {
        const header = formatFetchMeta(part.data)
        if (header) content.push({ text: header, type: "text" })
      } else if (typeof part.content === "string" && part.content.length > 0) {
        content.push({ text: part.content, type: "text" })
      }
      continue
    }
    if (part.type === "image" && part.source.type === "base64") {
      content.push({
        data: part.source.data,
        mimeType: part.mime,
        type: "image",
      })
      continue
    }
    if (part.type === "pdf" && part.source.type === "base64") {
      try {
        // oxlint-disable-next-line no-await-in-loop
        await mkdir(sessionDir, { recursive: true })
        const pdfPath = join(sessionDir, `fetch-${randomHash()}.pdf`)
        const buf = Buffer.from(part.source.data, "base64")
        // oxlint-disable-next-line no-await-in-loop
        await writeFile(pdfPath, buf)
        content.push({
          text: `Saved PDF attachment to ${pdfPath} (${buf.byteLength} bytes). Inspect it with read_file.`,
          type: "text",
        })
      } catch (error) {
        content.push({
          text: `Failed to save PDF attachment: ${toError(error).message}`,
          type: "text",
        })
      }
    }
  }

  if (content.length === 0) {
    content.push({
      text: result.isError ? "Tool execution failed" : "(no output)",
      type: "text",
    })
  }

  return result.isError ? { content, isError: true } : { content }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0
    req.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk
      bytes += buf.byteLength
      if (bytes > MAX_BODY_BYTES) {
        req.destroy()
        reject(new Error("Request body too large"))
        return
      }
      chunks.push(buf)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body), "utf8")
  res.writeHead(status, {
    "Content-Length": String(payload.byteLength),
    "Content-Type": "application/json",
  })
  res.end(payload)
}

function rpcOk(id: JsonRpcId, result: unknown) {
  return { id, jsonrpc: "2.0", result }
}

function rpcErr(id: JsonRpcId | undefined, error: JsonRpcError) {
  return { error, ...(id !== undefined ? { id } : {}), jsonrpc: "2.0" }
}

export type AcpMcpServerOptions = {
  cwd: string
  logger?: Logger
  sessionDir?: string
  tools: readonly AcpBridgeToolName[]
  version?: string
}

/**
 * Ephemeral loopback Streamable HTTP MCP server exposing selected Zaly tools
 * (`grep`, `find`, `fetch`) to an ACP agent subprocess.
 */
export class AcpMcpServer {
  readonly #cwd: string
  readonly #logger?: Logger
  readonly #sessionDir: string
  readonly #version: string
  readonly #token: string
  readonly #loaded = new Map<AcpBridgeToolName, Tool>()
  readonly #inflight = new Set<AbortController>()
  #enabled: AcpBridgeToolName[] = []
  #server?: Server
  #url?: string
  #closed = false

  constructor(opts: AcpMcpServerOptions) {
    this.#cwd = opts.cwd
    this.#logger = opts.logger
    this.#sessionDir = opts.sessionDir ?? join(tmpdir(), "zaly-acp-mcp")
    this.#version = opts.version ?? "0.5.0"
    this.#token = randomBytes(24).toString("hex")
    this.#enabled = resolveAcpBridgeTools(opts.tools)
  }

  get tools(): readonly AcpBridgeToolName[] {
    return this.#enabled
  }

  get url(): string | undefined {
    return this.#url
  }

  acpConfig(): AcpHttpMcpServer {
    if (!this.#url) throw new Error("AcpMcpServer has not been started")
    return {
      headers: [{ name: "Authorization", value: `Bearer ${this.#token}` }],
      name: ACP_MCP_SERVER_NAME,
      type: "http",
      url: this.#url,
    }
  }

  async setTools(tools: readonly AcpBridgeToolName[]): Promise<void> {
    this.#enabled = resolveAcpBridgeTools(tools)
    await this.#ensureLoaded()
  }

  async start(): Promise<void> {
    if (this.#server || this.#closed) return
    await this.#ensureLoaded()

    const server = createServer((req, res) => {
      void this.#handleHttp(req, res)
    })

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject)
        resolve()
      })
    })

    const addr = server.address()
    if (!addr || typeof addr === "string") {
      server.close()
      throw new Error("Failed to bind local ACP MCP server")
    }
    this.#server = server
    this.#url = `http://127.0.0.1:${addr.port}/mcp`
    this.#logger?.debug(`[acp mcp] listening on ${this.#url} (${this.#enabled.join(", ")})`)
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    for (const ac of this.#inflight) ac.abort()
    this.#inflight.clear()
    const server = this.#server
    this.#server = undefined
    this.#url = undefined
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  async #ensureLoaded(): Promise<void> {
    await Promise.all(
      this.#enabled.map(async (name) => {
        if (this.#loaded.has(name)) return
        const tool = await toolRegistry.load(name)
        this.#loaded.set(name, tool)
      })
    )
  }

  #isAuthorized(req: IncomingMessage): boolean {
    const raw = req.headers.authorization
    if (typeof raw !== "string" || !raw.startsWith("Bearer ")) return false
    const provided = Buffer.from(raw.slice(7), "utf8")
    const expected = Buffer.from(this.#token, "utf8")
    if (provided.byteLength !== expected.byteLength) return false
    return timingSafeEqual(provided, expected)
  }

  async #handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.#isAuthorized(req)) {
      writeJson(res, 401, { error: "Unauthorized" })
      return
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" })
      res.end()
      return
    }

    let rawBody: string
    try {
      rawBody = await readBody(req)
    } catch (error) {
      writeJson(res, 400, rpcErr(undefined, { code: -32_700, message: toError(error).message }))
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(rawBody)
    } catch {
      writeJson(res, 400, rpcErr(undefined, { code: -32_700, message: "Invalid JSON" }))
      return
    }

    const ac = new AbortController()
    this.#inflight.add(ac)
    const onClose = () => {
      if (!res.writableEnded) ac.abort()
    }
    res.once("close", onClose)

    try {
      if (Array.isArray(parsed)) {
        const settled = await Promise.all(parsed.map((item) => this.#dispatch(item, ac.signal)))
        const responses = settled.filter(
          (item): item is Record<string, unknown> => item !== undefined
        )
        if (responses.length === 0) {
          res.writeHead(202)
          res.end()
        } else {
          writeJson(res, 200, responses)
        }
        return
      }

      const reply = await this.#dispatch(parsed, ac.signal)
      if (reply === undefined) {
        res.writeHead(202)
        res.end()
      } else {
        writeJson(res, 200, reply)
      }
    } catch (error) {
      this.#logger?.warn(`[acp mcp] request failed: ${toError(error).message}`)
      if (!res.headersSent) {
        writeJson(res, 500, rpcErr(undefined, { code: -32_603, message: toError(error).message }))
      }
    } finally {
      res.off("close", onClose)
      this.#inflight.delete(ac)
    }
  }

  async #dispatch(raw: unknown, signal: AbortSignal): Promise<Record<string, unknown> | undefined> {
    if (!isObject(raw)) {
      return rpcErr(undefined, { code: -32_600, message: "Invalid JSON-RPC request" })
    }
    const msg = raw as RpcEnvelope
    const method = typeof msg.method === "string" ? msg.method : undefined
    const id = typeof msg.id === "number" || typeof msg.id === "string" ? msg.id : undefined

    if (!method) {
      return id !== undefined
        ? rpcErr(id, { code: -32_600, message: "Missing JSON-RPC method" })
        : undefined
    }

    // Notifications (no id) get 202 Accepted without a JSON-RPC response body.
    if (id === undefined) return undefined

    switch (method) {
      case "server/discover":
      case "ping": {
        return rpcOk(id, {})
      }
      case "initialize": {
        const params = isObject(msg.params) ? msg.params : {}
        const protocolVersion =
          typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-03-26"
        return rpcOk(id, {
          capabilities: { tools: {} },
          protocolVersion,
          serverInfo: {
            name: ACP_MCP_SERVER_NAME,
            version: this.#version,
          },
        })
      }
      case "tools/list": {
        await this.#ensureLoaded()
        const tools = this.#enabled
          .map((name) => this.#loaded.get(name))
          .filter((tool): tool is Tool => tool !== undefined)
          .map((tool) => ({
            description: tool.desc ?? "",
            inputSchema: sanitizeSchema(tool.params),
            name: tool.name,
          }))
        return rpcOk(id, { tools })
      }
      case "tools/call": {
        const params = isObject(msg.params) ? msg.params : {}
        const name = typeof params.name === "string" ? params.name : ""
        if (!this.#enabled.includes(name as AcpBridgeToolName)) {
          return rpcOk(id, {
            content: [{ text: `Unknown or disabled Zaly MCP tool: ${name}`, type: "text" }],
            isError: true,
          })
        }
        await this.#ensureLoaded()
        const tool = this.#loaded.get(name as AcpBridgeToolName)
        if (!tool) {
          return rpcOk(id, {
            content: [{ text: `Failed to load Zaly MCP tool: ${name}`, type: "text" }],
            isError: true,
          })
        }
        const toolArgs = params.arguments ?? {}
        const toolCtx: ToolContext = {
          cwd: this.#cwd,
          name: tool.name,
          sessionDir: this.#sessionDir,
          signal,
        }
        const result = await runTool(tool, toolArgs, toolCtx, { preflight: false })
        const mcpResult = await formatMcpToolResult(result, this.#sessionDir)
        return rpcOk(id, mcpResult)
      }
      default: {
        return rpcErr(id, { code: -32_601, message: `Method not found: ${method}` })
      }
    }
  }
}
