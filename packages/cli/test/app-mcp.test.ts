import type { McpServerConfig } from "@zaly/ai/mcp"
import type { Config } from "@zaly/config"
import type { App } from "../src/app/app.ts"

import { expect, test, vi } from "vitest"
import { pickMcp } from "../src/app/mcp.ts"

type Row = { children?: Row[]; enabled?: boolean; text: string }

function setup(edit?: (server: Row, tools: Row) => void) {
  const server: McpServerConfig = {
    enabled: true,
    tools: { exclude: ["get_hidden"], include: ["get_*"] },
    type: "http",
    url: "https://example.com/mcp",
  }
  const config: Config = { mcp: { fixture: server } }
  const update = vi.fn((patch: (raw: Config) => Config) => Object.assign(config, patch(config)))
  const clients = vi.fn(async () => [{ id: "fixture", status: "connected" }])
  const client = vi.fn(async () => ({
    tools: () =>
      ["get_a", "get_b", "get_hidden", "write_a"].map((name, i) => ({
        def: { name },
        enabled: i < 2,
      })),
  }))
  const load = vi.fn(async () => {})
  const pick = vi.fn((opts: { items?: { id: string }[]; tree?: Row }) => {
    if (opts.items) {
      expect(clients).toHaveBeenCalledOnce()
      expect(client).not.toHaveBeenCalled()
      return edit && opts.items.find(({ id }) => id === "fixture")
    }
    expect(client).toHaveBeenCalledOnce()
    expect(client).toHaveBeenCalledWith("fixture")
    const row = opts.tree!
    edit?.(row, row.children![0])
  })
  const app = {
    $: { ui: { treeHeight: 20 } },
    config: { $: config, project: { $: {} }, update },
    ctx: {
      $agent: { ctx: { cwd: "/repo" } },
      mcp: async () => ({ client, clients, load }),
    },
    isExiting: () => false,
    notify: vi.fn(),
    pick,
    withLoading: (fn: () => Promise<unknown>) => fn(),
  } as unknown as App
  return { app, client, config, load, pick, update }
}

test("closing the server list does not load a catalog", async () => {
  const { app, client, load, pick, update } = setup()
  await pickMcp(app)
  expect(pick).toHaveBeenCalledOnce()
  expect(client).not.toHaveBeenCalled()
  expect(load).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

test("selecting a server opens its resource picker and preserves untouched filters", async () => {
  const { app, load, pick, update } = setup((_, tools) => {
    expect(tools.children?.map(({ enabled }) => enabled)).toEqual([true, true, false, false])
  })
  await pickMcp(app)
  expect(pick).toHaveBeenCalledTimes(2)
  expect(update).not.toHaveBeenCalled()
  expect(load).toHaveBeenCalledOnce()
})

test("server and category switches preserve the tool filter", async () => {
  const { app, config, load, update } = setup((server, tools) => {
    server.enabled = false
    tools.enabled = false
  })
  await pickMcp(app)
  expect(config.mcp?.fixture).toMatchObject({
    enabled: false,
    tools: { enabled: false, exclude: ["get_hidden"], include: ["get_*"] },
  })
  expect(update).toHaveBeenCalledOnce()
  expect(load).toHaveBeenCalledOnce()
  expect(update.mock.invocationCallOrder[0]).toBeLessThan(load.mock.invocationCallOrder[0])
})

test("changing a leaf saves an explicit list of checked tool names", async () => {
  const { app, config } = setup((_, tools) => {
    tools.children![0].enabled = false
  })
  await pickMcp(app)
  expect(config.mcp?.fixture.tools).toEqual({ include: ["get_b"] })
})
