import type { McpServerConfig } from "@zaly/ai/mcp"

import { createMcpTools } from "@zaly/agent/mcp"
import { runTool } from "@zaly/ai"
import { McpManager } from "@zaly/ai/mcp"
import { Logger } from "@zaly/shared/logger"
import { expect, test } from "vitest"
import { PermissionManager } from "../../agent/src/permissions/manager.ts"

const fixture = `
const readline = require('node:readline');
let calls = 0;
readline.createInterface({input: process.stdin}).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'server/discover') return console.log(JSON.stringify({ jsonrpc: '2.0', id, error: {code: -32601, message: 'Method not found'} }));
  const inputSchema = { type: 'object', required: ['key'], properties: { key: { type: 'string' } } };
  const result = method === 'initialize' ? {
    protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' }
  } : method === 'tools/list' ? {
    tools: [
      { name: 'lookup', inputSchema },
      { name: 'disabled', inputSchema },
      { name: 'ha_get_calendar', description: 'Get calendar events. See ha_search for entities.', inputSchema },
      { name: 'ha_search', title: 'Search entities', description: 'Search Home Assistant entities by area and domain.\\n\\n' + 'Extra details. '.repeat(100), inputSchema },
      { name: 'ha_get_state', title: 'Current values', inputSchema },
      { name: 'ha_get_device', inputSchema },
    ]
  } : params.arguments.key === 'media' ? {
    content: [
      { type: 'text', text: '{"ok":false}' },
      { type: 'text', text: 'caption' },
      { type: 'image', data: 'aGk=', mimeType: 'image/png' },
      { type: 'resource_link', name: 'notes', uri: 'fixture://notes' },
      { type: 'text', text: 'more details' }
    ],
    structuredContent: { ok: false }
  } : {
    content: [], structuredContent: { count: ++calls, payload: 'x'.repeat(256 * 1024) }
  };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});`

const server: McpServerConfig = {
  args: ["-e", fixture],
  command: process.execPath,
  enabled: true,
  tools: { include: ["look*"] },
  type: "stdio",
}

test("mcp_search ranks tool names and accepts partial keyword matches", async () => {
  const mcp = new McpManager({
    cwd: process.cwd(),
    logger: new Logger(),
    servers: { "home-assistant": { ...server, tools: { include: ["ha_*"] } } },
  })
  try {
    const loading = mcp.load()
    const [search] = createMcpTools(mcp)
    for (const query of [
      "ha_search",
      "HOME_ASSISTANT.HA_SEARCH",
      "Home Assistant list entities area kitchen lights search get registry",
    ]) {
      const { result } = await runTool(search, { query }, {})
      expect(Object.entries((result as { tools: Record<string, string> }).tools)[0]).toEqual([
        "home_assistant.ha_search",
        "Search Home Assistant entities by area and domain.\n [ … truncated 2 lines]",
      ])
    }
    await loading
    const unmatched = await runTool(search, { query: "unmatched" }, {})
    expect(unmatched.result).toEqual({
      tools: {},
      total: 0,
    })
    const byTitle = await runTool(search, { query: "current values", limit: 1 }, {})
    expect(byTitle.result).toEqual({
      tools: { "home_assistant.ha_get_state": "Current values" },
      total: 1,
    })
    const ranked = await runTool(search, { query: "ha" }, {})
    expect(ranked.result).toHaveProperty("total", 4)
    expect(Object.keys((ranked.result as { tools: Record<string, string> }).tools)).toHaveLength(3)
    for (const params of [{}, { query: "" }, { query: "  " }]) {
      const all = await runTool(search, params, {})
      expect(all.result).toEqual({
        tools: {
          "home_assistant.ha_get_calendar": "Get calendar events. See ha_search for entities.",
          "home_assistant.ha_get_device": "",
          "home_assistant.ha_get_state": "Current values",
          "home_assistant.ha_search": "Search entities",
        },
        total: 4,
      })
    }
    const page = await runTool(search, { limit: 1, offset: 1 }, {})
    expect(page.result).toEqual({
      tools: { "home_assistant.ha_search": "Search entities" },
      total: 4,
    })
    const pastEnd = await runTool(search, { offset: 4 }, {})
    expect(pastEnd.result).toEqual({ tools: {}, total: 4 })
  } finally {
    await mcp.close()
  }
})

test("mcp_run limits the guest to enabled tools, validates and approves each call, and returns only logs", async () => {
  let approvals = 0
  let approved = false
  let cancel: AbortController | undefined
  const mcp = new McpManager({
    cwd: process.cwd(),
    logger: new Logger(),
    servers: { fixture: server },
  })
  try {
    await mcp.load()
    const permissions = new PermissionManager({
      allow: async ({ signal }) => {
        approvals++
        if (cancel) {
          cancel.abort(new Error("cancelled during approval"))
          expect(signal?.aborted).toBe(true)
        }
        return approved
      },
    }).toolPermissions()
    const tool = createMcpTools(mcp).find(({ name }) => name === "mcp_run")!
    const run = (code: string) => runTool(tool, { code }, { permissions })
    expect(await run("console.log(typeof fixture.disabled);")).toMatchObject({
      content: [{ text: "undefined", type: "text" }],
    })
    expect(await run("await fixture.lookup({});")).toMatchObject({
      error: { message: expect.stringContaining("key") },
    })
    expect(approvals).toBe(0)
    const script = `const value = await fixture.lookup({key: 'test'}); console.log(value.result.count);`
    expect(await run(script)).toMatchObject({
      error: { message: expect.stringContaining("no MCP tool grant") },
    })
    approved = true
    expect(await run(script)).toMatchObject({
      content: [{ text: "1", type: "text" }],
      isError: false,
    })
    cancel = new AbortController()
    expect(
      await runTool(tool, { code: script }, { permissions, signal: cancel.signal })
    ).toMatchObject({
      error: { message: "cancelled during approval" },
      isError: true,
    })
    cancel = undefined
    expect(await run(script)).toMatchObject({
      content: [{ text: "2", type: "text" }],
      isError: false,
    })
    expect(approvals).toBe(4)
    expect(
      await run(`
      const ret = await fixture.lookup({key: 'media'});
      console.log(typeof ret.text, typeof ret.content);
      console.log([ret.images], ret, ret.images[0], ret.links[0]);
      console.log(ret.text);
    `)
    ).toMatchObject({
      content: [
        { text: "string undefined", type: "text" },
        { mime: "image/png", source: { data: "aGk=", type: "base64" }, type: "image" },
        { format: "json", text: '{"ok":false}', type: "text" },
        { text: "caption\n\nmore details", type: "text" },
        { text: "notes: fixture://notes", type: "text" },
        { text: "caption\n\nmore details", type: "text" },
      ],
      isError: false,
    })
  } finally {
    await mcp.close()
  }
})

test("mcp_run combines enabled servers without collisions or implicit access", async () => {
  const approvals: string[] = []
  const mcp = new McpManager({
    cwd: process.cwd(),
    logger: new Logger(),
    servers: { first: server, second: server, unselected: { ...server, enabled: false } },
  })
  try {
    await mcp.load()
    const [search, inspect, tool] = createMcpTools(mcp)
    const scope = new PermissionManager({
      allow: async ({ access }) => {
        if (access.kind === "mcp") approvals.push(access.action)
        return true
      },
    }).scope()
    const { permissions } = scope
    const code = `
      const a = await first.lookup({key: 'start'});
      const b = await second.lookup({key: String(a.result.count)});
      const c = await first.lookup({key: String(b.result.count)});
      console.log(a.result.count, b.result.count, c.result.count);
      console.log(typeof unselected, typeof first.disabled);
    `
    expect(await runTool(search, { query: "lookup" }, {})).toMatchObject({
      result: {
        tools: { "first.lookup": "", "second.lookup": "" },
      },
    })
    const details = await runTool(inspect, { tools: ["second.lookup"] }, {})
    expect(details).toMatchObject({
      content: expect.stringMatching(
        /interface LookupArgs[\s\S]*key: string[\s\S]*const r = await second\.lookup\(/
      ),
      isError: false,
    })
    expect(approvals).toEqual([])
    expect(await runTool(tool, { code }, { permissions })).toMatchObject({
      content: [
        { text: "1 1 2", type: "text" },
        { text: "undefined undefined", type: "text" },
      ],
      isError: false,
    })
    expect(approvals).toEqual(["first.lookup", "second.lookup"])
    scope.close()
  } finally {
    await mcp.close()
  }
})

test("MCP denies hide actions and still win after an approval is pending", async () => {
  const denied = new PermissionManager({
    mcp: { tools: { allow: ["*"], deny: ["second.look*"] } },
    preset: "yolo",
  })
  const mcp = new McpManager({
    cwd: process.cwd(),
    logger: new Logger(),
    servers: { first: server, second: server },
  })
  try {
    await mcp.load()
    const [search, inspect, run] = createMcpTools(mcp)
    const permissions = denied.toolPermissions()
    expect(await mcp.prompt(await permissions.mcpVisible())).not.toContain("### second")
    expect(await runTool(search, {}, { permissions })).toMatchObject({
      result: { tools: { "first.lookup": "" }, total: 1 },
    })
    expect(await runTool(inspect, { tools: ["second.lookup"] }, { permissions })).toMatchObject({
      content: "/** Error:** second.lookup is not an enabled MCP tool. */",
    })
    expect(
      await runTool(run, { code: "console.log(typeof second)" }, { permissions })
    ).toMatchObject({
      content: [{ text: "undefined", type: "text" }],
    })
    const code = "console.log((await second.lookup({key: 'test'})).result.count)"
    let current = new PermissionManager({
      allow: async () => {
        current = denied
        return true
      },
    })
    const scope = current.scope(async () => current)
    expect(await runTool(run, { code }, { permissions: scope.permissions })).toMatchObject({
      isError: true,
    })
    scope.close()
    const unrestricted = new PermissionManager({ preset: "yolo" }).toolPermissions()
    expect(await runTool(run, { code }, { permissions: unrestricted })).toMatchObject({
      content: [{ text: "1", type: "text" }],
    })
  } finally {
    await mcp.close()
  }
})
