import type { SessionNode } from "../src/session/types.ts"

import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import { JsonlStore } from "../src/session/jsonl.ts"

function node(id: number, text = ""): SessionNode<"custom"> {
  return { data: { text }, kind: "test", ts: id, type: "custom", uuid: String(id) }
}

async function withStore(fn: (store: JsonlStore) => Promise<void>, large = false): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-store-"))
  const path = join(dir, "session.jsonl")
  const text = large ? "x".repeat(1_100_000) : ""
  await writeFile(
    path,
    `${Array.from({ length: 8 }, (_, id) => JSON.stringify(node(id, text))).join("\n")}\n`
  )
  const store = await JsonlStore.load(path)
  try {
    await fn(store)
  } finally {
    await store.close()
    await rm(dir, { recursive: true, force: true })
  }
}

async function collect(store: JsonlStore): Promise<SessionNode[]> {
  const nodes: SessionNode[] = []
  for await (const batch of store.scan()) for (const entry of batch) nodes.push(entry)
  return nodes
}

const ids = (nodes: Iterable<SessionNode>) => Array.from(nodes, (entry) => entry.uuid)
const expected = ["7", "6", "5", "4", "3", "2", "1", "0"]

test("concurrent cursors each see every cached and fetched batch newest-first", async () => {
  await withStore(async (store) => {
    const [first, second, third] = await Promise.all([
      collect(store),
      collect(store),
      collect(store),
    ])
    expect(ids(first)).toEqual(expected)
    expect(ids(second)).toEqual(expected)
    expect(ids(third)).toEqual(expected)
    expect(ids(await collect(store))).toEqual(expected)
  }, true)
})

test("a suspended cursor sees batches fetched ahead by UUID lookups without deadlocking", async () => {
  await withStore(async (store) => {
    const cursor = store.scan()[Symbol.asyncIterator]()
    const first = await cursor.next()
    const [oldest, repeated, missing] = await Promise.all([
      store.get("0"),
      store.get("0"),
      store.get("missing"),
    ])
    expect(oldest?.uuid).toBe("0")
    expect(repeated).toBe(oldest)
    expect(missing).toBeUndefined()
    const nodes = [...first.value!]
    let next = await cursor.next()
    while (!next.done) {
      nodes.push(...next.value)
      next = await cursor.next()
    }
    expect(ids(nodes)).toEqual(expected)
  }, true)
})

test("a cold UUID lookup can race full scans without losing any results", async () => {
  await withStore(async (store) => {
    const [oldest, first, repeated, second] = await Promise.all([
      store.get("0"),
      collect(store),
      store.get("0"),
      collect(store),
    ])
    expect(oldest?.uuid).toBe("0")
    expect(repeated).toBe(oldest)
    expect(ids(first)).toEqual(expected)
    expect(ids(second)).toEqual(expected)
  }, true)
})

test("cache-hit lookups do not wait behind disk scans", async () => {
  await withStore(async (store) => {
    let completed = false
    const pending = collect(store).then((rows) => {
      completed = true
      return rows
    })
    const cached = await store.get("7")
    expect(cached?.uuid).toBe("7")
    expect(completed).toBe(false)
    expect(ids(await pending)).toEqual(expected)
  }, true)
})

test("early return and consumer errors leave the shared reader resumable", async () => {
  await withStore(async (store) => {
    for await (const batch of store.scan()) {
      expect(batch[0]?.uuid).toBe("7")
      break
    }
    const consume = async () => {
      for await (const _ of store.scan()) throw new Error("consumer failed")
    }
    await expect(consume()).rejects.toThrow("consumer failed")
    expect(ids(await collect(store))).toEqual(expected)
  }, true)
})

test.each([false, true])(
  "each cursor snapshots local appends at first iteration, prior writes=%s",
  async (prior) => {
    await withStore(async (store) => {
      if (prior) await store.write({ ...node(8), ts: -100 })
      const cursor = store.scan()[Symbol.asyncIterator]()
      const first = await cursor.next()
      await store.write({ ...node(9), ts: -200 })
      const nodes = [...first.value!]
      let next = await cursor.next()
      while (!next.done) {
        nodes.push(...next.value)
        next = await cursor.next()
      }
      expect(ids(nodes)).toEqual(prior ? ["8", ...expected] : expected)
      expect(ids(await collect(store))).toEqual(
        prior ? ["9", "8", ...expected] : ["9", ...expected]
      )
      expect(store.root?.uuid).toBe("9")
      const latest = await store.get("9")
      expect(latest?.uuid).toBe("9")
    }, true)
  }
)

test("constructing directly then appending does not read local writes twice", async () => {
  await withStore(async (opened) => {
    const store = new JsonlStore(opened.path)
    try {
      await store.write(node(8))
      expect(ids(await collect(store))).toEqual(["8", ...expected])
    } finally {
      await store.close()
    }
  })
})

test("closing does not wait on a paused consumer or silently truncate its scan", async () => {
  await withStore(async (store) => {
    const cursor = store.scan()[Symbol.asyncIterator]()
    const first = await cursor.next()
    await store.close()
    const cached = await store.get("7")
    expect(cached?.uuid).toBe("7")
    await expect(cursor.next()).rejects.toThrow("JsonlStore is closed")
    await expect(store.get("0")).rejects.toThrow("JsonlStore is closed")
    await expect(store.write(node(8))).rejects.toThrow("JsonlStore is closed")
    expect(first.value?.length).toBeGreaterThan(0)
  }, true)
})

test("a disk parse failure stays visible to subsequent cursors and UUID lookups", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-store-error-"))
  const path = join(dir, "session.jsonl")
  await writeFile(
    path,
    `${JSON.stringify(node(0))}\nmalformed\n${JSON.stringify(node(1, "x".repeat(4 * 1024 * 1024 + 128)))}\n${JSON.stringify(node(2))}\n`
  )
  const store = await JsonlStore.load(path)
  try {
    await expect(collect(store)).rejects.toThrow("malformed JSON")
    await expect(collect(store)).rejects.toThrow("malformed JSON")
    await expect(store.get("0")).rejects.toThrow("malformed JSON")
    const cached = await store.get("2")
    expect(cached?.uuid).toBe("2")
  } finally {
    await store.close()
    await rm(dir, { recursive: true, force: true })
  }
})
