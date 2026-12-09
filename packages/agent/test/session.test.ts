// oxlint-disable unicorn/no-await-expression-member
import type { Message } from "@zaly/ai"
import type { SessionEvents, SessionNode } from "../src/session/index.ts"

import { describe, expect, test, vi } from "vitest"
import { MemoryStore, Session } from "../src/session/index.ts"

const u = (text: string): Message<"user"> => ({ content: text, role: "user" })
const a = (text: string): Message<"assistant"> => ({ content: text, role: "assistant" })

/** Strip session-assigned `id` / `ts` so deep-equal comparisons against
 *  hand-built `u()` / `a()` messages work. Also strips
 *  `meta.modelId` since it's reconstructed from session-meta on read,
 *  not intrinsic to the message. Empty `meta` is removed entirely. */
function bare(msgs: readonly Message[]): Message[] {
  return msgs.map((m) => {
    const { id: _id, ts: _ts, ...rest } = m
    if (rest.role === "assistant" && rest.meta) {
      const { modelId: _mid, ...metaRest } = rest.meta
      if (Object.keys(metaRest).length === 0) {
        const { meta: _drop, ...noMeta } = rest
        return noMeta as Message
      }
      return { ...rest, meta: metaRest } as Message
    }
    return rest as Message
  })
}

const newSession = async (): Promise<Session<MemoryStore>> =>
  await Session.load({ store: new MemoryStore() })

async function startedSession(init?: Message[]): Promise<Session<MemoryStore>> {
  const s = await newSession()
  await s.start()
  for (const m of init ?? []) await s.add(m)
  return s
}

const stubSummary: Message<"system"> = { content: "(test summary)", role: "system" }

async function compactStub(
  s: Session,
  opts: Partial<Parameters<Session["compact"]>[0]> = {}
): Promise<string> {
  return s.compact({ summary: stubSummary, tail: 0, ...opts })
}

/** Materialize oldest-first for chronological assertions; the public search is newest-first. */
async function allNodes(s: Session): Promise<SessionNode[]> {
  return [...(await s.nodes({ scope: "full" }))].toReversed()
}

describe("Session — basics", () => {
  test("constructor leaves the session unstarted (empty store, no head)", async () => {
    const s = await newSession()
    expect(s.messages).toEqual([])
    expect(s.head).toBeUndefined()
  })

  test("start() commits a session-start node on a fresh session", async () => {
    const s = await newSession()
    await s.start()
    expect(s.head).toBeDefined()
    const nodes = await allNodes(s)
    expect(nodes[0].type).toBe("session-start")
    expect(nodes[0].parentUuid).toBeUndefined()
  })

  test("start({ modelId, prompt }) records the meta on the snapshot", async () => {
    const s = await newSession()
    await s.start({ modelId: "openai/gpt-4o" })
    expect(s.settings.modelId).toBe("openai/gpt-4o")
    // session-start is the root marker; the meta lives on a session-meta
    // node committed right after by update().
    const nodes = await allNodes(s)
    expect(nodes[0].type).toBe("session-start")
    expect(nodes[1].type).toBe("state")
    if (nodes[1].type !== "state") throw new Error("expected settings state")
    expect(nodes[1].kind).toBe("session-settings")
    expect(nodes[1].data.modelId).toBe("openai/gpt-4o")
  })

  test("start() on an already-started session is idempotent (no extra marker)", async () => {
    // Autostart fires at most once per Session instance — subsequent
    // start() calls only update settings. A resume marker requires a new
    // Session instance against a non-empty store.
    const s = await newSession()
    await s.start({ modelId: "first" })
    const before = (await allNodes(s)).length
    await s.start({ modelId: "second" })
    expect(s.settings.modelId).toBe("second")
    // Only the settings change landed — no additional start marker.
    const after = (await allNodes(s)).length
    expect(after - before).toBe(1)
    const nodes = await allNodes(s)
    expect(nodes.filter((n) => n.type === "session-start")).toHaveLength(1)
  })

  test("messages added in order with intact parent chain", async () => {
    const s = await startedSession()
    const u1 = await s.add(u("hi"))
    const u2 = await s.add(a("hello"))
    expect(s.head).toBe(u2)
    expect(bare(s.messages)).toEqual([u("hi"), a("hello")])
    // Walk parentUuid backward from u2 — must reach u1, then continue
    // back through any auto-snapshot session-meta nodes to the
    // session-start. Doesn't matter exactly which markers appear, just
    // that the chain is unbroken and ordered.
    const nodes = await allNodes(s)
    const byUuid = new Map(nodes.map((n) => [n.uuid, n]))
    const visited: SessionNode[] = []
    let cursor: string | undefined = u2
    while (cursor) {
      const node: SessionNode | undefined = byUuid.get(cursor)
      if (!node) break
      visited.push(node)
      cursor = node.parentUuid
    }
    const messageUuids = visited.filter((n) => n.type === "message").map((n) => n.uuid)
    expect(messageUuids).toEqual([u2, u1]) // newest-first via walk
    expect(visited.at(-1)?.type).toBe("session-start") // root reached
  })

  test("emits one node event per message in order", async () => {
    const s = await startedSession()
    const seen: string[] = []
    s.on("node", (e) => {
      if (e.node.type === "message") seen.push((e.node.message as { content: string }).content)
    })
    await s.add(u("a"))
    await s.add(u("b"))
    await s.add(u("c"))
    expect(seen).toEqual(["a", "b", "c"])
  })
})

describe("Session — meta snapshots", () => {
  test("update() merges into cumulative meta", async () => {
    const s = await startedSession()
    await s.update({ modelId: "openai/gpt-4o" })
    expect(s.settings.modelId).toBe("openai/gpt-4o")
    await s.update({ reasoning: "xhigh" })
    expect(s.settings).toMatchObject({ modelId: "openai/gpt-4o", reasoning: "xhigh" })
  })

  test("update() with no real change is a no-op (no new node)", async () => {
    const s = await startedSession()
    await s.update({ modelId: "openai/gpt-4o" })
    const before = (await allNodes(s)).length
    await s.update({ modelId: "openai/gpt-4o" }) // same value
    expect((await allNodes(s)).length).toBe(before)
    await s.update({}) // empty
    expect((await allNodes(s)).length).toBe(before)
  })

  test("session.cwd updates when an incoming meta carries a new cwd", async () => {
    const s = await newSession()
    await s.start({ modelId: "x" })
    const initialCwd = s.settings.cwd
    await s.update({ cwd: "/new/path" })
    expect(s.settings.cwd).toBe("/new/path")
    expect(s.settings.cwd).not.toBe(initialCwd)
    expect(s.settings.cwd).toBe("/new/path")
  })

  test("emits 'cwd' event when cwd changes", async () => {
    const s = await startedSession()
    let captured: string | undefined
    s.on("cwd", (e) => {
      captured = e.cwd
    })
    await s.update({ cwd: "/elsewhere" })
    expect(captured).toBe("/elsewhere")
  })
})

describe("Session — compact", () => {
  test("compact with tail:0 reduces active chain to just the summary", async () => {
    const s = await startedSession([u("old"), a("older")])
    expect(s.messages).toHaveLength(2)
    await compactStub(s, { preTokens: 12_000, trigger: "auto" })
    expect(bare(s.messages)).toEqual([stubSummary])
    await s.add(u("fresh"))
    expect(bare(s.messages)).toEqual([stubSummary, u("fresh")])
  })

  test("compact with tail:N keeps the last N messages verbatim before the summary", async () => {
    const s = await startedSession()
    await s.add(u("u1"))
    await s.add(a("a1"))
    await s.add(u("u2"))
    await s.add(a("a2"))
    await s.add(u("u3"))
    await compactStub(s, { tail: 3 })
    expect(bare(s.messages)).toEqual([stubSummary, u("u2"), a("a2"), u("u3")])
  })

  test("compact with tail larger than available keeps everything available", async () => {
    const s = await startedSession([u("u1"), a("a1")])
    await compactStub(s, { tail: 100 })
    expect(bare(s.messages)).toEqual([stubSummary, u("u1"), a("a1")])
  })

  test("compact node carries summary + tail + trigger metadata", async () => {
    const s = await startedSession([u("hi")])
    const compactId = await compactStub(s, {
      durationMs: 87,
      preTokens: 9000,
      tail: 1,
      trigger: "manual",
    })
    const nodes = await allNodes(s)
    const node = nodes.find((n) => n.uuid === compactId)
    expect(node?.type).toBe("compact")
    if (node?.type !== "compact") throw new Error("expected compact node")
    expect(node.preTokens).toBe(9000)
    expect(node.durationMs).toBe(87)
    expect(node.trigger).toBe("manual")
    expect(node.tail).toBe(1)
    expect(node.summary).toEqual(stubSummary)
  })

  test("a second compact's tail walk stops at the earlier compact node", async () => {
    const s = await startedSession()
    await s.add(u("ancient1"))
    await s.add(u("ancient2"))
    await compactStub(s, { tail: 0 }) // compact A
    await s.add(u("middle1"))
    await s.add(u("middle2"))
    await compactStub(s, { tail: 5 }) // compact B with generous tail budget
    // The inner walk for B's tail must NOT cross compact A.
    expect(bare(s.messages)).toEqual([stubSummary, u("middle1"), u("middle2")])
  })

  test("post-compact messages are appended after summary + kept tail", async () => {
    const s = await startedSession()
    await s.add(u("u1"))
    await s.add(a("a1"))
    await compactStub(s, { tail: 2 })
    await s.add(u("post1"))
    await s.add(a("post2"))
    expect(bare(s.messages)).toEqual([stubSummary, u("u1"), a("a1"), u("post1"), a("post2")])
  })

  test("emits 'compact' event with the full compact node", async () => {
    const s = await startedSession([u("hi")])
    let captured: SessionEvents["compact"] | undefined
    s.on("compact", (e) => {
      captured = e
    })
    await compactStub(s, { tail: 1 })
    expect(captured?.node.type).toBe("compact")
    expect(captured?.node.summary).toEqual(stubSummary)
    expect(captured?.node.tail).toBe(1)
  })

  test("checkpoints session settings inside the compact without adding a state entry", async () => {
    const s = await startedSession()
    await s.update({ modelId: "openai/gpt-4o" })
    await s.add(u("hi"))
    await compactStub(s, { tail: 0 })
    const nodes = await allNodes(s)
    const last = nodes.at(-1)
    expect(last?.type).toBe("compact")
    if (last?.type !== "compact") throw new Error("expected compact checkpoint")
    expect(last.state?.find((node) => node.kind === "session-settings")?.data.modelId).toBe(
      "openai/gpt-4o"
    )
  })
})

describe("Session — summary boundaries", () => {
  test("message IDs identify the same nodes before and after reload", async () => {
    const s = await startedSession()
    const id = await s.add({ ...u("message"), id: "supplied-id", ts: 123 })
    expect(id).toBe("supplied-id")
    expect(s.messages[0]).toMatchObject({ id, ts: 123 })
    expect(await s.node(id)).toMatchObject({ uuid: id, message: { id, ts: 123 } })
    const loaded = await Session.load({ store: new MemoryStore(await allNodes(s)) })
    expect(loaded.messages[0]).toMatchObject({ id, ts: 123 })
  })

  test("retains all messages appended after the summarized boundary", async () => {
    const s = await startedSession([u("old"), a("summarized"), u("kept")])
    const from = s.messages[0].id!
    const to = s.messages[1].id!
    await s.add(a("arrived during summary"))
    await s.update({ modelId: "changed" })
    await s.add(u("also new"))
    const head = s.head
    let event: SessionEvents["compact"] | undefined
    s.on("compact", (e) => {
      event = e
    })
    const id = await s.compact({ from, to, summary: stubSummary })
    expect(bare(s.messages)).toEqual([
      stubSummary,
      u("kept"),
      a("arrived during summary"),
      u("also new"),
    ])
    expect(event?.node).toMatchObject({ uuid: id, parentUuid: head, from, to, tail: 3 })
    const loaded = await Session.load({ store: new MemoryStore(await allNodes(s)) })
    expect(bare(loaded.messages)).toEqual(bare(s.messages))
  })

  test("a boundary at the current head keeps no older messages", async () => {
    const s = await startedSession([u("old")])
    const to = s.messages[0].id!
    await s.compact({ to, summary: stubSummary })
    expect(bare(s.messages)).toEqual([stubSummary])
  })

  test("rejects missing and inactive boundaries without changing the session", async () => {
    const s = await startedSession([u("old"), a("branch")])
    const to = s.messages[1].id!
    await s.checkout(s.messages[0].id!)
    const head = s.head
    await expect(s.compact({ to, summary: stubSummary })).rejects.toThrow(/active history/)
    await expect(s.compact({ to: "missing", summary: stubSummary })).rejects.toThrow(
      /active history/
    )
    expect(s.head).toBe(head)
    await s.add(u("after rejection"))
    expect(bare(s.messages)).toEqual([u("old"), u("after rejection")])
  })

  test("rejects a snapshot superseded by another compaction even if its boundary survives", async () => {
    const s = await startedSession([u("old"), a("boundary"), u("kept")])
    const from = s.messages[0].id!
    const to = s.messages[1].id!
    await compactStub(s, { tail: 2 })
    await expect(s.compact({ from, to, summary: stubSummary })).rejects.toThrow(/active history/)
    expect(bare(s.messages)).toEqual([stubSummary, a("boundary"), u("kept")])
  })

  test("can summarize the preceding summary while preserving its kept tail", async () => {
    const s = await startedSession([u("old"), a("kept")])
    await compactStub(s, { tail: 1 })
    const to = s.messages[0].id!
    const summary: Message<"system"> = { role: "system", content: "updated summary" }
    await s.compact({ from: to, to, summary })
    expect(bare(s.messages)).toEqual([summary, a("kept")])
  })

  test("nested boundaries keep prior tail messages without resurrecting summarized content", async () => {
    const s = await startedSession([
      u("old"),
      a("first boundary"),
      u("second boundary"),
      a("kept"),
      u("also kept"),
    ])
    const first = s.messages[1].id!
    const second = s.messages[2].id!
    await s.compact({ to: first, summary: stubSummary })
    await s.compact({ to: second, summary: stubSummary })
    await s.compact({ to: s.messages[0].id!, summary: stubSummary })
    expect(bare(s.messages)).toEqual([stubSummary, a("kept"), u("also kept")])
    const loaded = await Session.load({ store: new MemoryStore(await allNodes(s)) })
    expect(bare(loaded.messages)).toEqual(bare(s.messages))
  })

  test("serializes compaction with messages and settings queued during persistence", async () => {
    const store = new MemoryStore()
    const s = await Session.load({ store })
    await s.start()
    const to = await s.add(u("old"))
    await s.add(a("kept"))
    const writing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const write = store.write.bind(store)
    vi.spyOn(store, "write").mockImplementation(async (node) => {
      if (node.type === "compact") {
        writing.resolve()
        await release.promise
      }
      await write(node)
    })
    const compact = s.compact({ to, summary: stubSummary })
    await writing.promise
    const added = s.add(u("queued"))
    const settings = s.update({ modelId: "new-model" })
    release.resolve()
    await Promise.all([compact, added, settings])
    expect(bare(s.messages)).toEqual([stubSummary, a("kept"), u("queued")])
    expect(s.settings.modelId).toBe("new-model")
    const loaded = await Session.load({ store })
    expect(bare(loaded.messages)).toEqual(bare(s.messages))
    expect(loaded.settings.modelId).toBe("new-model")
  })

  test("an aborted queued compaction does not write a summary", async () => {
    const store = new MemoryStore()
    const s = await Session.load({ store })
    const to = await s.add(u("old"))
    const writing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const write = store.write.bind(store)
    vi.spyOn(store, "write").mockImplementation(async (node) => {
      if (node.type === "message") {
        writing.resolve()
        await release.promise
      }
      await write(node)
    })
    const added = s.add(a("new"))
    await writing.promise
    const controller = new AbortController()
    const compact = s
      .compact({ to, summary: stubSummary, signal: controller.signal })
      .catch((error: unknown) => error)
    controller.abort()
    release.resolve()
    await added
    expect(await compact).toHaveProperty("name", "AbortError")
    expect(bare(s.messages)).toEqual([u("old"), a("new")])
    expect((await allNodes(s)).some((node) => node.type === "compact")).toBe(false)
  })

  test("serializes concurrent appends, including lazy session startup", async () => {
    const s = await newSession()
    await Promise.all([s.add(u("one")), s.add(a("two")), s.add(u("three"))])
    const loaded = await Session.load({ store: new MemoryStore(await allNodes(s)) })
    expect(bare(loaded.messages)).toEqual([u("one"), a("two"), u("three")])
  })
})

describe("Session — history", () => {
  test("returns empty when there's nothing past the active chain", async () => {
    const s = await startedSession([u("hi"), a("hello")])
    expect(bare(await s.branch())).toEqual([u("hi"), a("hello")])
  })

  test("returns pre-compact messages, chronological", async () => {
    const s = await startedSession()
    await s.add(u("old1"))
    await s.add(a("old2"))
    await compactStub(s)
    await s.add(u("fresh"))
    expect(bare(s.messages)).toEqual([stubSummary, u("fresh")])
    expect(bare(await s.branch())).toEqual([u("old1"), a("old2"), u("fresh")])
  })

  test("walks past multiple compacts and returns everything before active", async () => {
    const s = await startedSession()
    await s.add(u("a1"))
    await compactStub(s)
    await s.add(u("a2"))
    await compactStub(s)
    await s.add(u("a3"))
    expect(bare(s.messages)).toEqual([stubSummary, u("a3")])
    expect(bare(await s.branch())).toEqual([u("a1"), u("a2"), u("a3")])
  })

  test("limit truncates from the front (oldest)", async () => {
    const s = await startedSession()
    await s.add(u("oldest"))
    await s.add(u("middle"))
    await s.add(u("newest"))
    await compactStub(s)
    await s.add(u("active"))
    expect(bare(await s.branch(3))).toEqual([u("middle"), u("newest"), u("active")])
    expect(bare(await s.branch(1))).toEqual([u("active")])
  })

  test("when active is just the summary (tail:0), history walks past compact", async () => {
    const s = await startedSession()
    await s.add(u("a"))
    await s.add(u("b"))
    await compactStub(s)
    expect(bare(s.messages)).toEqual([stubSummary])
    expect(bare(await s.branch())).toEqual([u("a"), u("b")])
  })
})

describe("Session — session-resume markers", () => {
  test("session-resume is not a chain boundary — messages flow through", async () => {
    const s = await newSession()
    await s.start()
    await s.add(u("first"))
    await s.start() // simulate first reopen
    await s.add(u("second"))
    await s.start() // simulate second reopen
    await s.add(u("third"))
    expect(bare(s.messages)).toEqual([u("first"), u("second"), u("third")])
  })

  test("messages still works when head sits on a session-resume", async () => {
    const s = await newSession()
    await s.start()
    await s.add(u("before-reopen"))
    await s.start() // head now on the resume marker
    expect(bare(s.messages)).toEqual([u("before-reopen")])
  })

  test("compact still acts as a boundary after a resume", async () => {
    const s = await newSession()
    await s.start()
    await s.add(u("pre-compact"))
    await compactStub(s)
    await s.start() // resume after compact
    await s.add(u("post-compact"))
    expect(bare(s.messages)).toEqual([stubSummary, u("post-compact")])
    expect(bare(await s.branch())).toEqual([u("pre-compact"), u("post-compact")])
  })
})

function tmpPath(name: string): string {
  return `${process.env.TMPDIR ?? "/tmp"}/zaly-session-${Date.now()}-${Math.random().toString(36).slice(2)}-${name}.jsonl`
}

describe("Session — fork", () => {
  test("copies the selected history with its compaction intact and adopts destination settings", async () => {
    const source = await startedSession()
    const old = await source.add(u("summarized"))
    const kept = await source.add(a("kept"))
    const head = await compactStub(source, { from: old, to: old })
    await source.add(u("not in the fork"))
    const file = tmpPath("fork")
    const target = await Session.load({ defaults: { workspace: "/destination" }, path: file })
    const id = target.id
    let events = 0
    target.on("node", () => {
      events++
    })
    try {
      await source.fork(target, { head })
      expect(events).toBe(0)
      expect(target.started).toBe(false)
      expect(bare(target.messages)).toEqual([stubSummary, a("kept")])
      const [settings, ...copied] = await target.nodes({ scope: "branch" })
      expect(settings).toMatchObject({
        parentUuid: head,
        data: { sessionId: id, workspace: "/destination" },
      })
      expect(copied).toEqual(await source.nodes({ head, scope: "branch" }))
      await target.close()

      const reopened = await Session.load({ path: file })
      try {
        expect(reopened.id).toBe(id)
        expect(bare(reopened.messages)).toEqual([stubSummary, a("kept")])
        await reopened.checkout(kept)
        expect(reopened.id).toBe(id)
        expect(bare(reopened.messages)).toEqual([u("summarized"), a("kept")])
      } finally {
        await reopened.close()
      }
    } finally {
      await source.close()
      await target.close()
      await (await import("node:fs/promises")).rm(file, { force: true })
    }
  })

  test("rejects unknown heads and nonempty destinations without writing", async () => {
    const source = await startedSession([u("source")])
    const target = await newSession()
    try {
      await expect(source.fork(target, { head: "missing" })).rejects.toThrow(
        "Session node not found"
      )
      expect(target.root).toBeUndefined()
      await target.add(u("destination"))
      const head = target.head
      await expect(source.fork(target)).rejects.toThrow("Fork target must be empty")
      expect(target.head).toBe(head)
    } finally {
      await source.close()
      await target.close()
    }
  })
})

describe("Session — JSONL persistence", () => {
  test("writes one record per node and round-trips via load", async () => {
    const file = tmpPath("roundtrip")
    const s = await Session.load({ path: file })
    await s.start({ modelId: "openai/gpt-4o", reasoning: "high" })
    await s.add(u("hi"))
    await s.update({ modelId: "openai/gpt-4o", reasoning: "xhigh" })
    await s.add({ ...a("hello"), meta: { usage: { input: 5, output: 2 } } })
    await s.add(u("again"))
    await s.close()

    const loaded = await Session.load({ path: file })
    expect(loaded.head).toBe(s.head)
    expect(bare([...loaded.messages])).toEqual(bare([...s.messages]))
    expect(loaded.settings.modelId).toBe("openai/gpt-4o")
    expect(loaded.settings.reasoning).toBe("xhigh")
    await loaded.close()
  })

  test("compact + post-compact messages survive round-trip with summary + tail", async () => {
    const file = tmpPath("compact")
    const s = await Session.load({ path: file })
    await s.start()
    await s.add(u("old1"))
    await s.add(a("old2"))
    await s.compact({ preTokens: 50, summary: stubSummary, tail: 1, trigger: "auto" })
    await s.add(u("fresh"))
    await s.close()

    const loaded = await Session.load({ path: file })
    expect(bare([...loaded.messages])).toEqual([stubSummary, a("old2"), u("fresh")])
    await loaded.close()
  })

  test("explicit summary boundaries and their recalculated tail survive JSONL reload", async () => {
    const file = tmpPath("boundary")
    const s = await Session.load({ path: file })
    const to = await s.add(u("summarized"))
    await s.add(a("arrived later"))
    await s.compact({ from: to, to, summary: stubSummary })
    await s.close()
    const loaded = await Session.load({ path: file })
    expect(bare(loaded.messages)).toEqual([stubSummary, a("arrived later")])
    const compact = (await allNodes(loaded)).find((node) => node.type === "compact")
    expect(compact).toMatchObject({ from: to, to, tail: 1 })
    await loaded.close()
  })

  test("load picks the latest record as head by default", async () => {
    const file = tmpPath("latest")
    const s = await Session.load({ path: file })
    await s.start()
    await s.add(u("a"))
    await s.add(u("b"))
    const lastHead = s.head
    await s.close()

    const loaded = await Session.load({ path: file })
    expect(loaded.head).toBe(lastHead)
    await loaded.close()
  })

  test("load tolerates a truncated last line (crash mid-write)", async () => {
    const file = tmpPath("truncated")
    const s = await Session.load({ path: file })
    await s.start()
    await s.add(u("ok"))
    await s.close()

    // Append a partial JSON line — what a crash mid-write would leave.
    const fs = await import("node:fs/promises")
    await fs.appendFile(file, '{"type":"message","message"', "utf8")

    const loaded = await Session.load({ path: file })
    expect(bare([...loaded.messages])).toEqual([u("ok")])
    await loaded.add(u("next"))
    await loaded.close()
    const resumed = await Session.load({ path: file })
    expect(bare(resumed.messages)).toEqual([u("ok"), u("next")])
    await resumed.close()
  })

  test("preserves a complete final record when only its newline is missing", async () => {
    const file = tmpPath("missing-newline")
    const s = await Session.load({ path: file })
    await s.add(u("original"))
    await s.close()

    const fs = await import("node:fs/promises")
    const original = (await fs.readFile(file, "utf8")).slice(0, -1)
    await fs.writeFile(file, original)
    const loaded = await Session.load({ path: file })
    expect(bare(loaded.messages)).toEqual([u("original")])
    await loaded.add(u("next"))
    expect((await fs.readFile(file, "utf8")).startsWith(`${original}\n`)).toBe(true)
    await loaded.close()
    const resumed = await Session.load({ path: file })
    expect(bare(resumed.messages)).toEqual([u("original"), u("next")])
    await resumed.close()
  })

  test("concurrent appends from two loaded sessions preserve both branches", async () => {
    const file = tmpPath("concurrent-branches")
    const s = await Session.load({ path: file })
    const parentUuid = await s.add(u("original"))
    await s.close()
    const [left, right] = await Promise.all([
      Session.load({ path: file }),
      Session.load({ path: file }),
    ])
    const [leftId, rightId] = await Promise.all([left.add(u("left")), right.add(u("right"))])
    await Promise.all([left.close(), right.close()])

    const loaded = await Session.load({ path: file })
    const branches = (await allNodes(loaded)).filter(
      (node) =>
        node.type === "session-start" && node.action === "resume" && node.parentUuid === parentUuid
    )
    expect(branches).toHaveLength(2)
    await loaded.checkout(leftId)
    expect(bare(loaded.messages)).toEqual([u("original"), u("left")])
    await loaded.checkout(rightId)
    expect(bare(loaded.messages)).toEqual([u("original"), u("right")])
    await loaded.close()
  })
})

describe("Session — custom timeline entries", () => {
  test("auto-starts, advances the head, and emits a custom node without changing messages", async () => {
    const session = await newSession()
    const observed: SessionNode[] = []
    session.on("node", ({ node }) => {
      observed.push(node)
    })
    try {
      const entry = {
        kind: "build-report",
        data: { passed: 42, nested: { checks: ["lint", "test"] } },
      }
      const id = await session.addCustom(entry)
      expect(session.started).toBe(true)
      expect(session.head).toBe(id)
      expect(session.root).toMatchObject({ uuid: id, type: "custom", ...entry })
      expect(session.root?.ts).toBeTypeOf("number")
      expect(session.root?.parentUuid).toBeTypeOf("string")
      expect(observed.at(-1)).toBe(session.root)
      expect(session.messages).toEqual([])
      expect(await session.branch()).toEqual([])
    } finally {
      await session.close()
    }
  })

  test("serializes custom entries and messages through the same mutation queue", async () => {
    const session = await newSession()
    try {
      const [before, custom, after] = await Promise.all([
        session.add(u("before")),
        session.addCustom({ kind: "annotation", data: { text: "between messages" } }),
        session.add(a("after")),
      ])
      const nodes = await allNodes(session)
      expect(nodes.find((node) => node.uuid === custom)?.parentUuid).toBe(before)
      expect(nodes.find((node) => node.uuid === after)?.parentUuid).toBe(custom)
      expect(bare(session.messages)).toEqual([u("before"), a("after")])
    } finally {
      await session.close()
    }
  })

  test("custom nodes participate in branching but not conversation history", async () => {
    const session = await startedSession([u("root")])
    try {
      const root = session.head!
      const left = await session.addCustom({ kind: "report", data: { branch: "left" } })
      await session.add(a("left"))
      await session.checkout(root)
      const right = await session.addCustom({ kind: "report", data: { branch: "right" } })
      await session.add(a("right"))
      expect(bare(session.messages)).toEqual([u("root"), a("right")])
      await session.checkout(left)
      expect(session.head).toBe(left)
      expect(bare(session.messages)).toEqual([u("root")])
      const continued = await session.add(a("continued left"))
      const nodes = await allNodes(session)
      expect(nodes.find((node) => node.uuid === continued)?.parentUuid).toBe(left)
      expect(nodes.filter((node) => node.type === "custom").map((node) => node.uuid)).toEqual([
        left,
        right,
      ])
      expect(bare(await session.branch())).toEqual([u("root"), a("continued left")])
    } finally {
      await session.close()
    }
  })

  test("round-trips custom data through JSONL and resumes from a custom head", async () => {
    const file = tmpPath("custom-entry")
    const fs = await import("node:fs/promises")
    const data = { text: "héllo 😀", values: [1, true, "value"], nested: { path: "file.ts" } }
    try {
      const session = await Session.load({ path: file })
      await session.add(u("before"))
      const id = await session.addCustom({ kind: "custom-report", data })
      await session.close()
      const resumed = await Session.load({ path: file })
      try {
        expect(resumed.head).toBe(id)
        expect(bare(resumed.messages)).toEqual([u("before")])
        const node = (await allNodes(resumed)).find((candidate) => candidate.uuid === id)
        expect(node).toMatchObject({ type: "custom", kind: "custom-report", data })
        await resumed.add(a("after"))
        expect(bare(resumed.messages)).toEqual([u("before"), a("after")])
      } finally {
        await resumed.close()
      }
    } finally {
      await fs.rm(file, { force: true })
    }
  })

  test("compaction keeps conversation semantics and retains raw custom history", async () => {
    const store = new MemoryStore()
    const session = await Session.load({ store })
    await session.add(u("old"))
    const before = await session.addCustom({ kind: "report", data: { stage: "before" } })
    await session.add(a("kept"))
    await compactStub(session, { tail: 1 })
    const after = await session.addCustom({ kind: "report", data: { stage: "after" } })
    try {
      expect(bare(session.messages)).toEqual([stubSummary, a("kept")])
      const resumed = await Session.load({ store })
      try {
        expect(bare(resumed.messages)).toEqual([stubSummary, a("kept")])
        expect(
          (await allNodes(resumed))
            .filter((node) => node.type === "custom")
            .map((node) => node.uuid)
        ).toEqual([before, after])
        expect(bare(await resumed.branch())).toEqual([u("old"), a("kept")])
      } finally {
        await resumed.close()
      }
    } finally {
      await session.close()
    }
  })

  test("rejects custom appends after closing", async () => {
    const session = await newSession()
    await session.close()
    await expect(session.addCustom({ kind: "closed", data: {} })).rejects.toThrow(
      "Session is closed"
    )
    expect(session.root).toBeUndefined()
  })
})

describe("Session — versioned migrations", () => {
  test("normalizes legacy start and resume markers without rewriting the log", async () => {
    const file = tmpPath("start-migration")
    const fs = await import("node:fs/promises")
    const start = { type: "session-start", uuid: "start", ts: 1 }
    const message = {
      type: "message",
      uuid: "message",
      parentUuid: "start",
      ts: 2,
      message: u("hi"),
    }
    const resume = { type: "session-resume", uuid: "resume", parentUuid: "message", ts: 3, v: 2 }
    const original = `${[start, message, resume].map((node) => JSON.stringify(node)).join("\n")}\n`
    await fs.writeFile(file, original)
    const session = await Session.load({ path: file })
    try {
      expect(bare(session.messages)).toEqual([u("hi")])
      expect(
        await session.nodes({ scope: "full", filter: (node) => node.type === "session-start" })
      ).toEqual([
        { ...resume, type: "session-start", action: "resume", v: 3 },
        { ...start, action: "new", v: 3 },
      ])
      expect(await fs.readFile(file, "utf8")).toBe(original)
    } finally {
      await session.close()
      await fs.rm(file, { force: true })
    }
  })

  async function loadLegacy(message: Message, version?: number, compact = false, v?: number) {
    const settings = { modelId: "legacy", version }
    const nodes: SessionNode[] = [
      { type: "session-start", action: "new", uuid: "start", ts: 1 },
      {
        type: "session-settings",
        uuid: "settings",
        parentUuid: "start",
        ts: 2,
        settings,
      } as unknown as SessionNode,
      compact
        ? {
            type: "compact",
            uuid: "entry",
            parentUuid: "settings",
            ts: 3,
            trigger: "manual",
            tail: 0,
            summary: message as Message<"system">,
            v,
          }
        : { type: "message", uuid: "entry", parentUuid: "settings", ts: 3, message, v },
    ]
    return Session.load({ store: new MemoryStore(nodes) })
  }

  for (const version of [undefined, 1, 2, 3, 4, 99]) {
    test.each([
      { hidden: true, meta: { custom: "kept" }, expected: false },
      { hidden: false, meta: { custom: "kept" }, expected: true },
      { meta: { hidden: true, custom: "kept" }, expected: false },
      { meta: { hidden: false, custom: "kept" }, expected: true },
      { hidden: true, meta: { visible: true, custom: "kept" }, expected: true },
      { hidden: false, meta: { visible: false, custom: "kept" }, expected: false },
      { hidden: true, meta: { hidden: true, visible: true, custom: "kept" }, expected: true },
    ])(
      `unversioned nodes with legacy settings version ${version ?? "absent"} preserve visibility: %j`,
      async ({ expected, ...legacy }) => {
        const message = { role: "user" as const, content: "legacy", ...legacy }
        const session = await loadLegacy(message, version)
        try {
          expect(session.messages[0].meta).toMatchObject({ visible: expected, custom: "kept" })
          expect(session.messages[0]).not.toHaveProperty("hidden")
          expect(session.messages[0].meta).not.toHaveProperty("hidden")
          expect((await session.node("entry"))?.v).toBe(3)
          expect(session.settings).not.toHaveProperty("version")
        } finally {
          await session.close()
        }
      }
    )
  }

  test.each(["system", "user", "assistant", "tool"] as const)(
    "node-local migration supports %s messages",
    async (role) => {
      const message = {
        role,
        content: role === "tool" ? [] : "legacy",
        hidden: true,
      } as Message & { hidden: boolean }
      const session = await loadLegacy(message, 2)
      try {
        expect(session.messages[0].meta?.visible).toBe(false)
        expect(session.messages[0]).not.toHaveProperty("hidden")
      } finally {
        await session.close()
      }
    }
  )

  test.each([undefined, 1, 2, 3, 4, 99])(
    "migrates unversioned summaries regardless of settings version %s",
    async (version) => {
      const message = { role: "system" as const, content: "summary", hidden: true }
      const session = await loadLegacy(message, version, true)
      try {
        expect(session.messages[0].meta?.visible).toBe(false)
        expect(session.messages[0]).not.toHaveProperty("hidden")
        expect(session.messages[0].kind).toBe("compaction-summary")
      } finally {
        await session.close()
      }
    }
  )

  test.each([undefined, 1, 2, 3, 4, 99])(
    "infers legacy task kinds regardless of settings version %s",
    async (version) => {
      const session = await loadLegacy(
        { role: "system", content: [{ type: "meta", tag: "task", content: "done" }] },
        version
      )
      try {
        expect(session.messages[0].kind).toBe("task")
      } finally {
        await session.close()
      }
    }
  )

  test("does not replace explicit task metadata or fail on an empty system message", async () => {
    const tagged = await loadLegacy(
      {
        role: "system",
        content: [{ type: "meta", tag: "task", content: "done" }],
        meta: { kind: "custom" },
      },
      1
    )
    const empty = await loadLegacy({ role: "system", content: [] }, 1)
    try {
      expect(tagged.messages[0].kind).toBe("custom")
      expect(tagged.messages[0].meta).not.toHaveProperty("kind")
      expect(empty.messages[0].meta).toBeUndefined()
    } finally {
      await tagged.close()
      await empty.close()
    }
  })

  for (const version of [undefined, 1, 2, 3]) {
    test.each(["system", "user", "assistant", "tool"] as const)(
      `v${version ?? 0} lifts %s message kinds out of metadata`,
      async (role) => {
        const message = {
          role,
          content: role === "tool" ? [] : "legacy",
          meta: { kind: "report", visible: false, custom: { kept: true } },
        } as Message
        const session = await loadLegacy(message, version)
        try {
          expect(session.messages[0].kind).toBe("report")
          expect(session.messages[0].meta).toMatchObject({ visible: false, custom: { kept: true } })
          expect(session.messages[0].meta).not.toHaveProperty("kind")
        } finally {
          await session.close()
        }
      }
    )
  }

  test.each([undefined, 1, 2, 3])("lifts kinds from v%s compaction summaries", async (version) => {
    const session = await loadLegacy(
      { role: "system", content: "summary", meta: { kind: "compaction-summary", custom: "kept" } },
      version,
      true
    )
    try {
      expect(session.messages[0].kind).toBe("compaction-summary")
      expect(session.messages[0].meta).toEqual({ custom: "kept" })
    } finally {
      await session.close()
    }
  })

  test("v4 preserves explicit top-level kinds and removes the legacy discriminator", async () => {
    const session = await loadLegacy(
      {
        role: "system",
        kind: "explicit",
        content: "report",
        meta: { kind: "legacy", visible: false },
      },
      3
    )
    try {
      expect(session.messages[0].kind).toBe("explicit")
      expect(session.messages[0].meta).toEqual({ visible: false })
      await session.checkout("entry")
      expect(session.messages[0].kind).toBe("explicit")
    } finally {
      await session.close()
    }
  })

  test("v4 leaves unrelated non-string metadata intact", async () => {
    const session = await loadLegacy(
      { role: "user", content: "data", meta: { kind: { custom: true }, value: 42 } },
      3
    )
    try {
      expect(session.messages[0].kind).toBeUndefined()
      expect(session.messages[0].meta).toEqual({ kind: { custom: true }, value: 42 })
    } finally {
      await session.close()
    }
  })

  test("v3 JSONL messages migrate on reload and new writes persist top-level kinds", async () => {
    const file = tmpPath("kind-migration")
    const fs = await import("node:fs/promises")
    const nodes: SessionNode[] = [
      { type: "session-start", action: "new", uuid: "start", ts: 1 },
      {
        type: "session-settings",
        uuid: "settings",
        parentUuid: "start",
        ts: 2,
        settings: { modelId: "legacy" },
      } as unknown as SessionNode,
      {
        type: "message",
        uuid: "legacy",
        parentUuid: "settings",
        ts: 3,
        message: { role: "system", content: "old task", meta: { kind: "task", taskId: "task-1" } },
      },
    ]
    await fs.writeFile(file, `${nodes.map((node) => JSON.stringify(node)).join("\n")}\n`)
    try {
      const session = await Session.load({ path: file })
      expect(session.messages[0].kind).toBe("task")
      expect(session.messages[0].meta).toEqual({ taskId: "task-1" })
      await session.add({
        role: "system",
        kind: "report",
        content: "new report",
        meta: { data: 42 },
      })
      await session.close()
      const resumed = await Session.load({ path: file })
      try {
        expect(resumed.messages.map((message) => message.kind)).toEqual(["task", "report"])
        expect(resumed.messages.every((message) => message.role === "system")).toBe(true)
        const lines = (await fs.readFile(file, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as SessionNode)
        const last = lines.at(-1)
        expect(last?.type).toBe("message")
        if (last?.type === "message") {
          expect(last.message.kind).toBe("report")
          expect(last.message.meta).not.toHaveProperty("kind")
        }
      } finally {
        await resumed.close()
      }
    } finally {
      await fs.rm(file, { force: true })
    }
  })

  test.each([false, true])(
    "legacy repairs are idempotent and preserve explicit kinds (compact: %s)",
    async (compact) => {
      const first = await loadLegacy(
        {
          role: "system",
          kind: "explicit",
          content: [{ type: "meta", tag: "task", content: "done" }],
          meta: { visible: true, source: "plugin:test", custom: { kept: true } },
        },
        99,
        compact
      )
      let second: Session | undefined
      try {
        const migrated = await first.nodes({ scope: "full" })
        const unversioned = structuredClone(migrated.map(({ v: _v, ...node }) => node).toReversed())
        second = await Session.load({ store: new MemoryStore(unversioned) })
        expect(await second.nodes({ scope: "full" })).toEqual(migrated)
        expect(second.messages[0].kind).toBe("explicit")
        expect(second.messages[0].meta).toMatchObject({
          visible: true,
          source: "plugin:test",
          custom: { kept: true },
        })
      } finally {
        await first.close()
        await second?.close()
      }
    }
  )

  test.each([3, 99])("does not rerun or downgrade node version %s", async (version) => {
    const message = {
      role: "user" as const,
      content: "current",
      hidden: true,
      meta: { kind: "left-alone", hidden: true, visible: false, custom: "kept" },
    }
    const session = await loadLegacy(message, 99, false, version)
    try {
      expect(session.messages[0].meta).toEqual(message.meta)
      expect(session.messages[0]).toHaveProperty("hidden", true)
      expect((await session.node("entry"))?.v).toBe(version)
    } finally {
      await session.close()
    }
  })
})

describe("Session — meta on disk", () => {
  test("session-meta nodes carry full snapshots; other types don't carry meta", async () => {
    const file = tmpPath("snapshot")
    const s = await Session.load({ path: file })
    await s.start({ cwd: "/foo", modelId: "openai/gpt-4o" })
    await s.add(u("hi"))
    await s.update({ modelId: "anthropic/claude" })
    await s.close()

    const fs = await import("node:fs/promises")
    const lines = (await fs.readFile(file, "utf8")).split("\n").filter((l) => l.length > 0)
    const records = lines.map((l) => JSON.parse(l) as SessionNode)

    // session-start is a pure marker — no meta field
    expect(records[0].type).toBe("session-start")
    expect(records.every((node) => node.v === 3)).toBe(true)
    expect((records[0] as { meta?: unknown }).meta).toBeUndefined()

    // session-settings carries full snapshot including internals
    const metas = records.filter(
      (r): r is SessionNode<"state"> => r.type === "state" && r.kind === "session-settings"
    )
    expect(metas.length).toBeGreaterThan(0)
    for (const m of metas) {
      expect(m.data.cwd).toBe("/foo")
      expect(m.data.sessionId).toBe(s.id)
      expect(m.v).toBe(3)
      expect(m.data).not.toHaveProperty("version")
    }
    // The latest session-meta carries the most recent modelId
    const latestMeta = metas.at(-1)
    expect(latestMeta?.data.modelId).toBe("anthropic/claude")

    // message records don't carry meta
    const messageRecord = records.find((r) => r.type === "message")
    if (messageRecord) expect((messageRecord as { meta?: unknown }).meta).toBeUndefined()
  })

  test("cumulative meta is reconstructed on load from the latest session-meta", async () => {
    const file = tmpPath("cumulative")
    const s = await Session.load({ path: file })
    await s.start({ cwd: "/foo", modelId: "openai/gpt-4o" })
    await s.update({ reasoning: "high" })
    await s.update({ modelId: "anthropic/claude" })
    await s.close()

    const loaded = await Session.load({ path: file })
    expect(loaded.settings).toMatchObject({
      cwd: "/foo",
      modelId: "anthropic/claude",
      reasoning: "high",
    })
    await loaded.close()
  })

  test("assistant messages inherit the model from their own position in the chain", async () => {
    const file = tmpPath("message-model")
    const s = await Session.load({ path: file })
    await s.start({ modelId: "openai/gpt-4o" })
    await s.add(a("one"))
    await s.update({ modelId: "anthropic/claude" })
    await s.add(a("two"))
    await s.close()

    const loaded = await Session.load({ path: file })
    const assistants = loaded.messages.filter(
      (m): m is Message<"assistant"> => m.role === "assistant"
    )
    expect(assistants.map((m) => m.meta?.modelId)).toEqual(["openai/gpt-4o", "anthropic/claude"])
    await loaded.close()
  })
})
