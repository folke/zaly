import type { McpServerConfig } from "@zaly/ai/mcp"
import type { Config } from "@zaly/config"
import type { RenderCtx } from "@zaly/tui"
import type { App } from "../src/app/app.ts"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { expect, test, vi } from "vitest"
import { pickMcp } from "../src/app/mcp.ts"
import { pickResources } from "../src/app/resources.ts"
import { mcpCatalog, mcpResourceKey } from "../src/core/mcp.ts"

type Row = {
  children?: Row[]
  enabled?: boolean
  mixed?: boolean
  text: string
  render: (ctx: RenderCtx) => string
}
type Options = {
  tree: Row
  title: string
  actions: Record<string, { fn: (ctx: { node: { item: Row; invalidate: () => void } }) => unknown }>
}

const server: McpServerConfig = { type: "http", url: "https://example.com/mcp" }

function setup(opts: { trusted?: boolean; user?: Config; project?: Config } = {}) {
  const user = opts.user ?? { mcp: { fixture: server } }
  const project = opts.project ?? {}
  const registrations = [
    {
      config: server,
      id: "local",
      plugin: "/user/plugins/local.ts",
      scope: "user",
      source: "local-plugin",
    },
    {
      config: server,
      id: "project",
      plugin: "/repo/pack/plugins/index.ts",
      scope: "project",
      source: "pack-plugin",
    },
    {
      config: server,
      id: "fixture",
      plugin: "/repo/plugins/shadowed.ts",
      scope: "project",
      source: "shadowed-plugin",
    },
  ]
  const update = vi.fn(async (patch: (raw: Config) => Config) => {
    Object.assign(user, patch(user))
  })
  const connect = vi.fn()
  const reconnect = vi.fn()
  const signIn = vi.fn()
  const clients = vi.fn(() => [
    {
      id: "fixture",
      serverName: "Fixture server",
      status: "connected",
      tools: () => [
        {
          def: { annotations: { readOnlyHint: true }, name: "get_a" },
          enabled: true,
          name: "fixture.get_a",
        },
        {
          def: { annotations: { readOnlyHint: true }, name: "get_b" },
          enabled: false,
          name: "fixture.get_b",
        },
        { def: { name: "write" }, enabled: false, name: "fixture.write" },
      ],
    },
  ])
  const mcp = vi.fn(async () => ({
    client: connect,
    clients,
    reconnect,
    signIn,
    waitReady: async () => {},
  }))
  const pick = vi.fn<(options: Options) => Promise<void>>()
  const app = {
    $: { ui: { treeHeight: 20 } },
    ctx: {
      $agent: {},
      config: {
        project: { $: project, dir: "/repo/.zaly" },
        resources: { list: () => [] },
        trusted: opts.trusted,
        update,
        user: { $: user },
      },
      flags: {},
      mcp,
      plugins: { mcpServers: registrations },
    },
    isExiting: () => false,
    notify: vi.fn(),
    pick,
    withLoading: (fn: () => Promise<unknown>) => fn(),
  } as unknown as App
  return { app, connect, mcp, pick, reconnect, signIn, update, user }
}

const action = (opts: Options, name: string, item: Row) =>
  opts.actions[`resources.${name}`].fn({ node: { invalidate: vi.fn(), item } })

test("shows plugin servers under their source scope and marks overrides read-only", async () => {
  const { app, connect, pick, update } = setup({ trusted: true })
  pick.mockImplementationOnce(async (opts) => {
    const [project, user] = opts.tree.children!
    const [own, shadowed] = project.children!
    expect([own.text, shadowed.text]).toEqual(["project", "fixture"])
    expect(user.children?.map((row) => row.text)).toEqual(["local", "fixture"])
    expect(own.enabled).toBe(false)
    expect(shadowed.enabled).toBeUndefined()
    const ctx = await createCtx({ width: 120 })
    expect(stripAnsi(own.render(ctx))).toContain("via pack-plugin plugin")
    expect(stripAnsi(shadowed.render(ctx))).toContain("Overridden by User config")
    expect(stripAnsi(user.children![1].render(ctx))).toContain("Fixture server")
    await action(opts, "open", shadowed)
  })
  await pickMcp(app)
  expect(pick).toHaveBeenCalledOnce()
  expect(connect).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

test("Tab in /resources selects a server without copying its definition", async () => {
  const { app, pick, user } = setup({ trusted: true })
  pick.mockImplementationOnce(async (opts) => {
    const category = opts.tree.children![0].children![0]
    expect(category.text).toBe("MCP Servers")
    await action(opts, "toggle", category.children![0])
  })
  await pickResources(app)
  expect(user.mcp).toEqual({ fixture: server })
  expect(user.resources?.[mcpResourceKey(app.ctx, "project")]?.mcp?.servers).toContain("project")
})

test("opening a disabled server does not connect, reconnect, or sign in", async () => {
  const { app, connect, pick, reconnect, signIn, update } = setup({ trusted: true })
  pick.mockImplementationOnce(async (opts) => {
    await action(opts, "open", opts.tree.children![0].children![0])
  })
  pick.mockImplementationOnce(async ({ tree, title }) => {
    expect(title).toContain("Disabled")
    expect(tree.enabled).toBeUndefined()
    expect(tree.children?.map(({ text }) => text)).toEqual([
      "Enable this server in the list first.",
    ])
  })
  await pickMcp(app)
  expect(pick).toHaveBeenCalledTimes(2)
  expect(connect).not.toHaveBeenCalled()
  expect(reconnect).not.toHaveBeenCalled()
  expect(signIn).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

test("tool hint selection uses callable names and preserves other categories", async () => {
  const { app, connect, pick, user } = setup({
    user: {
      mcp: { fixture: server },
      resources: {
        ".": {
          commands: ["**", "!private.md"],
          mcp: { servers: ["*"], tools: ["fixture.get_*", "!fixture.get_b"] },
        },
      },
    },
  })
  pick.mockImplementationOnce(async (opts) => {
    await action(opts, "open", opts.tree.children![1].children![1])
  })
  pick.mockImplementationOnce(async ({ tree }) => {
    const [reconnect, tools] = tree.children!
    expect(reconnect.text).toBe("Reconnect")
    expect(tree.enabled).toBeUndefined()
    const [readOnly] = tools.children!
    expect(readOnly.mixed).toBe(true)
    readOnly.enabled = true
  })
  await pickMcp(app)
  expect(connect).not.toHaveBeenCalled()
  expect(user.resources?.["."]).toEqual({
    commands: ["**", "!private.md"],
    mcp: {
      servers: ["*"],
      tools: ["fixture.*", "!fixture.write"],
    },
  })
})

test("project trust and server activation are checked separately from tool globs", () => {
  const resources = {
    "/repo/.zaly": { mcp: { servers: ["project"], tools: ["project.*"] } },
    ".": { mcp: { servers: ["*"], tools: [] } },
  }
  const { app } = setup({ trusted: true, user: { mcp: { fixture: server }, resources } })
  const enabled = mcpCatalog(app.ctx)
  expect(Object.keys(enabled.servers).toSorted()).toEqual(["fixture", "local", "project"])
  const tool = (id: string) =>
    ({ client: { id }, def: { name: "get" }, name: `${id}.get` }) as Parameters<
      typeof enabled.toolEnabled
    >[0]
  expect(enabled.toolEnabled(tool("fixture"))).toBe(false)
  expect(enabled.toolEnabled(tool("project"))).toBe(true)
  resources["/repo/.zaly"].mcp.servers = []
  expect(Object.keys(mcpCatalog(app.ctx).servers)).not.toContain("project")
  const untrusted = setup({ user: { resources } })
  expect(mcpCatalog(untrusted.app.ctx).definitions.map(({ scope }) => scope)).toEqual(["user"])
})

test("disabling a server preserves tool selections and other resources", async () => {
  const { app, user } = setup({
    user: {
      mcp: { fixture: server },
      resources: {
        ".": {
          commands: ["**", "!private.md"],
          mcp: {
            servers: ["*"],
            tools: ["fixture.get_a", "local.*", "!local.secret"],
          },
        },
      },
    },
  })
  const { saveMcpSelection } = await import("../src/app/mcp.ts")
  await saveMcpSelection(app, new Map([["user", new Map([["fixture", false]])]]))
  expect(user.resources?.["."]?.commands).toEqual(["**", "!private.md"])
  expect(user.resources?.["."]?.mcp?.tools).toEqual(["fixture.get_a", "local.*", "!local.secret"])
  expect(mcpCatalog(app.ctx).effective.get("fixture")?.enabled).toBe(false)
  await saveMcpSelection(app, new Map([["user", new Map([["fixture", true]])]]))
  expect(user.resources?.["."]?.mcp?.tools).toEqual(["fixture.get_a", "local.*", "!local.secret"])
  expect(mcpCatalog(app.ctx).effective.get("fixture")?.enabled).toBe(true)
})

test("filtered MCP scope rows toggle servers rather than project trust", async () => {
  const { app, pick, user } = setup({ trusted: true })
  const ctx = await createCtx({ width: 120 })
  pick.mockImplementationOnce(async (opts) => {
    const [project, userGroup] = opts.tree.children!
    expect(project.enabled).toBe(false)
    expect(stripAnsi(project.render(ctx))).toMatch(/^○ Project/)
    await action(opts, "open", project)
    expect(stripAnsi(project.render(ctx))).toMatch(/^● Project/)
    expect(project.children![1].enabled).toBeUndefined()
    expect(stripAnsi(userGroup.render(ctx))).toMatch(/^● User/)
    await action(opts, "toggle", userGroup)
    expect(stripAnsi(userGroup.render(ctx))).toMatch(/^○ User/)
  })
  await pickMcp(app)
  const catalog = mcpCatalog(app.ctx)
  expect(catalog.effective.get("project")?.enabled).toBe(true)
  expect(catalog.effective.get("fixture")?.enabled).toBe(false)
  expect(catalog.effective.get("local")?.enabled).toBe(false)
  expect(user.resources?.[mcpResourceKey(app.ctx, "project")]?.enabled).toBeUndefined()
  expect(app.ctx.config.trusted).toBe(true)
})

test("an untrusted project cannot change trust from the filtered MCP view", async () => {
  const { app, pick, update } = setup()
  const ctx = await createCtx({ width: 120 })
  pick.mockImplementationOnce(async (opts) => {
    const project = opts.tree.children![0]
    expect(project.enabled).toBeUndefined()
    expect(stripAnsi(project.render(ctx))).toBe("○ Project · Not trusted")
    await action(opts, "toggle", project)
    await action(opts, "open", project)
  })
  await pickMcp(app)
  expect(update).not.toHaveBeenCalled()
  expect(app.ctx.config.trusted).toBeUndefined()
})

test("empty MCP scopes remain visible but cannot be toggled", async () => {
  const { app, pick, update } = setup({ trusted: true, user: {} })
  Object.defineProperty(app.ctx.plugins, "mcpServers", { value: [] })
  const ctx = await createCtx({ width: 120 })
  pick.mockImplementationOnce(async (opts) => {
    expect(opts.tree.children).toHaveLength(2)
    for (const row of opts.tree.children!) {
      expect(row.enabled).toBeUndefined()
      expect(stripAnsi(row.render(ctx))).toBe(`○ ${row.text} · No MCP servers`)
      await action(opts, "toggle", row)
      await action(opts, "open", row)
    }
  })
  await pickMcp(app)
  expect(update).not.toHaveBeenCalled()
})

test("tool selection matches the same normalized callable name as permissions", () => {
  const { app } = setup({
    user: {
      mcp: { "home-assistant": server },
      resources: {
        ".": {
          mcp: { tools: ["home_assistant.get_*", "!home_assistant.get_private"] },
        },
      },
    },
  })
  const catalog = mcpCatalog(app.ctx)
  const tool = (name: string) =>
    ({
      client: { id: "home-assistant" },
      def: { name: "original-name-is-not-used" },
      name,
    }) as Parameters<typeof catalog.toolEnabled>[0]
  expect(catalog.toolEnabled(tool("home_assistant.get_state"))).toBe(true)
  expect(catalog.toolEnabled(tool("home_assistant.get_private"))).toBe(false)
})
