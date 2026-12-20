import type { ToolReturn } from "@zaly/ai"

import { justText, toToolResult } from "@zaly/ai"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "pathe"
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

test("bash polls consume only unread stdout while live and final snapshots stay cumulative", async () => {
  const second = join(dir, "allow-second")
  const last = join(dir, "allow-last")
  const args = await bashTool.validator.validateParams({
    command: `printf 'first\\n'; while ! test -f ${JSON.stringify(second)}; do sleep 0.01; done; printf 'second\\n'; while ! test -f ${JSON.stringify(last)}; do sleep 0.01; done; printf 'last\\n'`,
  })
  let poll: (() => ToolReturn) | undefined
  const updates: string[] = []
  const done = bashTool.call(args, {
    onPoll: (produce) => {
      poll = produce
    },
    sessionDir: dir,
    update: (value) => updates.push(justText(toToolResult(value).content)),
  })
  const take = () => {
    if (!poll) throw new Error("Expected poll producer")
    return toToolResult(poll())
  }
  const until = async (text: string) => {
    const deadline = Date.now() + 2000
    while (!updates.some((value) => value.includes(text))) {
      if (Date.now() > deadline) throw new Error(`Missing live update: ${text}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
  try {
    await until("first")
    expect(justText(take().content)).toBe("first\n")
    writeFileSync(second, "")
    await until("second")
    expect(updates.some((value) => value.includes("first") && value.includes("second"))).toBe(true)
    expect(justText(take().content)).toBe("second\n")
    writeFileSync(last, "")
    const final = await done
    expect(justText(final.content)).toBe("first\nsecond\nlast\n")
    await new Promise((resolve) => setTimeout(resolve, 5))
    const completion = take()
    expect(justText(completion.content)).toBe("last\n")
    expect(completion).toMatchObject({
      meta: { code: 0, durationMs: final.meta.durationMs, status: "exited" },
    })
    expect(justText(take().content)).toBe("")
  } finally {
    writeFileSync(second, "")
    writeFileSync(last, "")
    await done
  }
})

test("bash cancellation follows the execution signal", async () => {
  const controller = new AbortController()
  // Test signal propagation with a direct child: Windows Bash launchers may
  // keep descendants and their inherited pipes alive after the launcher dies.
  const args = await bashTool.validator.validateParams({ command: "started", timeout: 2000 })
  const result = await bashTool.call(args, {
    bash: [
      process.execPath,
      "-e",
      "process.stdout.write(process.argv[2]); setTimeout(() => {}, 4000)",
      "--",
    ],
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
  let poll: (() => ToolReturn) | undefined
  const result = await bashTool.call(args, {
    onPoll: (produce) => {
      poll = produce
    },
    sessionDir: dir,
  })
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
  expect(dirname(meta.truncated.fullOutputPath)).toBe(join(dir, "bash"))
  expect(meta.truncated.totalLines).toBe(10)
  expect(result.meta.truncated).toEqual(meta.truncated)
  expect(result.meta.status).toBe("exited")
  const fullOutput = Array.from({ length: 10 }, (_, i) => `line ${i + 1}\n`).join("")
  expect(readFileSync(meta.truncated.fullOutputPath, "utf8")).toBe(fullOutput)
  if (!poll) throw new Error("Expected poll producer")
  expect(justText(toToolResult(poll()).content)).toBe(expected)
  const completion = toToolResult(poll())
  expect(justText(completion.content)).toBe("")
  expect(completion.meta).toMatchObject({ code: 0, status: "exited", truncated: meta.truncated })
})
