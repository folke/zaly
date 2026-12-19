import type { McpServerConfig } from "../src/mcp/mcp.ts"

import { Logger } from "@zaly/shared/logger"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { inspectTool } from "../src/mcp/inspect.ts"
import { McpManager } from "../src/mcp/mcp.ts"

const fixture = String.raw`
const readline = require('node:readline');
const write = (value) => console.log(JSON.stringify(value));
readline.createInterface({input: process.stdin}).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'tools/call' && params.arguments.value === 'hang') return;
  if (id === undefined) return;
  if (method === 'server/discover') return write({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  const result = method === 'initialize' ? {
    protocolVersion: '2025-11-25', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'fixture', version: '1' }
  } : method === 'tools/list' ? params?.cursor ? { tools: [
    {name: 'other', inputSchema: {type: 'object'}},
  ] } : { nextCursor: 'next', tools: [
    {name: 'echo', inputSchema: { type: 'object', required: ['value'], properties: { value: { type: 'string' } } }},
  ] } : params.arguments.value === 'cwd' ? { content: [], structuredContent: {cwd: process.cwd()} }
  : params.arguments.value === 'fail' ? { isError: true, content: [{type: 'text', text: 'fixture failure'}] }
  : params.arguments.value === 'json' ? {
    content: [{type: 'text', text: '{\n  "second": 2,\n  "first": 1\n}'}],
    structuredContent: {first: 1, second: 2},
  } : {
    content: [
      {type: 'text', text: params.arguments.value},
      {type: 'image', mimeType: 'image/png', data: 'aGk='},
      {type: 'text', text: JSON.stringify({value: params.arguments.value}, null, 2)},
    ],
    structuredContent: {value: params.arguments.value},
  };
  write({ jsonrpc: '2.0', id, result });
});`

const stdio = { args: ["-e", fixture], command: process.execPath, type: "stdio" } as const
const local = (): McpServerConfig => ({ ...stdio, args: [...stdio.args] })

test("MCP inspection uses generated type names and preserves nullable output", async () => {
  const schema = {
    // oxlint-disable-next-line unicorn/no-null -- JSON Schema explicitly permits and defaults to null.
    properties: { value: { default: null, type: ["string", "null"] } },
    type: "object" as const,
  }
  const types = await inspectTool("fixture.lookup", {
    inputSchema: { ...structuredClone(schema), title: "Server Input" },
    name: "lookup",
    outputSchema: { ...structuredClone(schema), title: "Server Output" },
  })
  expect(types).toMatch(/interface LookupArgs \{\n\s+value\?: string\n/)
  expect(types).toMatch(
    /interface LookupResult \{\n\s+value\?: (?:string \| null|null \| string)\n/
  )
  expect(types).toContain("McpResult<LookupResult>")
})

test("stdio discovery is paginated and calls require approval after activation", async () => {
  let approved = false
  const config = local()
  const mcp = new McpManager({
    cwd: process.cwd(),
    logger: new Logger(),
    servers: { fixture: config },
    toolEnabled: () => false,
  })
  try {
    expect(mcp.clients()).toEqual([])
    await mcp.load()
    expect(mcp.tools()).toEqual([])
    expect(mcp.prompt()).toBe("")
    const [client] = mcp.clients({ id: "fixture" })
    expect(client.status).toBe("connected")
    expect(client.tools().map(({ def, enabled }) => [def.name, enabled])).toEqual([
      ["echo", false],
      ["other", false],
    ])
    expect(client.tools({ enabled: true })).toEqual([])
    await mcp.load({
      servers: {
        fixture: { ...config, description: "Echo fixture" },
      },
      toolEnabled: ({ def }) => def.name === "echo",
    })
    const [tool] = mcp.tools()
    expect(tool.client).toBe(client)
    expect(tool.name).toBe("fixture.echo")
    const prompt = mcp.prompt()
    expect(prompt).toContain('mcp_inspect({ tools: ["namespace.functionName"] })')
    expect(prompt).toContain(
      "### fixture\n\nEcho fixture\n\n- Namespace: fixture\n\n- Functions: echo"
    )
    const call = (args: unknown) => mcp.call(tool, args, { allow: () => approved })
    await expect(call({ value: "hello" })).rejects.toMatchObject({ code: "PERMISSION_DENIED" })
    approved = true
    await expect(call({ value: "hello" })).resolves.toMatchObject({
      images: [{ data: "aGk=", mimeType: "image/png", type: "image" }],
      result: { value: "hello" },
      text: "hello",
    })
    await expect(call({ value: "json" })).resolves.toEqual({
      result: { first: 1, second: 2 },
    })
    await expect(call({})).rejects.toMatchObject({ code: "INVALID_INPUT" })
    await expect(call({ value: "fail" })).rejects.toMatchObject({
      code: "MCP_TOOL_ERROR",
      message: "fixture failure",
    })
    const abort = new AbortController()
    const pending = mcp.call(tool, { value: "hang" }, { signal: abort.signal })
    abort.abort()
    await expect(pending).rejects.toBeDefined()
    await mcp.load({ servers: {} })
    expect(mcp.clients({ id: "fixture" })).toEqual([])
    expect(client.status).toBe("disconnected")
    await expect(call({ value: "hello" })).rejects.toMatchObject({ code: "MCP_UNAVAILABLE" })
  } finally {
    await mcp.close()
  }
})

test.each(["legacy", "modern"])(
  "Streamable HTTP negotiates %s and sends auth headers",
  async (era) => {
    const server = createServer()
    const mcp = new McpManager({ cwd: process.cwd(), logger: new Logger(), servers: {} })
    const auth: (string | undefined)[] = []
    server.on("request", (req, res) => {
      if (req.method !== "POST") return res.writeHead(405).end()
      let body = ""
      req.setEncoding("utf8")
      req.on("data", (chunk: string) => {
        body += chunk
      })
      req.on("end", () => {
        auth.push(req.headers.authorization)
        const { id, method } = JSON.parse(body) as { id?: number; method: string }
        if (id === undefined) return res.writeHead(202).end()
        let result: unknown = { content: [{ text: "ok", type: "text" }] }
        if (method === "initialize") {
          result = {
            capabilities: { tools: {} },
            protocolVersion: "2025-11-25",
            serverInfo: { name: "fixture", version: "1" },
          }
        } else if (method === "tools/list") {
          result = { tools: [{ inputSchema: { type: "object" }, name: "info" }] }
        }
        if (era === "modern") {
          expect(method).not.toBe("initialize")
          result =
            method === "server/discover"
              ? { capabilities: { prompts: {}, tools: {} }, supportedVersions: ["2026-07-28"] }
              : result
          result = {
            ...(result as object),
            cacheScope: "private",
            resultType: "complete",
            ttlMs: 0,
          }
        }
        const payload =
          method === "server/discover" && era === "legacy"
            ? { error: { code: -32_601, message: "Method not found" }, id, jsonrpc: "2.0" }
            : { id, jsonrpc: "2.0", result }
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(payload))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const token = process.env.ZALY_MCP_TEST_TOKEN
    try {
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("Expected listening address")
      process.env.ZALY_MCP_TEST_TOKEN = "fixture-token"
      await mcp.load({
        servers: {
          http: {
            headers: { Authorization: `Bearer \${ZALY_MCP_TEST_TOKEN}` },
            type: "http",
            url: `http://127.0.0.1:${address.port}/mcp`,
          },
        },
      })
      const [tool] = mcp.tools()
      expect(await mcp.call(tool, {}, {})).toMatchObject({
        text: "ok",
      })
      const [connection] = mcp.clients({ id: "http" })
      expect(connection.sdk?.getNegotiatedProtocolVersion()).toBe(
        era === "modern" ? "2026-07-28" : "2025-11-25"
      )
      if (era === "modern") {
        expect(connection.discovery?.capabilities).toEqual({ prompts: {}, tools: {} })
      } else {
        expect(connection.discovery).toBeUndefined()
      }
      expect(auth.length).toBeGreaterThanOrEqual(3)
      expect(new Set(auth)).toEqual(new Set(["Bearer fixture-token"]))
    } finally {
      if (token === undefined) delete process.env.ZALY_MCP_TEST_TOKEN
      else process.env.ZALY_MCP_TEST_TOKEN = token
      await mcp.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
)

test("a failed MCP server doesn't affect other connections and can be retried", async () => {
  const mcp = new McpManager({ cwd: process.cwd(), logger: new Logger(), servers: {} })
  const good = local()
  try {
    await mcp.load({ servers: { a: { type: "http", url: "not a URL" }, b: good } })
    const before = mcp.tools()
    expect(before.map(({ name }) => name)).toEqual(["b.echo", "b.other"])
    const [failed] = mcp.clients({ id: "a" })
    expect(failed.status).toBe("failed")
    await mcp.load()
    expect(mcp.clients({ id: "a" })).toEqual([failed])
    await mcp.load({ servers: { a: local() } })
    expect(mcp.clients({ id: "b" })).toEqual([])
    const after = mcp.tools()
    expect(after.map(({ name }) => name)).toEqual(["a.echo", "a.other"])
    const [connected] = mcp.clients({ id: "a" })
    expect(connected).not.toBe(failed)
    expect(connected.status).toBe("connected")
  } finally {
    await mcp.close()
  }
})

test("a server outside the enabled catalog cannot be opened", async () => {
  const mcp = new McpManager({ cwd: process.cwd(), logger: new Logger(), servers: {} })
  try {
    await expect(mcp.client("fixture")).rejects.toThrow("Unknown MCP server")
    expect(mcp.clients()).toEqual([])
    await mcp.load({ servers: { fixture: local() } })
    const first = await mcp.client("fixture")
    expect(first.serverName).toBe("fixture")
    const next = await mcp.reconnect("fixture")
    expect(first.signal.aborted).toBe(true)
    expect(next).not.toBe(first)
    expect(mcp.clients()).toEqual([next])
  } finally {
    await mcp.close()
  }
})

test.each([
  { expected: ["fixture.other"], keepOther: true },
  { expected: [], keepOther: false },
])(
  "changing the tool filter (keep other: $keepOther) during approval prevents dispatch",
  async ({ expected, keepOther }) => {
    const config = local()
    const mcp = new McpManager({
      cwd: process.cwd(),
      logger: new Logger(),
      servers: { fixture: config },
    })
    try {
      await mcp.load()
      const [tool] = mcp.tools()
      expect(tool.name).toBe("fixture.echo")
      let approvals = 0
      await expect(
        mcp.call(
          tool,
          { value: "hello" },
          {
            allow: async () => {
              approvals++
              await mcp.load({ toolEnabled: ({ def }) => keepOther && def.name === "other" })
              return true
            },
          }
        )
      ).rejects.toMatchObject({ code: "MCP_UNAVAILABLE" })
      expect(approvals).toBe(1)
      const [client] = mcp.clients({ id: "fixture" })
      expect(client).toBe(tool.client)
      expect(client.status).toBe("connected")
      const tools = mcp.tools()
      expect(client.tools()).toContain(tool)
      expect(tool.enabled).toBe(false)
      expect(tools.map(({ name }) => name)).toEqual(expected)
      const prompt = mcp.prompt()
      if (expected.length) {
        expect(prompt).toContain("### fixture\n\n- Namespace: fixture\n\n- Functions: other")
      } else {
        expect(prompt).toBe("")
      }
    } finally {
      await mcp.close()
    }
  }
)

test("changing cwd replaces the stdio connection and makes old tools unavailable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-mcp-cwd-"))
  const mcp = new McpManager({
    cwd: process.cwd(),
    logger: new Logger(),
    servers: { fixture: local() },
    toolEnabled: ({ def }) => def.name === "echo",
  })
  try {
    await mcp.load()
    const [oldTool] = mcp.tools()
    await expect(mcp.call(oldTool, { value: "cwd" }, {})).resolves.toMatchObject({
      result: { cwd: await realpath(process.cwd()) },
    })
    await mcp.load({ cwd: dir })
    const [tool] = mcp.tools()
    expect(tool.client).not.toBe(oldTool.client)
    expect(oldTool.client.signal.aborted).toBe(true)
    await expect(mcp.call(oldTool, { value: "cwd" }, {})).rejects.toMatchObject({
      code: "MCP_UNAVAILABLE",
    })
    await expect(mcp.call(tool, { value: "cwd" }, {})).resolves.toMatchObject({
      result: { cwd: await realpath(dir) },
    })
  } finally {
    await mcp.close()
    await rm(dir, { force: true, recursive: true })
  }
})
