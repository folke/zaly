import { justText, toToolResult } from "@zaly/ai"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterAll, expect, test } from "vitest"
import { bashTool } from "../src/tools/bash.ts"

const dir = mkdtempSync(join(tmpdir(), "zaly-bash-test-"))
afterAll(() => rmSync(dir, { force: true, recursive: true }))

test("bash pushes cumulative output snapshots without consuming the final result", async () => {
  const updates: string[] = []
  const args = await bashTool.validator.validateParams({
    command: String.raw`printf 'first\n'; sleep 0.15; printf 'second\n'; sleep 0.15; printf 'last\n'`,
  })
  const result = await bashTool.call(args, {
    sessionDir: dir,
    update: (value) => updates.push(justText(toToolResult(value).content)),
  })
  expect(updates.some((value) => value.includes("first"))).toBe(true)
  expect(updates.some((value) => value.includes("first") && value.includes("second"))).toBe(true)
  expect(justText(result.content)).toBe("first\nsecond\nlast\n")
})

test("bash cancellation follows the execution signal", async () => {
  const controller = new AbortController()
  const args = await bashTool.validator.validateParams({ command: "printf started; sleep 10" })
  const result = await bashTool.call(args, {
    sessionDir: dir,
    signal: controller.signal,
    update: (value) => {
      if (justText(toToolResult(value).content).includes("started")) controller.abort()
    },
  })
  expect(result.meta.killReason).toBe("abort")
})

test("bash defaults to 200 inline lines", async () => {
  const args = await bashTool.validator.validateParams({ command: "true" })
  expect(args.limit).toBe(200)
})

test("bash rejects a zero line limit", async () => {
  await expect(bashTool.validator.validateParams({ command: "true", limit: 0 })).rejects.toThrow()
})

test.each([1, 5])("bash accepts limit %i and saves complete output", async (limit) => {
  const args = await bashTool.validator.validateParams({
    command: String.raw`printf 'line %s\n' {1..10}`,
    limit,
  })
  const result = await bashTool.call(args, { sessionDir: dir })
  const text = justText(result.content)
  const expected =
    limit === 1
      ? " [ … truncated 9 lines]\nline 10"
      : "line 1\nline 2\n [ … truncated 5 lines]\nline 8\nline 9\nline 10"
  expect(text).toBe(expected)
  if (!Array.isArray(result.content)) throw new Error("Expected content parts")
  const meta = result.content.find((part) => part.type === "meta")?.data as {
    truncated: { fullOutputPath: string; totalLines: number }
  }
  expect(meta.truncated.totalLines).toBe(10)
  expect(result.meta.truncated).toEqual(meta.truncated)
  expect(result.meta.status).toBe("exited")
  const fullOutput = Array.from({ length: 10 }, (_, i) => `line ${i + 1}\n`).join("")
  expect(readFileSync(meta.truncated.fullOutputPath, "utf8")).toBe(fullOutput)
})
