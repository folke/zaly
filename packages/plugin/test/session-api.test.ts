import type { Session, SessionInfo } from "@zaly/agent/session"
// oxlint-disable unicorn/no-await-expression-member
import type { PluginHost } from "../src/host/types.ts"

import { createAgent } from "@zaly/agent"
import { BUILTIN_STATE, loadSession } from "@zaly/agent/session"
import { Emitter, normPath } from "@zaly/shared"
import { Logger } from "@zaly/shared/logger"
import { mkdtempSync, writeFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import { mockModel } from "../../agent/test/helpers.ts"
import { loadPlugin } from "../src/host/plugin.ts"

let root: string
let previousRoot: string | undefined
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "zaly-plugin-session-"))
  previousRoot = process.env.ZALY_ROOT
  process.env.ZALY_ROOT = root
})
afterAll(async () => {
  if (previousRoot === undefined) delete process.env.ZALY_ROOT
  else process.env.ZALY_ROOT = previousRoot
  await rm(root, { force: true, recursive: true })
})

async function setup() {
  const workspace = mkdtempSync(join(root, "workspace-"))
  const agent = await createAgent({ model: mockModel([]), notify: false })
  await agent.init()
  const sessions = new Set<Session>([agent.session])
  const switchSession = vi.fn(async (session: Session, opts?: { head?: string }) => {
    sessions.add(session)
    if (!(await agent.ctx.switchSession(session, opts))) {
      if (session !== agent.session) await session.close()
      return false
    }
    return true
  })
  const host = {
    agent,
    config: { paths: { cwd: workspace } },
    events: new Emitter(),
    logger: new Logger(),
    notify: vi.fn(),
    switchSession,
  } as unknown as PluginHost
  const file = join(workspace, "plugin.mjs")
  writeFileSync(file, "export default () => {}")
  const result = await loadPlugin(file, host)
  if (!result.ok) throw result.error
  const plugin = result.plugin
  return {
    agent,
    plugin,
    sessions,
    switchSession,
    workspace,
    api: plugin.api.session,
    async close() {
      await plugin.dispose()
      await agent.dispose()
      await Promise.all([...sessions].map((session) => session.close()))
    },
  }
}

async function target(workspace: string): Promise<SessionInfo> {
  const session = await loadSession({ workspace })
  await session.start()
  const result = { dir: session.dir, id: session.id, path: session.path!, workspace }
  await session.close()
  return result
}

describe("SessionApi", () => {
  test("identity and cached facade follow the active session without changing cwd/resources", async () => {
    const h = await setup()
    try {
      expect(h.plugin.api.session).toBe(h.api)
      expect(h.api.id).toBe(h.agent.session.id)
      expect(h.api.workspace).toBe(h.workspace)
      const cwd = h.agent.ctx.cwd
      const other = await target(join(h.workspace, "other"))
      expect(await h.api.switch(other)).toBe(true)
      expect(h.api.id).toBe(other.id)
      expect(h.api.path).toBe(other.path)
      expect(h.api.dir).toBe(other.dir)
      expect(h.api.workspace).toBe(normPath(other.workspace))
      expect(h.agent.ctx.cwd).toBe(cwd)
    } finally {
      await h.close()
    }
  })

  test("custom/state kinds are shared, built-in reads work, and built-in writes fail", async () => {
    const h = await setup()
    try {
      expect(h.api.getState(BUILTIN_STATE.settings)?.sessionId).toBe(h.agent.session.id)
      const state = await h.api.setState("shared-review", { count: 42 })
      const count: number | undefined = h.api.getState<{ count: number }>("shared-review")?.count
      expect(count).toBe(42)
      expect(h.api.getState<{ count: number }>("missing-review")).toBeUndefined()
      const custom = await h.api.addCustom({
        kind: BUILTIN_STATE.settings,
        data: { annotation: true },
      })
      expect((await h.api.nodes()).map((node) => node.uuid)).toContain(custom)
      expect((await h.api.nodes()).map((node) => node.uuid)).toContain(state)
      for (const kind of Object.values(BUILTIN_STATE)) {
        await expect(h.api.setState(kind, { modelId: "bad" })).rejects.toThrow(
          "built-in session state"
        )
      }
      expect(h.agent.session.settings.modelId).not.toBe("bad")
    } finally {
      await h.close()
    }
  })

  test("nodes defaults active; explicit full scope includes pre-compaction nodes", async () => {
    const h = await setup()
    try {
      const old = await h.agent.session.add({ role: "user", content: "old" })
      await h.agent.session.compact({ tail: 0, summary: { role: "system", content: "summary" } })
      expect((await h.api.nodes()).some((node) => node.uuid === old)).toBe(false)
      expect(
        (await h.api.nodes({ scope: "full", limit: 1, filter: (node) => node.uuid === old }))[0]
          ?.uuid
      ).toBe(old)
    } finally {
      await h.close()
    }
  })

  test("new and list use managed sessions, preserving workspace as association only", async () => {
    const h = await setup()
    try {
      const cwd = h.agent.ctx.cwd
      const expectedWorkspace = normPath(h.workspace, "associated")
      expect(await h.api.new({ workspace: expectedWorkspace })).toBe(true)
      expect(h.api.workspace).toBe(expectedWorkspace)
      expect(h.agent.ctx.cwd).toBe(cwd)
      const listed = await h.api.list({ filter: { workspace: expectedWorkspace }, sort: true })
      expect(listed.map((session) => session.id)).toContain(h.api.id)
      expect(h.switchSession).toHaveBeenCalledOnce()
    } finally {
      await h.close()
    }
  })

  test("switch accepts only a path and rejects nonexistent files without activation", async () => {
    const h = await setup()
    try {
      const other = await target(h.workspace)
      expect(await h.api.switch({ path: other.path })).toBe(true)
      expect(h.api.id).toBe(other.id)
      h.switchSession.mockClear()
      await expect(h.api.switch({ path: join(h.workspace, "missing.jsonl") })).rejects.toThrow(
        "not found"
      )
      expect(h.switchSession).not.toHaveBeenCalled()
    } finally {
      await h.close()
    }
  })

  test("switch cancellation is returned to the plugin and the host closes the candidate", async () => {
    const h = await setup()
    try {
      const current = h.api.id
      const other = await target(h.workspace)
      h.plugin.api.events.on("session:switch", (event) => event.abort("stay"))
      expect(await h.api.switch(other)).toBe(false)
      expect(h.api.id).toBe(current)
      const candidate = h.switchSession.mock.calls[0]![0]
      await expect(candidate.addCustom({ kind: "closed", data: {} })).rejects.toThrow("closed")
    } finally {
      await h.close()
    }
  })

  test("checkout uses cancellable host navigation and validates node ids", async () => {
    const h = await setup()
    try {
      const first = await h.agent.session.add({ role: "user", content: "first" })
      const second = await h.agent.session.add({ role: "user", content: "second" })
      const ready = vi.fn()
      h.plugin.api.events.on("session:ready", (event) => {
        ready(event.trigger, event.action, h.api.head)
      })
      expect(await h.api.checkout(first)).toBe(true)
      expect(h.api.head).toBe(first)
      await expect(h.api.checkout("missing-node")).rejects.toThrow("not found")
      expect(h.api.head).toBe(first)
      h.plugin.api.events.on("session:switch", (event) => event.abort("stay"))
      expect(await h.api.checkout(second)).toBe(false)
      expect(h.api.head).toBe(first)
      expect(h.agent.session.started).toBe(true)
      expect(ready.mock.calls).toEqual([["switch", "checkout", first]])
    } finally {
      await h.close()
    }
  })

  test("inspection works during disposal but mutations and navigation are rejected", async () => {
    const h = await setup()
    try {
      const id = h.api.id
      h.plugin.api.onDispose(async () => {
        expect(h.api.id).toBe(id)
        expect(h.api.getState(BUILTIN_STATE.settings)).toBeDefined()
        expect(await h.api.nodes()).not.toEqual([])
        await expect(h.api.setState("late", {})).rejects.toThrow("exiting")
        await expect(h.api.addCustom({ kind: "late", data: {} })).rejects.toThrow("exiting")
        await expect(h.api.new()).rejects.toThrow("exiting")
        await expect(h.api.checkout(h.api.head!)).rejects.toThrow("exiting")
      })
      await h.plugin.dispose()
      expect(() => h.api.id).toThrow("not loaded")
    } finally {
      await h.close()
    }
  })
})
