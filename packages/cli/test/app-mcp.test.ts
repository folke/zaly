import type { McpServerConfig } from "@zaly/ai/mcp"
import type { Config } from "@zaly/config"
import type { App } from "../src/app/app.ts"

import { expect, test, vi } from "vitest"
import { pickMcp } from "../src/app/mcp.ts"

type Row = { children?: Row[]; enabled?: boolean; mixed?: boolean; text: string }

function setup(
  edit?: (server: Row, tools: Row) => void,
  mode?: "plugin" | "project" | "shadowed" | "hints"
) {
  const server: McpServerConfig = {
    tools: { exclude: ["get_hidden"], include: ["get_*"] },
    type: "http",
    url: "https://example.com/mcp",
  }
  const config: Config = mode === "plugin" ? {} : { mcp: { fixture: server } }
  const configFiles = {
    project: { $: mode === "project" ? config : {} },
    user: { $: mode === "project" ? {} : config },
  }
  const registrations =
    mode === "plugin" || mode === "shadowed"
      ? [{ config: server, id: "fixture", scope: "plugin", source: "plugin:test" }]
      : []
  const update = vi.fn((patch: (raw: Config) => Config) => Object.assign(config, patch(config)))
  const clients = vi.fn(() => [{ id: "fixture", status: "connected" }])
  const waitReady = vi.fn(async () => {})
  const annotations = new Map([
    ["get_a", { openWorldHint: true, readOnlyHint: true }],
    ["get_hidden", { openWorldHint: true, readOnlyHint: true }],
    ["write_a", { destructiveHint: false }],
  ])
  const client = vi.fn(async () => ({
    tools: () =>
      ["get_a", "get_b", "get_hidden", "write_a"].map((name, i) => ({
        def: { annotations: mode === "hints" ? annotations.get(name) : undefined, name },
        enabled: i < 2,
      })),
  }))
  const load = vi.fn(async () => {})
  const pick = vi.fn(
    (opts: { items?: { definition: { id: string }; enabled?: boolean }[]; tree?: Row }) => {
      if (opts.items) {
        expect(clients).toHaveBeenCalledOnce()
        expect(client).not.toHaveBeenCalled()
        if (mode === "shadowed") {
          expect(opts.items).toHaveLength(2)
          expect(opts.items.map((item) => item.enabled)).toEqual([undefined, true])
          return opts.items[0]
        }
        return edit && opts.items.find(({ definition }) => definition.id === "fixture")
      }
      expect(client).toHaveBeenCalledOnce()
      expect(client).toHaveBeenCalledWith("fixture")
      const row = opts.tree!
      edit?.(row, row.children![0])
    }
  )
  const app = {
    $: { ui: { treeHeight: 20 } },
    config: { ...configFiles, update },
    ctx: {
      $agent: { ctx: { cwd: "/repo" } },
      mcp: async () => ({ client, clients, load, waitReady }),
      config: configFiles,
      plugins: { mcpServers: registrations },
    },
    isExiting: () => false,
    notify: vi.fn(),
    pick,
    withLoading: (fn: () => Promise<unknown>) => fn(),
  } as unknown as App
  return { app, client, config, load, pick, server, update }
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

test("hint rows toggle overlapping tool selections without saving hint rules", async () => {
  const { app, config } = setup((_, tools) => {
    const [readOnly, openWorld, getA, getB, getHidden, writeA] = tools.children!
    expect(tools.children?.map(({ text }) => text)).toEqual([
      "Read-only",
      "Open world",
      "get_a",
      "get_b",
      "get_hidden",
      "write_a",
    ])
    expect(readOnly.mixed).toBe(true)
    expect(openWorld.mixed).toBe(true)
    readOnly.enabled = !readOnly.enabled
    expect(getHidden.enabled).toBe(true)
    expect(openWorld.enabled).toBe(true)
    openWorld.enabled = !openWorld.enabled
    expect(readOnly.enabled).toBe(false)
    expect(readOnly.mixed).toBe(false)
    expect(getB.enabled).toBe(true)
    expect(writeA.enabled).toBe(false)
    getA.enabled = true
    expect(openWorld.mixed).toBe(true)
    openWorld.enabled = !openWorld.enabled
  }, "hints")
  await pickMcp(app)
  expect(config.mcp?.fixture.tools).toEqual({ include: ["get_a", "get_b", "get_hidden"] })
})

test("editing a plugin server saves a user override", async () => {
  const { app, config, server, update } = setup((row) => {
    row.enabled = false
  }, "plugin")
  await pickMcp(app)
  expect(update).toHaveBeenCalledWith(expect.any(Function), "user")
  expect(config.mcp?.fixture).toEqual({ ...server, enabled: false })
})

test("editing a project server saves to the project config", async () => {
  const { app, config, update } = setup((row) => {
    row.enabled = false
  }, "project")
  await pickMcp(app)
  expect(update).toHaveBeenCalledWith(expect.any(Function), "project")
  expect(config.mcp?.fixture.enabled).toBe(false)
})

test("shadowed definitions cannot open a resource picker", async () => {
  const { app, client, pick, update } = setup(undefined, "shadowed")
  await pickMcp(app)
  expect(pick).toHaveBeenCalledOnce()
  expect(client).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
  expect(app.notify).toHaveBeenCalledWith(expect.stringContaining("overridden by User config"), {
    level: "warn",
  })
})
