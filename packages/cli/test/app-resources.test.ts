import type { ResourceFilter } from "@zaly/config"
import type { RenderCtx } from "@zaly/tui"
import type { App } from "../src/app/app.ts"

import { PluginManager } from "@zaly/config/plugin"
import { homePath, normPath } from "@zaly/shared"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test, vi } from "vitest"
import { installMissingPacks } from "../src/app/packs.ts"
import { confirmProjectTrust, notifyProjectResources, pickResources } from "../src/app/resources.ts"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true })
  vi.restoreAllMocks()
})

function setup(
  opts: {
    agents?: boolean
    config?: boolean
    command?: boolean
    plugin?: boolean
    trust?: boolean
    saved?: ResourceFilter
    userPack?: boolean
  } = {}
) {
  const dir = mkdtempSync(join(tmpdir(), "zaly-app-resources-"))
  dirs.push(dir)
  const path = join(dir, "config.json")
  if (opts.config) writeFileSync(path, "{}")
  const updateFilter = vi.fn()
  const notify = vi.fn()
  const confirm = vi.fn<() => Promise<boolean | undefined>>()
  const update = vi.fn()
  const id = homePath(dir)
  type Item = {
    kind: string
    enabled?: boolean
    children?: Item[]
    render: (ctx: RenderCtx) => string
  }
  const pick = vi.fn<
    (opts: {
      tree: Item
      actions: Record<
        "resources.open" | "resources.toggle",
        {
          fn: (ctx: { node: { item: Item; invalidate: () => void } }) => Promise<void>
        }
      >
    }) => void | Promise<void>
  >()
  const reload = vi.fn()
  const pack = {
    all: async (type: string) =>
      new Map(
        opts.command && type === "commands"
          ? [
              [
                `${dir}/commands/review.md`,
                opts.saved?.commands?.includes("review.md") ?? !!opts.plugin,
              ],
            ]
          : []
      ),
    dir,
    enabled: opts.saved?.enabled ?? false,
    id,
    filter: opts.saved ?? {},
    isPlugin: () => !!opts.plugin,
    plugin: opts.plugin
      ? { dir, name: "example", scope: "project", store: dir, type: "npm", uri: "npm:example" }
      : undefined,
    refresh: vi.fn(),
    scope: "project",
    updateFilter,
  }
  const agents = {
    ...pack,
    all: async (type: string) =>
      new Map(type === "skills" ? [[normPath("~/.agents/skills/example/SKILL.md"), true]] : []),
    dir: normPath("~/.agents"),
    enabled: true,
    scope: "user",
  }
  const loadPlugins = vi.fn()
  const trusted = opts.trust ?? opts.saved?.enabled
  const app = {
    $: { trust: "ask", ui: { treeHeight: 20 } },
    isExiting: () => false,
    ctx: {
      confirm,
      flags: { trust: opts.trust },
      logger: { try: async (fn: () => Promise<boolean>) => fn().catch(() => undefined) },
      plugins: { load: loadPlugins },
      config: {
        state: { update: vi.fn(async () => {}) },
        project: { dir, path },
        trusted,
        resources: {
          list: ({ scope }: { scope?: string } = {}) => [
            ...(trusted && scope !== "user" ? [pack] : []),
            ...(opts.userPack && scope !== "project" ? [{ ...pack, scope: "user" }] : []),
            ...(opts.agents && scope !== "project" ? [agents] : []),
          ],
        },
        user: {
          $: { resources: opts.saved ? { [id]: opts.saved } : undefined },
          dir,
          update,
        },
      },
    },
    notify,
    pick,
    reload,
  } as unknown as App
  return { app, confirm, id, loadPlugins, notify, pick, reload, update, updateFilter }
}

test("shows an empty project checkbox and saves trust without selecting children", async () => {
  const { app, id, pick, update, reload } = setup()
  pick.mockImplementation(({ tree }) => {
    const project = tree.children![0]!
    expect(project.enabled).toBe(false)
    expect(project.children ?? []).toEqual([])
    project.enabled = true
  })
  await pickResources(app, { scope: "project" })
  expect(update.mock.calls[0]?.[0]({})).toEqual({ resources: { [id]: { enabled: true } } })
  expect(reload).toHaveBeenCalledTimes(1)
})

test("untrusting the project hides its children and preserves selections", async () => {
  const saved = { enabled: true, commands: ["review.md"] }
  const { app, id, pick, update, updateFilter } = setup({ command: true, saved })
  pick.mockImplementation(({ tree }) => {
    const project = tree.children![0]!
    expect(project.children).toHaveLength(1)
    project.enabled = false
    expect(project.children).toEqual([])
    project.enabled = true
    expect(project.children![0]!.kind).toBe("type")
    expect(project.children![0]!.children![0]!.enabled).toBe(true)
    project.enabled = false
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).not.toHaveBeenCalled()
  expect(update.mock.calls[0]?.[0]({ resources: { [id]: saved } })).toEqual({
    resources: { [id]: { ...saved, enabled: false } },
  })
})

test.each([true, false])(
  "locks the project checkbox for a CLI trust override (%s)",
  async (trust) => {
    const { app, pick, notify, update, updateFilter, reload } = setup({
      trust,
      saved: { enabled: !trust },
    })
    pick.mockImplementation(({ tree }) => {
      const project = tree.children![0]!
      expect(project.enabled).toBe(trust)
      project.enabled = !trust
      expect(project.enabled).toBe(trust)
    })
    await pickResources(app, { scope: "project" })
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining(trust ? "`--trust`" : "`--no-trust`"),
      { level: "warn" }
    )
    expect(update).not.toHaveBeenCalled()
    expect(updateFilter).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  }
)

test("editing children under --trust does not persist the override", async () => {
  const { app, pick, updateFilter } = setup({
    trust: true,
    command: true,
    saved: { enabled: false },
  })
  pick.mockImplementation(({ tree }) => {
    tree.children![0]!.children![0]!.enabled = true
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).toHaveBeenCalledWith({ enabled: false, commands: ["review.md"] })
})

test("the empty project row does not cause a resource reminder or a save", async () => {
  const { app, notify, pick, update, reload } = setup()
  await pickResources(app, { scope: "project" })
  await notifyProjectResources(app)
  expect(pick).toHaveBeenCalledTimes(1)
  expect(notify).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})

test.each([true, false])(
  "previews an enabled pack without activating it (installed: %s)",
  async (installed) => {
    const { app, loadPlugins, pick, reload, updateFilter } = setup({
      plugin: true,
      trust: true,
      command: true,
    })
    const install = vi.spyOn(PluginManager.prototype, "install").mockResolvedValue(undefined)
    if (installed) vi.spyOn(PluginManager.prototype, "missing").mockResolvedValue([])
    pick
      .mockImplementationOnce(async ({ actions, tree }) => {
        const packs = tree.children![0]!.children![0]!
        const pack = packs.children![0]!
        const toggle = () =>
          actions["resources.toggle"].fn({ node: { item: packs, invalidate: vi.fn() } })
        await toggle()
        expect(pack.enabled).toBe(true)
        expect(pack.children).toEqual([])
        expect(install).toHaveBeenCalledTimes(installed ? 0 : 1)
        expect(loadPlugins).not.toHaveBeenCalled()
        expect(updateFilter).not.toHaveBeenCalled()
        await actions["resources.open"].fn({ node: { item: pack, invalidate: vi.fn() } })
        await toggle()
        await toggle()
        expect(reload).not.toHaveBeenCalled()
      })
      .mockImplementationOnce(({ tree }) => {
        const command = tree.children![0]!.children![0]!
        expect(command.enabled).toBe(true)
        command.enabled = false
      })
    await pickResources(app, { scope: "project" })
    expect(updateFilter).toHaveBeenCalledWith({ enabled: true, commands: [] })
    expect(reload).toHaveBeenCalledTimes(1)
  }
)

test("waits for a pending install on close without saving a failed activation", async () => {
  const { app, notify, pick, reload, updateFilter } = setup({ plugin: true, trust: true })
  const install = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  vi.spyOn(PluginManager.prototype, "install").mockImplementation(() => {
    started.resolve()
    return install.promise
  })
  pick.mockImplementation(({ actions, tree }) => {
    void actions["resources.toggle"].fn({
      node: { item: tree.children![0]!.children![0]!, invalidate: vi.fn() },
    })
  })
  const done = pickResources(app, { scope: "project" })
  await started.promise
  expect(updateFilter).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
  install.reject(new Error("installation failed"))
  await done
  expect(notify).toHaveBeenCalledWith("Failed to prepare pack resources.", { level: "warn" })
  expect(updateFilter).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})

test("untrusting Project hides only project resources", async () => {
  const { app, pick } = setup({ command: true, saved: { enabled: true }, userPack: true })
  pick.mockImplementation(({ tree }) => {
    expect(tree.children?.map((item) => item.kind)).toEqual(["project", "user"])
    const [projectGroup, userGroup] = tree.children!
    expect(projectGroup.children?.map((item) => item.kind)).toEqual(["type"])
    expect(userGroup.children?.map((item) => item.kind)).toEqual(["type"])
    projectGroup.enabled = false
    expect(projectGroup.children).toEqual([])
    expect(userGroup.children).toHaveLength(1)
    expect(userGroup.enabled).toBeUndefined()
  })
  await pickResources(app)
})

test("renders User checked and directs users to toggle resources individually", async () => {
  const { app, notify, pick, reload, update, updateFilter } = setup({ agents: true })
  const ctx = await createCtx()
  pick.mockImplementation(async ({ actions, tree }) => {
    const user = tree.children![0]!
    const children = user.children
    expect(stripAnsi(user.render(ctx))).toBe("[x] User")
    await actions["resources.toggle"].fn({ node: { item: user, invalidate: vi.fn() } })
    expect(user.children).toBe(children)
    expect(stripAnsi(user.render(ctx))).toBe("[x] User")
  })
  await pickResources(app, { scope: "user" })
  expect(notify).toHaveBeenCalledWith("Toggle user resources individually.", { level: "info" })
  expect(update).not.toHaveBeenCalled()
  expect(updateFilter).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})

test("labels skills from ~/.agents without labeling the main user config", async () => {
  const { app, pick } = setup({
    agents: true,
    command: true,
    saved: { enabled: true },
    userPack: true,
  })
  const ctx = await createCtx()
  pick.mockImplementation(({ tree }) => {
    const [skills, commands] = tree.children![0]!.children!
    expect(stripAnsi(skills.children![0]!.render(ctx))).toBe("[x] example (~/.agents)")
    expect(stripAnsi(commands.children![0]!.render(ctx))).toBe("[ ] review")
  })
  await pickResources(app, { scope: "user" })
})

test("only active packs reach the automatic installer", async () => {
  const source = {
    dir: "/fixture/pack",
    name: "example",
    scope: "project" as const,
    store: "/fixture/store",
    type: "npm" as const,
    uri: "npm:example",
  }
  const pack = { enabled: false, plugin: source }
  const install = vi.spyOn(PluginManager.prototype, "install").mockResolvedValue(undefined)
  const resources = { list: () => [pack], refresh: vi.fn() }
  const loadPlugins = vi.fn().mockResolvedValue(0)
  const config = { resources, state: { update: vi.fn(async () => {}) }, user: { $: {} } }
  const app = {
    config,
    ctx: {
      config,
      logger: { try: (fn: () => Promise<boolean>) => fn() },
      plugins: { load: vi.fn() },
    },
    loadPlugins,
    notify: vi.fn(),
  } as unknown as App

  await expect(installMissingPacks(app)).resolves.toBe(false)
  expect(install).not.toHaveBeenCalled()
  expect(loadPlugins).not.toHaveBeenCalled()
  pack.enabled = true
  await expect(installMissingPacks(app)).resolves.toBe(true)
  expect(install).toHaveBeenCalledWith([expect.objectContaining({ source })])
  expect(resources.refresh).toHaveBeenCalledOnce()
  expect(loadPlugins).toHaveBeenCalledOnce()
})

test.each([true, false])("saves the project trust answer in user config (%s)", async (trusted) => {
  const saved = { commands: ["review.md"] }
  const { app, confirm, id, update } = setup({ config: true, saved })
  confirm.mockResolvedValue(trusted)
  await expect(confirmProjectTrust(app)).resolves.toBe(trusted)
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ default: false }))
  expect(update.mock.calls[0]?.[0]({ resources: { [id]: saved } })).toEqual({
    resources: { [id]: { ...saved, enabled: trusted } },
  })
})

test.each([true, false])("does not ask again after a saved trust answer (%s)", async (enabled) => {
  const { app, confirm } = setup({ config: true, saved: { enabled } })
  await confirmProjectTrust(app)
  expect(confirm).not.toHaveBeenCalled()
})

test("editing loose project resources preserves MCP rules in the same filter", async () => {
  const saved = {
    enabled: true,
    commands: ["review.md"],
    mcp: { servers: ["fixture"], tools: ["fixture.get_*", "!fixture.get_secret"] },
  }
  const { app, pick, updateFilter } = setup({ command: true, saved })
  pick.mockImplementation(({ tree }) => {
    tree.children![0]!.children![0]!.children![0]!.enabled = false
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).toHaveBeenCalledWith({
    enabled: true,
    mcp: { servers: ["fixture"], tools: ["fixture.get_*", "!fixture.get_secret"] },
  })
})

test("filtered pack scope rows use category toggles without changing trust", async () => {
  const { app, pick, update, updateFilter } = setup({
    plugin: true,
    trust: true,
    saved: { enabled: true },
    userPack: true,
  })
  const ctx = await createCtx({ width: 120 })
  pick.mockImplementation(async ({ tree, actions }) => {
    const [project, user] = tree.children!
    expect(project.kind).toBe("packs")
    expect(user.kind).toBe("packs")
    expect(stripAnsi(project.render(ctx))).toMatch(/^● Project/)
    expect(stripAnsi(user.render(ctx))).toMatch(/^● User/)
    await actions["resources.toggle"].fn({ node: { item: project, invalidate: vi.fn() } })
    expect(project.children![0]!.enabled).toBe(false)
    expect(user.children![0]!.enabled).toBe(true)
    await actions["resources.open"].fn({ node: { item: user, invalidate: vi.fn() } })
    expect(stripAnsi(project.render(ctx))).toMatch(/^○ Project/)
    expect(stripAnsi(user.render(ctx))).toMatch(/^○ User/)
  })
  await pickResources(app, { type: "pack" })
  expect(update).not.toHaveBeenCalled()
  expect(updateFilter).toHaveBeenCalledTimes(2)
})

test("empty pack scopes remain available as install targets without a toggle", async () => {
  const { app, pick, update, updateFilter, reload } = setup({ trust: true })
  const ctx = await createCtx({ width: 120 })
  pick.mockImplementation(async ({ tree, actions }) => {
    expect(tree.children).toHaveLength(2)
    for (const row of tree.children!) {
      expect(row.kind).toBe("packs")
      expect(row.enabled).toBeUndefined()
      expect(stripAnsi(row.render(ctx))).toMatch(/^○ (Project|User) · No packs$/)
      await actions["resources.toggle"].fn({ node: { item: row, invalidate: vi.fn() } })
      await actions["resources.open"].fn({ node: { item: row, invalidate: vi.fn() } })
    }
  })
  await pickResources(app, { type: "pack" })
  expect(update).not.toHaveBeenCalled()
  expect(updateFilter).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})
