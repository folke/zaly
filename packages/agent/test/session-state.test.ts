// oxlint-disable unicorn/no-await-expression-member
import type { Message } from "@zaly/ai"
import type { SessionNode } from "../src/session/types.ts"

import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { describe, expect, test } from "vitest"
import { MemoryStore, Session } from "../src/session/index.ts"

const u = (content: string): Message<"user"> => ({ role: "user", content })
const summary = (content = "summary"): Message<"system"> => ({
  role: "system",
  kind: "compaction-summary",
  content,
})
const states = (nodes: SessionNode[]) =>
  nodes.filter((node): node is SessionNode<"state"> => node.type === "state")

describe("Session state", () => {
  test("setState replaces one kind, skips unchanged values, and emits ordinary nodes", async () => {
    const session = await Session.load()
    const emitted: SessionNode[] = []
    session.on("node", ({ node }) => {
      emitted.push(node)
    })
    try {
      expect(session.getState("review")).toBeUndefined()
      const first = await session.setState("review", { count: 1, removed: true })
      const other = await session.setState("build", { passed: 42 })
      const second = await session.setState("review", { count: 2 })
      expect(session.getState("review")).toEqual({ count: 2 })
      expect(session.getState("build")).toEqual({ passed: 42 })
      const head = await session.addCustom({ kind: "annotation", data: {} })
      const count = emitted.length
      expect(await session.setState("review", { count: 2 })).toBe(second)
      expect(session.head).toBe(head)
      expect(emitted).toHaveLength(count)
      const nodes = states(
        await session.nodes({
          filter: (node) => node.type === "state" && node.kind !== "session-settings",
        })
      )
      expect(nodes.map((node) => node.uuid)).toEqual([second, other, first])
      expect(nodes.map((node) => node.data)).toEqual([
        { count: 2 },
        { passed: 42 },
        { count: 1, removed: true },
      ])
      expect(emitted.find((node) => node.uuid === second)).toMatchObject({
        type: "state",
        kind: "review",
        uuid: second,
        v: 3,
      })
      expect(session.messages).toEqual([])
      expect(await session.branch()).toEqual([])
    } finally {
      await session.close()
    }
  })

  test("state values are snapshots rather than mutable references", async () => {
    const session = await Session.load()
    try {
      const value = { nested: { count: 1 } }
      const pending = session.setState("value", value)
      value.nested.count = 2
      await pending
      const read = session.getState("value")!
      ;(read.nested as { count: number }).count = 3
      expect(session.getState("value")).toEqual({ nested: { count: 1 } })
    } finally {
      await session.close()
    }
  })

  test("checkout restores branch-relative values, including interleaved branches", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "base" })
      await session.setState("review", { count: 0 })
      const base = session.head!
      await session.setState("review", { count: 1 })
      const left = session.head!
      await session.checkout(base)
      expect(session.getState("review")).toEqual({ count: 0 })
      await session.setState("review", { count: 2 })
      const right = session.head!
      await session.checkout(left)
      expect(session.getState("review")).toEqual({ count: 1 })
      await session.setState("left-only", { enabled: true })
      await session.checkout(right)
      expect(session.getState("review")).toEqual({ count: 2 })
      expect(session.getState("left-only")).toBeUndefined()
    } finally {
      await session.close()
    }
  })

  test("checkpoint is the state before the tail, not the latest state at compaction", async () => {
    const session = await Session.load()
    try {
      await session.start({ cwd: "/before", modelId: "before" })
      const originalSettings = (
        await session.nodes({
          filter: (node) => node.type === "state" && node.kind === "session-settings",
        })
      )[0]!
      const baseline = await session.setState("review", { count: 0 })
      const boundary = await session.add(u("summarized"))
      const keptFirst = await session.add({ role: "assistant", content: "kept first" })
      const inTail = await session.setState("review", { count: 1 })
      await session.update({ cwd: "/after", modelId: "after" })
      const keptSecond = await session.add({ role: "assistant", content: "kept second" })
      const trailing = await session.setState("review", { count: 2 })
      const before = states(await session.nodes({ scope: "full" })).map((node) => node.uuid)
      const id = await session.compact({ to: boundary, summary: summary() })
      const compact = (await session.nodes({ filter: (node) => node.uuid === id }))[0]!
      if (compact.type !== "compact") throw new Error("expected compact")
      expect(compact.tail).toBe(2)
      expect(compact.state?.map((node) => node.uuid)).toEqual([originalSettings.uuid, baseline])
      expect(compact.state?.find((node) => node.kind === "review")?.data).toEqual({ count: 0 })
      expect(compact.state?.every((node) => !("settings" in node))).toBe(true)
      expect(session.getState("review")).toEqual({ count: 2 })
      expect(session.settings.modelId).toBe("after")
      expect((await session.node(keptFirst))?.settings).toMatchObject({
        cwd: "/before",
        modelId: "before",
      })
      expect((await session.node(keptSecond))?.settings).toMatchObject({
        cwd: "/after",
        modelId: "after",
      })
      expect(
        states(await session.nodes())
          .filter((node) => node.kind === "review")
          .map((node) => node.uuid)
      ).toEqual([trailing, inTail, baseline])
      const timeline = await session.nodes({ timeline: true })
      expect(
        states(timeline)
          .filter((node) => node.kind === "review")
          .map((node) => node.uuid)
      ).toEqual([trailing, inTail])
      expect(timeline.every((node) => !("timeline" in node))).toBe(true)
      expect(states(await session.nodes({ scope: "full" })).map((node) => node.uuid)).toEqual(
        before
      )
      expect(session.root?.uuid).toBe(id)
      expect(session.messages.map((message) => message.content)).toEqual([
        "summary",
        "kept first",
        "kept second",
      ])
    } finally {
      await session.close()
    }
  })

  test("older state in the gap before the tail cannot override a newer checkpoint", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "initial" })
      await session.add(u("old"))
      await session.setState("review", { count: 0 })
      const latest = await session.setState("review", { count: 1 })
      await session.update({ modelId: "middle" })
      await session.update({ modelId: "latest" })
      const kept = await session.add(u("kept"))
      await session.compact({ tail: 1, summary: summary() })
      expect(session.getState("review")).toEqual({ count: 1 })
      expect(session.settings.modelId).toBe("latest")
      expect((await session.node(kept))?.settings.modelId).toBe("latest")
      expect(
        states(await session.nodes())
          .filter((node) => node.kind === "review")
          .map((node) => node.uuid)
      ).toEqual([latest])
    } finally {
      await session.close()
    }
  })

  test("zero-tail compaction checkpoints the latest value once per kind in chronological order", async () => {
    const session = await Session.load()
    try {
      await session.setState("a", { count: 0 })
      const b = await session.setState("b", { count: 0 })
      const a = await session.setState("a", { count: 1 })
      await session.add(u("summarized"))
      const compactId = await session.compact({ tail: 0, summary: summary() })
      const compact = (await session.nodes({ filter: (node) => node.uuid === compactId }))[0]!
      if (compact.type !== "compact") throw new Error("expected compact")
      expect(
        compact.state?.filter((node) => node.kind !== "session-settings").map((node) => node.uuid)
      ).toEqual([b, a])
      expect(session.getState("a")).toEqual({ count: 1 })
      expect(session.getState("b")).toEqual({ count: 0 })
      expect(states(await session.nodes()).filter((node) => node.kind === "a")).toHaveLength(1)
    } finally {
      await session.close()
    }
  })

  test("repeated compactions carry unchanged kinds and the latest tail updates", async () => {
    const session = await Session.load()
    try {
      await session.start({ cwd: "/workspace", modelId: "test" })
      const untouched = await session.setState("untouched", { value: 42 })
      await session.setState("review", { count: 0 })
      await session.add(u("first"))
      const first = await session.compact({ tail: 0, summary: summary("first summary") })
      const updated = await session.setState("review", { count: 1 })
      const kept = await session.add(u("kept"))
      const second = await session.compact({ tail: 1, summary: summary("second summary") })
      expect(session.getState("review")).toEqual({ count: 1 })
      expect(session.getState("untouched")).toEqual({ value: 42 })
      expect((await session.node(kept))?.settings.cwd).toBe("/workspace")
      const compactNode = (await session.nodes({ filter: (node) => node.uuid === second }))[0]!
      if (compactNode.type !== "compact") throw new Error("expected compact")
      expect(
        compactNode.state
          ?.filter((node) => node.kind !== "session-settings")
          .map((node) => node.uuid)
      ).toEqual([untouched, updated])
      expect(
        compactNode.state?.every((node) => !("timeline" in node) && !("settings" in node))
      ).toBe(true)
      const active = await session.nodes()
      expect(active.every((node) => !("timeline" in node))).toBe(true)
      expect(states(active)).toHaveLength(3)
      expect(states(await session.nodes({ timeline: true }))).toEqual([])
      await session.checkout(first)
      expect(session.getState("review")).toEqual({ count: 0 })
      await session.setState("review", { count: 99 })
      await session.compact({ tail: 0, summary: summary("other branch") })
      expect(session.getState("review")).toEqual({ count: 99 })
      await session.checkout(second)
      expect(session.getState("review")).toEqual({ count: 1 })
    } finally {
      await session.close()
    }
  })

  test("retaining the previous summary keeps its pre-tail baseline, not a later tail value", async () => {
    const session = await Session.load()
    try {
      await session.start({ modelId: "before" })
      await session.add(u("old"))
      const first = await session.add({ role: "assistant", content: "first" })
      await session.update({ modelId: "after" })
      const second = await session.add({ role: "assistant", content: "second" })
      await session.compact({ tail: 2, summary: summary("one") })
      await session.compact({ tail: session.messages.length, summary: summary("two") })
      expect((await session.node(first))?.settings.modelId).toBe("before")
      expect((await session.node(second))?.settings.modelId).toBe("after")
      expect(session.settings.modelId).toBe("after")
      expect(session.messages.map((message) => message.content)).toEqual(["two", "first", "second"])
    } finally {
      await session.close()
    }
  })

  test("settings updates remain full snapshots and retain their existing events", async () => {
    const session = await Session.load()
    const model: string[] = []
    const cwd: string[] = []
    session.on("model", ({ model: value }) => {
      model.push(value)
    })
    session.on("cwd", ({ cwd: value }) => {
      cwd.push(value)
    })
    try {
      await session.start({ cwd: "/workspace", modelId: "first", reasoning: "low" })
      await session.update({ modelId: "second" })
      expect(session.getState("session-settings")).toMatchObject({
        cwd: "/workspace",
        modelId: "second",
        reasoning: "low",
        sessionId: session.id,
      })
      expect(model).toEqual(["first", "second"])
      expect(cwd).toEqual(["/workspace"])
      const head = session.head
      await session.update({ modelId: "second" })
      expect(session.head).toBe(head)
    } finally {
      await session.close()
    }
  })

  test("state survives JSONL reload and compaction without following checkpoint parents", async () => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-state-checkpoint-"))
    const path = join(dir, "session.jsonl")
    const session = await Session.load({ path })
    try {
      await session.start({ cwd: dir, modelId: "before" })
      const stateId = await session.setState("review", { count: 42 })
      const boundary = await session.add(u("summarized"))
      const kept = await session.add(u("kept"))
      await session.update({ modelId: "after" })
      await session.compact({ to: boundary, summary: summary() })
      await session.close()
      const raw = (await readFile(path, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as SessionNode)
      class BoundedStore extends MemoryStore {
        override async get(id: string) {
          if (id === stateId) throw new Error("checkpoint parent history must not be fetched")
          return super.get(id)
        }
      }
      const restored = await Session.load({ store: new BoundedStore(raw) })
      const disk = await Session.load({ path })
      try {
        expect(restored.id).toBe(session.id)
        expect(restored.getState("review")).toEqual({ count: 42 })
        expect(restored.settings.modelId).toBe("after")
        expect((await restored.node(kept))?.settings.modelId).toBe("before")
        expect(await restored.nodes()).toEqual(await disk.nodes())
        const active = await restored.nodes({
          filter: (node) => node.type === "state" && node.kind === "review",
        })
        expect(active.map((node) => node.uuid)).toEqual([stateId])
        expect(
          states(await disk.nodes({ scope: "full" })).filter((node) => node.kind === "review")
        ).toHaveLength(1)
      } finally {
        await restored.close()
        await disk.close()
      }
    } finally {
      await session.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  test.each([undefined, 1])(
    "migrates v%s legacy settings preserving identity and unrelated fields",
    async (v) => {
      const legacy = {
        type: "session-settings",
        uuid: "settings",
        parentUuid: "start",
        ts: 2,
        v,
        settings: { sessionId: "legacy-id", modelId: "old", version: 99 },
        extra: "kept",
      } as unknown as SessionNode
      const session = await Session.load({
        store: new MemoryStore([
          { type: "session-start", action: "new", uuid: "start", ts: 1 },
          legacy,
        ]),
      })
      try {
        expect(session.id).toBe("legacy-id")
        expect(session.getState("session-settings")).toEqual({
          sessionId: "legacy-id",
          modelId: "old",
        })
        expect((await session.nodes())[0]).toMatchObject({
          type: "state",
          kind: "session-settings",
          uuid: "settings",
          parentUuid: "start",
          ts: 2,
          v: 3,
          extra: "kept",
        })
        expect((await session.nodes())[0]).not.toHaveProperty("settings")
      } finally {
        await session.close()
      }
    }
  )

  test("legacy compactions do not recover state from summarized ancestry", async () => {
    class LegacyStore extends MemoryStore {
      override async get(id: string) {
        if (id === "settings") throw new Error("legacy settings must not be recovered")
        return super.get(id)
      }
    }
    const session = await Session.load({
      store: new LegacyStore([
        { type: "session-start", action: "new", uuid: "start", ts: 0 },
        {
          type: "state",
          uuid: "settings",
          parentUuid: "start",
          ts: 1,
          kind: "session-settings",
          data: { modelId: "old" },
        },
        { type: "message", uuid: "cutoff", parentUuid: "settings", ts: 2, message: u("old") },
        {
          type: "compact",
          uuid: "compact",
          parentUuid: "cutoff",
          ts: 3,
          tail: 0,
          trigger: "manual",
          summary: summary(),
        },
      ]),
    })
    try {
      expect(session.getState("session-settings")).toBeUndefined()
      expect(session.settings.modelId).toBeUndefined()
      const compact = (await session.nodes())[0]!
      expect(compact).not.toHaveProperty("state")
    } finally {
      await session.close()
    }
  })

  test("nested checkpoint state migrates by its own version even in a current compact", async () => {
    const nested = {
      type: "session-settings",
      uuid: "settings",
      parentUuid: "unread",
      ts: 1,
      v: 1,
      settings: { modelId: "nested", version: 4 },
    } as unknown as SessionNode<"state">
    const session = await Session.load({
      store: new MemoryStore([
        { type: "message", uuid: "cutoff", ts: 0, message: u("old") },
        {
          type: "compact",
          uuid: "compact",
          parentUuid: "cutoff",
          ts: 2,
          v: 3,
          trigger: "manual",
          tail: 0,
          state: [nested],
          summary: summary(),
        },
      ]),
    })
    try {
      expect(session.getState("session-settings")).toEqual({ modelId: "nested" })
      expect((await session.nodes({ filter: (node) => node.type === "state" }))[0]).toMatchObject({
        uuid: "settings",
        type: "state",
        kind: "session-settings",
        v: 3,
        data: { modelId: "nested" },
      })
      expect(
        await session.nodes({ scope: "full", filter: (node) => node.type === "state" })
      ).toEqual([])
    } finally {
      await session.close()
    }
  })

  test("closed sessions reject state writes", async () => {
    const session = await Session.load()
    await session.close()
    await expect(session.setState("review", { count: 1 })).rejects.toThrow("closed")
  })
})
