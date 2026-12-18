import type { ResourceFilter } from "@zaly/config"
import type { App } from "../src/app/app.ts"

import { PluginManager } from "@zaly/config/plugin"
import { homePath } from "@zaly/shared"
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
  opts: { config?: boolean; command?: boolean; plugin?: boolean; saved?: ResourceFilter } = {}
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
  type Item = { kind: string; enabled: boolean; children?: Item[] }
  const pick = vi.fn<({ tree }: { tree: Item }) => void>()
  const reload = vi.fn()
  const pack = {
    all: async (type: string) =>
      new Map(
        opts.command && type === "commands"
          ? [
              [
                `${dir}/commands/review.md`,
                opts.saved?.include?.includes("commands/review.md") ?? false,
              ],
            ]
          : []
      ),
    dir,
    enabled: opts.saved?.enabled ?? false,
    id,
    filter: { default: false, ...opts.saved },
    isPlugin: () => !!opts.plugin,
    plugin: opts.plugin ? { uri: "npm:example" } : undefined,
    scope: "project",
    updateFilter,
  }
  const app = {
    $: { ui: { treeHeight: 20 } },
    isExiting: () => false,
    ctx: {
      confirm,
      config: {
        project: { dir, path, trusted: opts.saved?.enabled === true },
        resources: { list: () => [pack] },
        user: { $: { resources: opts.saved ? { [id]: opts.saved } : undefined }, update },
      },
    },
    notify,
    pick,
    reload,
  } as unknown as App
  return { app, confirm, id, notify, pick, reload, update, updateFilter }
}

test.each([{ command: true }, { config: true }])(
  "reminds users about unreviewed project resources (%j)",
  async (opts) => {
    const { app, notify } = setup(opts)
    await notifyProjectResources(app)
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("`/resources -p`"), {
      level: "info",
    })
  }
)

test("does not remind for an empty project or after saving an empty selection", async () => {
  for (const opts of [{}, { command: true, saved: { include: [] } }]) {
    const { app, notify } = setup(opts)
    await notifyProjectResources(app)
    expect(notify).not.toHaveBeenCalled()
  }
})

test("trusts config without enabling the project's commands", async () => {
  const { app, pick, updateFilter, reload } = setup({ config: true, command: true })
  pick.mockImplementation(({ tree }) => {
    const config = tree.children?.[0]
    expect(config?.enabled).toBe(false)
    config!.enabled = true
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).toHaveBeenCalledWith({ enabled: true })
  expect(reload).toHaveBeenCalledTimes(1)
})

test("untrusting config preserves selected commands", async () => {
  const saved = { enabled: true, include: ["commands/review.md"] }
  const { app, pick, updateFilter } = setup({ config: true, command: true, saved })
  pick.mockImplementation(({ tree }) => {
    const config = tree.children?.[0]
    expect(config?.enabled).toBe(true)
    config!.enabled = false
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).toHaveBeenCalledWith({ enabled: false, include: saved.include })
})

test("opening and closing the project picker without changes saves nothing", async () => {
  const { app, notify, pick, reload, updateFilter } = setup({ command: true })
  await pickResources(app, { scope: "project" })
  expect(pick).toHaveBeenCalledTimes(1)
  expect(updateFilter).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
  await notifyProjectResources(app)
  expect(notify).toHaveBeenCalledTimes(1)
})

test("selecting a resource does not activate its pack", async () => {
  const { app, pick, updateFilter } = setup({ command: true })
  pick.mockImplementation(({ tree }) => {
    const pack = tree.children![0]!
    pack.children![0]!.enabled = true
    expect(pack.enabled).toBe(false)
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).toHaveBeenCalledWith({ enabled: false, include: ["commands/review.md"] })
})

test("shows uninstalled declared packs and lets users activate them without child selections", async () => {
  const { app, pick, updateFilter } = setup({ plugin: true })
  pick.mockImplementation(({ tree }) => {
    const pack = tree.children![0]!
    expect(pack.children).toEqual([])
    expect(pack.enabled).toBe(false)
    pack.enabled = true
  })
  await pickResources(app, { scope: "project" })
  expect(updateFilter).toHaveBeenCalledWith({ enabled: true })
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
  const config = { resources, user: { $: {} } }
  const app = {
    config,
    ctx: {
      config,
      logger: { try: (fn: () => Promise<boolean>) => fn() },
      plugins: { load: vi.fn() },
    },
    notify: vi.fn(),
  } as unknown as App

  await expect(installMissingPacks(app)).resolves.toBe(false)
  expect(install).not.toHaveBeenCalled()
  pack.enabled = true
  await expect(installMissingPacks(app)).resolves.toBe(true)
  expect(install).toHaveBeenCalledWith([expect.objectContaining({ source })])
})

test.each([true, false])("saves the project trust answer in user config (%s)", async (trusted) => {
  const saved = { include: ["commands/review.md"] }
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
