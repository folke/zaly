import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { expect, test } from "vitest"
import { JsonlReader } from "../src/session/jsonl.ts"

test("reverse JSONL reads preserve UTF-8 codepoints across 4 MB chunk boundaries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-jsonl-"))
  const path = join(dir, "test.jsonl")
  const reader = new JsonlReader<{ text: string }>(path)
  try {
    const text = `😀${"a".repeat(4 * 1024 * 1024 - 5)}`
    await writeFile(path, `${JSON.stringify({ text })}\n`)
    const record = await reader.next()
    expect(record?.text === text).toBe(true)
  } finally {
    await reader.close()
    await rm(dir, { recursive: true, force: true })
  }
})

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
