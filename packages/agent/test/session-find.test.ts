// oxlint-disable unicorn/no-await-expression-member
import type { Message } from "@zaly/ai"
import type { SessionNode } from "../src/session/types.ts"

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { describe, expect, test, vi } from "vitest"
import { MemoryStore, Session } from "../src/session/index.ts"

const u = (content: string): Message<"user"> => ({ role: "user", content })
const ids = (nodes: Iterable<SessionNode>) => Array.from(nodes, (node) => node.uuid)

describe("Session.nodes", () => {
  test("every scope returns actual migrated nodes newest-first without inherited settings", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "model-a", reasoning: "low" })
      const first = await session.addCustom({ kind: "report", data: { position: "first" } })
      await session.update({ modelId: "model-b" })
      const second = await session.addCustom({ kind: "report", data: { position: "second" } })
      for (const scope of ["active", "branch", "full"] as const) {
        const filter = (node: SessionNode) => node.type === "custom"
        const nodes = await session.nodes({ scope, filter })
        expect(ids(nodes)).toEqual([second, first])
        for (const node of nodes) {
          expect(node.v).toBe(3)
          expect(node).not.toHaveProperty("settings")
        }
        expect(ids(await session.nodes({ scope, filter, limit: 1 }))).toEqual([second])
        const snapshots = await session.nodes({
          scope,
          filter: (node) => node.type === "state" && node.kind === "session-settings",
        })
        expect(snapshots.map((node) => node.type === "state" && node.data.modelId)).toEqual([
          "model-b",
          "model-a",
        ])
      }
    } finally {
      await session.close()
    }
  })

  test("scopes select the right branch independently of settings changes", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "base" })
      const base = session.head!
      await session.update({ modelId: "left" })
      const left = await session.addCustom({ kind: "report", data: { branch: "left" } })
      await session.checkout(base)
      await session.update({ modelId: "right" })
      const right = await session.addCustom({ kind: "report", data: { branch: "right" } })
      const filter = (node: SessionNode) => node.type === "custom"
      expect(ids(await session.nodes({ scope: "full", filter }))).toEqual([right, left])
      expect(ids(await session.nodes({ scope: "branch", filter }))).toEqual([right])
      await session.checkout(left)
      expect(ids(await session.nodes({ scope: "active", filter }))).toEqual([left])
      expect(ids(await session.nodes({ scope: "branch", filter }))).toEqual([left])
      const continued = await session.addCustom({ kind: "report", data: { branch: "left again" } })
      expect(ids(await session.nodes({ scope: "full", filter }))).toEqual([continued, right, left])
      expect(session.settings.modelId).toBe("left")
    } finally {
      await session.close()
    }
  })

  test("find keeps actual compact nodes while messages retain summary projection", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "before" })
      const old = await session.add(u("old"))
      const kept = await session.add(u("kept"))
      const compact = await session.compact({
        tail: 1,
        summary: { role: "system", kind: "compaction-summary", content: "summary" },
      })
      const newest = await session.add(u("newest"))
      for (const scope of ["active", "branch", "full"] as const) {
        const nodes = await session.nodes({ scope })
        const result = nodes.find((node) => node.uuid === compact)
        expect(result).toMatchObject({ type: "compact", v: 3, summary: { content: "summary" } })
        expect(result).not.toHaveProperty("message")
        expect(result).not.toHaveProperty("settings")
        expect(nodes.filter((node) => node.type === "message").map((node) => node.uuid)).toEqual(
          scope === "active" ? [newest, kept] : [newest, kept, old]
        )
      }
      expect(session.messages.map((message) => message.content)).toEqual([
        "summary",
        "kept",
        "newest",
      ])
      expect(await session.node(compact)).toBeUndefined()
    } finally {
      await session.close()
    }
  })

  test("active search uses the cached node view without fetching from storage", async () => {
    const store = new MemoryStore()
    const session = await Session.load({ store })
    try {
      await session.start({ cwd: "/workspace" })
      await session.add(u("old"))
      const kept = await session.add(u("kept"))
      const compact = await session.compact({
        tail: 1,
        summary: { role: "system", content: "summary" },
      })
      const newest = await session.add(u("newest"))
      const get = vi.spyOn(store, "get")
      const nodes = await session.nodes({ scope: "active" })
      expect(get).not.toHaveBeenCalled()
      expect(nodes.find((node) => node.uuid === compact)?.type).toBe("compact")
      expect(ids(nodes.filter((node) => node.type === "message"))).toEqual([newest, kept])
      for (const node of nodes) {
        expect(node).not.toHaveProperty("settings")
      }
      expect(session.messages[0]).toMatchObject({ id: compact, content: "summary" })
      expect(await session.node(compact)).toBeUndefined()
    } finally {
      await session.close()
    }
  })

  test("cached active message payloads agree with storage after legacy message normalization", async () => {
    const session = await Session.load({
      store: new MemoryStore([
        { type: "session-start", action: "new", uuid: "start", ts: 1 },
        {
          type: "session-settings",
          uuid: "settings",
          parentUuid: "start",
          ts: 2,
          settings: { modelId: "historical", cwd: "/workspace" },
        } as unknown as SessionNode,
        {
          type: "message",
          uuid: "reply",
          parentUuid: "settings",
          ts: 3,
          message: { role: "assistant", content: "reply" },
        },
      ]),
    })
    try {
      const active = await session.nodes({ scope: "active" })
      expect(active).toEqual(await session.nodes({ scope: "full" }))
      const reply = active.find((node) => node.type === "message")
      expect(reply).toMatchObject({
        message: { id: "reply", ts: 3, meta: { modelId: "historical" } },
      })
      expect((await session.node("reply"))?.settings.cwd).toBe("/workspace")
    } finally {
      await session.close()
    }
  })

  test("migrates inactive unversioned branches before filtering without settings ancestors", async () => {
    const nodes: SessionNode[] = [
      { type: "session-start", action: "new", uuid: "start", ts: 0 },
      {
        type: "message",
        uuid: "left",
        parentUuid: "missing-settings",
        ts: 1,
        message: {
          role: "user",
          content: "left",
          hidden: true,
          meta: { kind: "report" },
        } as Message,
      },
      {
        type: "message",
        uuid: "right",
        parentUuid: "missing-settings",
        ts: 2,
        message: {
          role: "user",
          content: "right",
          hidden: true,
          meta: { kind: "report" },
        } as Message,
      },
      {
        type: "compact",
        uuid: "compact",
        parentUuid: "start",
        ts: 3,
        tail: 0,
        trigger: "manual",
        summary: { role: "system", content: "summary" },
      },
    ]
    const session = await Session.load({ store: new MemoryStore(nodes) })
    try {
      const results = await session.nodes({
        scope: "full",
        filter: (node) =>
          node.type === "message" &&
          node.message.kind === "report" &&
          node.message.meta?.visible === false,
      })
      expect(ids(results)).toEqual(["right", "left"])
      for (const node of results) {
        expect(node.v).toBe(3)
        expect(node).not.toHaveProperty("settings")
        if (node.type !== "message") throw new Error("expected message")
        expect(node.message).not.toHaveProperty("hidden")
        expect(node.message.meta).not.toHaveProperty("kind")
      }
      const compact = (
        await session.nodes({
          scope: "full",
          filter: (node) => node.type === "compact" && node.summary.kind === "compaction-summary",
        })
      )[0]
      expect(compact.type).toBe("compact")
      expect(
        ids(
          await session.nodes({
            scope: "full",
            filter: (node) => node.type === "message" && node.message.kind === "report",
          })
        )
      ).toEqual(["right", "left"])
    } finally {
      await session.close()
    }
  })

  test.each(["active", "branch", "full"] as const)(
    "%s non-positive limits return no nodes without filtering",
    async (scope) => {
      const session = await Session.load()
      await session.add(u("existing"))
      try {
        const filter = vi.fn(() => true)
        expect(await session.nodes({ scope, filter, limit: 0 })).toEqual([])
        expect(await session.nodes({ scope, filter, limit: -1 })).toEqual([])
        expect(filter).not.toHaveBeenCalled()
      } finally {
        await session.close()
      }
    }
  )

  test("limited full searches stop batches early and never fetch ancestor settings", async () => {
    class TrackingStore extends MemoryStore {
      batches = 0
      gets: string[] = []
      override async *scan(): AsyncIterable<readonly SessionNode[]> {
        for await (const nodes of super.scan()) {
          for (let i = 0; i < nodes.length; i += 32) {
            this.batches++
            yield nodes.slice(i, i + 32)
          }
        }
      }
      override async get(id: string) {
        this.gets.push(id)
        return super.get(id)
      }
    }
    const nodes: SessionNode[] = [{ type: "session-start", action: "new", uuid: "start", ts: 0 }]
    for (let i = 0; i < 1000; i++)
      nodes.push({
        type: "custom",
        uuid: `entry-${i}`,
        parentUuid: "start",
        ts: i,
        kind: "report",
        data: {},
      })
    const store = new TrackingStore(nodes)
    const session = await Session.load({ store })
    store.gets = []
    try {
      expect(ids(await session.nodes({ scope: "full", limit: 1 }))).toEqual(["entry-999"])
      expect(store.batches).toBe(1)
      expect(
        ids(
          await session.nodes({
            scope: "full",
            limit: 1,
            filter: (node) => node.uuid === "entry-900",
          })
        )
      ).toEqual(["entry-900"])
      expect(store.batches).toBe(5)
      expect(store.gets).toEqual([])
    } finally {
      await session.close()
    }
  })

  test("full search does not resolve ancestry or read old settings for migration", async () => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-session-find-local-"))
    const path = join(dir, "session.jsonl")
    const nodes: SessionNode[] = [
      { type: "session-start", action: "new", uuid: "start", ts: 0 },
      {
        type: "custom",
        uuid: "padding",
        parentUuid: "start",
        ts: 1,
        kind: "padding",
        data: { text: "x".repeat(4 * 1024 * 1024 + 128) },
      },
      {
        type: "message",
        uuid: "old-branch",
        parentUuid: "missing-settings",
        ts: 2,
        message: { role: "system", content: "old branch", meta: { kind: "report" } },
      },
      {
        type: "message",
        uuid: "cutoff",
        parentUuid: "missing-settings",
        ts: 3,
        message: u("compacted"),
      },
      {
        type: "compact",
        uuid: "compact",
        parentUuid: "cutoff",
        ts: 4,
        tail: 0,
        trigger: "manual",
        summary: { role: "system", content: "summary" },
      },
      {
        type: "session-settings",
        uuid: "current-settings",
        parentUuid: "compact",
        ts: 5,
        settings: { modelId: "current" },
      } as unknown as SessionNode,
      {
        type: "custom",
        uuid: "head",
        parentUuid: "current-settings",
        ts: 6,
        kind: "head",
        data: {},
      },
    ]
    await writeFile(
      path,
      `malformed historical record\n${nodes
        .slice(1)
        .map((node) => JSON.stringify(node))
        .join("\n")}\n`
    )
    const session = await Session.load({ path })
    try {
      const results = await session.nodes({
        scope: "full",
        limit: 1,
        filter: (node) => node.type === "message" && node.message.kind === "report",
      })
      expect(ids(results)).toEqual(["old-branch"])
      expect(results[0]?.v).toBe(3)
      expect(results[0]).not.toHaveProperty("settings")
    } finally {
      await session.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("JSONL and memory backends agree on exact migrated node shapes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-session-find-"))
    const path = join(dir, "session.jsonl")
    const disk = await Session.load({ path })
    try {
      await disk.start({ modelId: "base" })
      const base = disk.head!
      await disk.update({ modelId: "left" })
      await disk.addCustom({ kind: "report", data: { branch: "left" } })
      await disk.checkout(base)
      await disk.update({ modelId: "right" })
      await disk.addCustom({ kind: "report", data: { branch: "right" } })
      const raw = (await readFile(path, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as SessionNode)
      const memory = await Session.load({ store: new MemoryStore(raw) })
      try {
        const filter = (node: SessionNode) => node.type === "custom"
        const actual = await disk.nodes({ scope: "full", filter })
        expect(actual).toEqual(await memory.nodes({ scope: "full", filter }))
        expect(actual.every((node) => !("settings" in node))).toBe(true)
      } finally {
        await memory.close()
      }
    } finally {
      await disk.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
