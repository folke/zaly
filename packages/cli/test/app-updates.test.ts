import type { State } from "@zaly/config"
import type { Plugin } from "@zaly/config/plugin"
import type { App } from "../src/app/app.ts"

import { Npm, PluginManager } from "@zaly/config/plugin"
import { JsonFile } from "@zaly/shared/json"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test, vi } from "vitest"
import { checkUpdates } from "../src/app/updates.ts"

const DAY = 24 * 60 * 60 * 1000
const dirs: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function setup(initial: State = {}) {
  const dir = await mkdtemp(join(tmpdir(), "zaly-update-check-"))
  dirs.push(dir)
  const state = await new JsonFile<State, State>(join(dir, "state.json"), { default: {} }).refresh()
  await state.update(initial)
  const latest = vi.spyOn(Npm.prototype, "latest").mockResolvedValue("0.13.2")
  const available = vi.fn(async () => true)
  const pack = {
    source: { dir: "/packs/active", uri: "npm:example" },
    hasUpdate: available,
  } as unknown as Plugin
  const packs = vi.spyOn(PluginManager.prototype, "packs").mockResolvedValue([pack])
  const notify = vi.fn()
  const debug = vi.fn()
  const logger = { debug, child: () => logger }
  const controller = new AbortController()
  const appFor = (file = state): App =>
    ({
      notify,
      isExiting: () => false,
      ctx: {
        signal: controller.signal,
        logger,
        config: {
          state: file,
          paths: { cwd: dir },
          $: { system: { npm: ["npm"] } },
          user: { $: { system: { npm: ["npm"] } } },
          resources: { list: () => [] },
        },
      },
    }) as unknown as App
  const app = appFor()
  return { app, appFor, state, latest, available, packs, pack, notify, debug }
}

test("refreshes Zaly and active packs and saves both positive and negative results", async () => {
  const { app, state, latest, available, notify } = await setup()
  await checkUpdates(app, "0.13.0")
  expect(latest).toHaveBeenCalledWith("@zaly/cli@latest")
  expect(available).toHaveBeenCalledTimes(1)
  expect(state.$.updates?.zaly).toMatchObject({ version: "0.13.2", available: true })
  expect(state.$.updates?.["/packs/active"]).toMatchObject({ available: true })
  expect(notify).toHaveBeenCalledTimes(2)
})

test("shows cached updates without network checks, ignoring inactive packs", async () => {
  const { app, latest, available, notify } = await setup({
    updates: {
      zaly: { since: Date.now(), available: true, version: "0.13.2" },
      "/packs/active": { since: Date.now(), available: true },
      "/packs/other": { since: 0, available: true },
    },
  })
  await checkUpdates(app, "0.13.0")
  expect(latest).not.toHaveBeenCalled()
  expect(available).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(notify.mock.calls)).not.toContain("/packs/other")
  await checkUpdates(app, "0.13.0")
  expect(notify).toHaveBeenCalledTimes(2)
})

test("upgrading Zaly suppresses a cached update notification", async () => {
  const { app, notify } = await setup({
    updates: {
      zaly: { since: Date.now(), available: true, version: "0.13.2" },
      "/packs/active": { since: Date.now(), available: false },
    },
  })
  await checkUpdates(app, "0.14.0")
  expect(notify).not.toHaveBeenCalled()
})

test("the oldest active timestamp makes both checks due", async () => {
  const { app, latest, available } = await setup({
    updates: {
      zaly: { since: Date.now(), available: false },
      "/packs/active": { since: Date.now() - DAY - 1, available: false },
    },
  })
  await checkUpdates(app, "0.13.0")
  expect(latest).toHaveBeenCalledTimes(1)
  expect(available).toHaveBeenCalledTimes(1)
})

test("a newly configured pack triggers a check even if Zaly was checked recently", async () => {
  const { app, latest, available } = await setup({
    updates: { zaly: { since: Date.now(), available: false } },
  })
  await checkUpdates(app, "0.13.0")
  expect(latest).toHaveBeenCalledTimes(1)
  expect(available).toHaveBeenCalledTimes(1)
})

test("failures retain cached results but advance timestamps to avoid retry loops", async () => {
  const { app, state, latest, available } = await setup({
    updates: {
      zaly: { since: 0, available: true, version: "0.13.2" },
      "/packs/active": { since: 0, available: true },
    },
  })
  latest.mockResolvedValue(undefined)
  available.mockRejectedValue(new Error("offline"))
  await checkUpdates(app, "0.13.0")
  expect(state.$.updates?.zaly).toMatchObject({ available: true, version: "0.13.2" })
  expect(state.$.updates?.zaly.since).toBeGreaterThan(0)
  expect(state.$.updates?.["/packs/active"].available).toBe(true)
  await checkUpdates(app, "0.13.0")
  expect(latest).toHaveBeenCalledTimes(1)
  expect(available).toHaveBeenCalledTimes(1)
})

test("successful checks clear cached update availability", async () => {
  const { app, state, latest, available } = await setup({
    updates: {
      zaly: { since: 0, available: true, version: "0.13.2" },
      "/packs/active": { since: 0, available: true },
    },
  })
  latest.mockResolvedValue("0.13.2")
  available.mockResolvedValue(false)
  await checkUpdates(app, "0.13.2")
  expect(state.$.updates?.zaly.available).toBe(false)
  expect(state.$.updates?.["/packs/active"].available).toBe(false)
})

test("concurrent instances share an atomic check claim", async () => {
  const { app, appFor, state, latest, available } = await setup()
  const otherState = await new JsonFile<State, State>(state.path, { default: {} }).refresh()
  const other = appFor(otherState)
  await Promise.all([checkUpdates(app, "0.13.0"), checkUpdates(other, "0.13.0")])
  expect(latest).toHaveBeenCalledTimes(1)
  expect(available).toHaveBeenCalledTimes(1)
  await otherState.refresh()
  expect(otherState.$.updates?.zaly.available).toBe(true)
  expect(otherState.$.updates?.["/packs/active"].available).toBe(true)
})

test("development runs skip the Zaly registry check", async () => {
  const { app, latest, available } = await setup()
  await checkUpdates(app, "dev")
  expect(latest).not.toHaveBeenCalled()
  expect(available).toHaveBeenCalledTimes(1)
})

test("only one side failing does not prevent the other check from succeeding", async () => {
  const { app, state, latest, available } = await setup()
  latest.mockRejectedValue(new Error("registry unavailable"))
  available.mockResolvedValue(false)
  await checkUpdates(app, "0.13.0")
  expect(state.$.updates?.zaly.since).toBeGreaterThan(0)
  expect(state.$.updates?.["/packs/active"].available).toBe(false)
})

test("manual pack updates clear cached availability before reloading", async () => {
  const { updatePacks } = await import("../src/app/packs.ts")
  const { app, state, pack, available } = await setup({
    updates: {
      "/packs/active": { since: 0, available: true },
      "/packs/other": { since: 0, available: true },
    },
  })
  vi.spyOn(PluginManager.prototype, "update").mockResolvedValue(undefined)
  app.withLoading = (async (fn: () => Promise<unknown>) => await fn()) as App["withLoading"]
  app.reload = vi.fn(async () => {})
  app.ctx.logger.try = (async (fn: () => Promise<unknown>) =>
    await fn()) as typeof app.ctx.logger.try
  await updatePacks(app, { packs: [pack] })
  expect(available).not.toHaveBeenCalled()
  expect(state.$.updates?.["/packs/active"].available).toBe(false)
  expect(state.$.updates?.["/packs/other"].available).toBe(true)
})

test("cached Zaly versions are compared to this process rather than an older availability flag", async () => {
  const { app, notify, latest } = await setup({
    updates: {
      zaly: { since: Date.now(), available: false, version: "0.13.2" },
      "/packs/active": { since: Date.now(), available: false },
    },
  })
  await checkUpdates(app, "0.13.0")
  expect(latest).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("0.13.2"), { level: "info" })
})
