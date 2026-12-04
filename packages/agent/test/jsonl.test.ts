import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import { JsonlReader } from "../src/session/jsonl.ts"

const CHUNK_SIZE = 4 * 1024 * 1024

async function readAll<T>(reader: JsonlReader<T>): Promise<T[]> {
  const records: T[] = []
  let batch: T[] | undefined
  while ((batch = await reader.next()) !== undefined)
    for (const record of batch) records.push(record)
  return records
}

test("reverse JSONL reads preserve UTF-8 codepoints across 4 MB chunk boundaries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-"))
  const path = join(dir, "test.jsonl")
  const reader = new JsonlReader<{ text: string }>(path)
  try {
    const text = `😀${"a".repeat(CHUNK_SIZE - 5)}`
    await writeFile(path, `${JSON.stringify({ text })}\n`)
    expect(await readAll(reader)).toEqual([{ text }])
  } finally {
    await reader.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test.each([true, false])(
  "reuses and grows the buffer for multi-chunk records, final newline=%s",
  async (newline) => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-"))
    const path = join(dir, "test.jsonl")
    const records = [
      { text: `${"a".repeat(CHUNK_SIZE * 2 + 17)}😀first` },
      { text: "middle" },
      { text: `${"b".repeat(CHUNK_SIZE + 31)}élast` },
      { text: "tail" },
    ]
    const reader = new JsonlReader<{ text: string }>(path)
    try {
      await writeFile(
        path,
        records.map((record) => JSON.stringify(record)).join("\n") + (newline ? "\n" : "")
      )
      const batches: { text: string }[][] = []
      let batch: { text: string }[] | undefined
      while ((batch = await reader.next()) !== undefined) batches.push(batch)
      expect(batches.flat()).toEqual(records.toReversed())
      expect(batches.flat().at(-1)?.text.endsWith("😀first")).toBe(true)
    } finally {
      await reader.close()
      await rm(dir, { recursive: true, force: true })
    }
  }
)

test.each(["", "\n\n", '{"ok":true}\n{"broken":'])(
  "handles empty files, blank lines, and a truncated trailing record: %j",
  async (content) => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-"))
    const path = join(dir, "test.jsonl")
    const reader = new JsonlReader(path)
    try {
      await writeFile(path, content)
      expect(await readAll(reader)).toEqual(content.includes('"ok"') ? [{ ok: true }] : [])
    } finally {
      await reader.close()
      await rm(dir, { recursive: true, force: true })
    }
  }
)

test("a malformed newline-terminated last record is not treated as a truncated tail", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-"))
  const path = join(dir, "test.jsonl")
  const reader = new JsonlReader(path)
  try {
    await writeFile(path, '{"ok":true}\n{"broken":\n')
    await expect(reader.next()).rejects.toThrow("malformed JSON")
  } finally {
    await reader.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test("fails clearly if the file is truncated between batches instead of parsing uninitialized bytes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-"))
  const path = join(dir, "test.jsonl")
  const reader = new JsonlReader(path)
  try {
    await writeFile(
      path,
      `${JSON.stringify({ text: "a".repeat(CHUNK_SIZE + 64) })}\n${JSON.stringify({ tail: true })}\n`
    )
    expect(await reader.next()).toEqual([{ tail: true }])
    await truncate(path, 0)
    await expect(reader.next()).rejects.toThrow("Session file truncated")
  } finally {
    await reader.close()
    await rm(dir, { recursive: true, force: true })
  }
})
