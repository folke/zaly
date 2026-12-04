// oxlint-disable unicorn/no-await-expression-member
import type { Message } from "@zaly/ai"
import type { SessionNode, SessionNodeView } from "../src/session/types.ts"

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { describe, expect, test, vi } from "vitest"
import { MemoryStore, Session } from "../src/session/index.ts"

const u = (content: string): Message<"user"> => ({ role: "user", content })
const ids = (nodes: Iterable<SessionNode>) => Array.from(nodes, (node) => node.uuid)

describe("Session.find", () => {
  test("every scope searches newest-first and exposes typed effective settings", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "model-a", reasoning: "low" })
      const first = await session.addCustom({ kind: "report", data: { position: "first" } })
      await session.update({ modelId: "model-b" })
      const second = await session.addCustom({ kind: "report", data: { position: "second" } })
      for (const scope of ["active", "branch", "full"] as const) {
        const filter = (node: SessionNodeView) =>
          node.type === "custom" && node.settings.reasoning === "low"
        const nodes = await session.find({ scope, filter })
        expect(ids(nodes)).toEqual([second, first])
        expect(nodes.map((node) => node.settings.modelId)).toEqual(["model-b", "model-a"])
        expect(nodes.every((node) => node.settings.version === 4)).toBe(true)
        expect(ids(await session.find({ scope, filter, limit: 1 }))).toEqual([second])
      }
    } finally {
      await session.close()
    }
  })

  test("full search resolves settings from each branch, not physical file order", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "base" })
      const base = session.head!
      await session.update({ modelId: "left", reasoning: "high" })
      const left = await session.addCustom({ kind: "report", data: { branch: "left" } })
      await session.checkout(base)
      await session.update({ modelId: "right", reasoning: "low" })
      const right = await session.addCustom({ kind: "report", data: { branch: "right" } })
      const filter = (node: SessionNodeView) => node.type === "custom"
      expect(ids(await session.find({ scope: "full", filter }))).toEqual([right, left])
      expect(
        (await session.find({ scope: "full", filter })).map((node) => node.settings.modelId)
      ).toEqual(["right", "left"])
      expect(ids(await session.find({ scope: "branch", filter }))).toEqual([right])
      await session.checkout(left)
      expect(ids(await session.find({ scope: "active", filter }))).toEqual([left])
      expect(ids(await session.find({ scope: "branch", filter }))).toEqual([left])
      expect(ids(await session.find({ scope: "full", filter }))).toEqual([right, left])
      expect((await session.find({ scope: "active", filter }))[0]?.settings).toMatchObject({
        modelId: "left",
        reasoning: "high",
      })
      const continued = await session.addCustom({ kind: "report", data: { branch: "left again" } })
      const all = await session.find({ scope: "full", filter })
      expect(ids(all)).toEqual([continued, right, left])
      expect(all.map((node) => node.settings.modelId)).toEqual(["left", "right", "left"])
    } finally {
      await session.close()
    }
  })

  test("find keeps actual compact nodes while messages retain summary projection", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "before" })
      const old = await session.add(u("old"))
      await session.update({ modelId: "after" })
      const kept = await session.add(u("kept"))
      const compact = await session.compact({
        tail: 1,
        summary: { role: "system", kind: "compaction-summary", content: "summary" },
      })
      const newest = await session.add(u("newest"))
      for (const scope of ["active", "branch", "full"] as const) {
        const nodes = await session.find({ scope })
        const result = nodes.find((node) => node.uuid === compact)
        expect(result).toMatchObject({
          type: "compact",
          summary: { content: "summary" },
          settings: { modelId: "after" },
        })
        expect(result).not.toHaveProperty("message")
        expect(nodes.filter((node) => node.type === "message").map((node) => node.uuid)).toEqual(
          scope === "active" ? [newest, kept] : [newest, kept, old]
        )
      }
      expect(session.messages.map((message) => message.content)).toEqual([
        "summary",
        "kept",
        "newest",
      ])
      expect((await session.node(compact))?.type).toBe("message")
    } finally {
      await session.close()
    }
  })

  test("migrates inactive branches and compaction summaries before filtering, preserving original version cache", async () => {
    const nodes: SessionNode[] = [
      { type: "session-start", uuid: "start", ts: 0 },
      {
        type: "session-settings",
        uuid: "settings",
        parentUuid: "start",
        ts: 1,
        settings: { version: 1, modelId: "historical" },
      },
      {
        type: "message",
        uuid: "left",
        parentUuid: "settings",
        ts: 2,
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
        parentUuid: "settings",
        ts: 3,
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
        parentUuid: "settings",
        ts: 4,
        tail: 0,
        trigger: "manual",
        summary: { role: "system", content: "summary", meta: { kind: "compaction-summary" } },
      },
    ]
    const session = await Session.load({ store: new MemoryStore(nodes) })
    try {
      for (const id of ["left", "right"]) {
        const results = await session.find({
          scope: "full",
          limit: 1,
          filter: (node) =>
            node.uuid === id &&
            node.type === "message" &&
            node.message.kind === "report" &&
            node.message.meta?.visible === false,
        })
        expect(ids(results)).toEqual([id])
        const result = results[0]!
        expect(result.settings).toMatchObject({ version: 4, modelId: "historical" })
        if (result.type !== "message") throw new Error("expected message")
        expect(result.message).not.toHaveProperty("hidden")
        expect(result.message.meta).not.toHaveProperty("kind")
      }
      const compact = (
        await session.find({
          scope: "full",
          filter: (node) => node.type === "compact" && node.summary.kind === "compaction-summary",
        })
      )[0]!
      expect(compact.type).toBe("compact")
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
        expect(await session.find({ scope, filter, limit: 0 })).toEqual([])
        expect(await session.find({ scope, filter, limit: -1 })).toEqual([])
        expect(filter).not.toHaveBeenCalled()
      } finally {
        await session.close()
      }
    }
  )

  test("full limited searches do not eagerly hydrate every unrelated branch", async () => {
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
    const nodes: SessionNode[] = [{ type: "session-start", uuid: "start", ts: 0 }]
    for (let i = 0; i < 1000; i++)
      nodes.push({
        type: "custom",
        uuid: `entry-${i}`,
        parentUuid: "start",
        ts: i,
        kind: "report",
        data: {},
      })
    nodes.push({
      type: "session-settings",
      uuid: "settings",
      parentUuid: "start",
      ts: 1001,
      settings: { version: 4, modelId: "current" },
    })
    nodes.push({
      type: "custom",
      uuid: "head",
      parentUuid: "settings",
      ts: 1002,
      kind: "report",
      data: {},
    })
    const store = new TrackingStore(nodes)
    const session = await Session.load({ store })
    store.gets = []
    try {
      expect(ids(await session.find({ scope: "full", limit: 1 }))).toEqual(["head"])
      expect(store.batches).toBe(1)
      expect(store.gets).toEqual([])
      const older = await session.find({
        scope: "full",
        limit: 1,
        filter: (node) => node.uuid === "entry-900",
      })
      expect(ids(older)).toEqual(["entry-900"])
      expect(older[0]?.settings.modelId).toBeUndefined()
      expect(store.batches).toBe(5)
    } finally {
      await session.close()
    }
  })

  test("a full JSONL search can resolve older settings while its scan is suspended", async () => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-session-find-ahead-"))
    const path = join(dir, "session.jsonl")
    const nodes: SessionNode[] = [
      { type: "session-start", uuid: "start", ts: 0 },
      {
        type: "session-settings",
        uuid: "old-settings",
        parentUuid: "start",
        ts: 1,
        settings: { version: 3, modelId: "old" },
      },
      {
        type: "custom",
        uuid: "padding",
        parentUuid: "start",
        ts: 2,
        kind: "padding",
        data: { text: "x".repeat(4 * 1024 * 1024 + 128) },
      },
      {
        type: "message",
        uuid: "old-branch",
        parentUuid: "old-settings",
        ts: 3,
        message: { role: "system", content: "old branch", meta: { kind: "report" } },
      },
      {
        type: "message",
        uuid: "cutoff",
        parentUuid: "old-settings",
        ts: 4,
        message: u("compacted"),
      },
      {
        type: "compact",
        uuid: "compact",
        parentUuid: "cutoff",
        ts: 5,
        tail: 0,
        trigger: "manual",
        summary: { role: "system", content: "summary" },
      },
      {
        type: "session-settings",
        uuid: "current-settings",
        parentUuid: "compact",
        ts: 6,
        settings: { version: 4, modelId: "current" },
      },
      {
        type: "custom",
        uuid: "head",
        parentUuid: "current-settings",
        ts: 7,
        kind: "head",
        data: {},
      },
    ]
    await writeFile(path, `${nodes.map((node) => JSON.stringify(node)).join("\n")}\n`)
    const session = await Session.load({ path })
    try {
      const results = await session.find({
        scope: "full",
        limit: 1,
        filter: (node) =>
          node.type === "message" &&
          node.message.kind === "report" &&
          node.settings.modelId === "old",
      })
      expect(ids(results)).toEqual(["old-branch"])
      expect(ids(await session.find({ scope: "full" }))).toEqual(
        nodes.map((node) => node.uuid).toReversed()
      )
    } finally {
      await session.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("JSONL and memory backends agree on newest-first settings across branches", async () => {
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
        const filter = (node: SessionNodeView) => node.type === "custom"
        const actual = await disk.find({ scope: "full", filter })
        const expected = await memory.find({ scope: "full", filter })
        expect(actual).toEqual(expected)
        expect(actual.map((node) => node.settings.modelId)).toEqual(["right", "left"])
      } finally {
        await memory.close()
      }
    } finally {
      await disk.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
