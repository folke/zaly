import type { Model, StreamEvent } from "@zaly/ai"
import type { ArgsDef } from "citty"

import { McpManager } from "@zaly/ai/mcp"
import { normPath, toError } from "@zaly/shared"
import { stripAnsi } from "@zaly/shared/ansi"
import { hasColors } from "@zaly/shared/env"
import { parseArgs, runCommand } from "citty"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { PassThrough, Readable } from "node:stream"
import { setTimeout as delay } from "node:timers/promises"
import { join } from "pathe"
import { expect, test, vi } from "vitest"
import { mockModel } from "../../agent/test/helpers.ts"
import { Cli, mainCommand } from "../src/cli.ts"
import { readPrompt } from "../src/commands/headless.ts"
import { CliContext } from "../src/core/ctx.ts"

test("slow stdin warns once without dropping input that arrives afterward", async () => {
  const ctx = new CliContext({ prompt: "Summarize" })
  const stdin = new PassThrough()
  const warned = Promise.withResolvers<void>()
  const warn = vi.spyOn(ctx, "warn").mockImplementation(() => warned.resolve())
  try {
    const prompt = readPrompt(ctx, stdin, 10)
    await warned.promise
    stdin.end("important context\n")
    expect(await prompt).toBe("Summarize\n\nimportant context")
    expect(warn).toHaveBeenCalledTimes(1)
  } finally {
    stdin.destroy()
    await ctx.cleanup()
  }
})

test("stdin that starts promptly is read to EOF without a warning", async () => {
  const ctx = new CliContext({ prompt: "Summarize" })
  const stdin = new PassThrough()
  const warn = vi.spyOn(ctx, "warn").mockImplementation(() => {})
  try {
    stdin.write("first\n")
    const prompt = readPrompt(ctx, stdin, 30)
    await delay(60)
    stdin.end("last\n")
    expect(await prompt).toBe("Summarize\n\nfirst\nlast")
    expect(warn).not.toHaveBeenCalled()
  } finally {
    stdin.destroy()
    await ctx.cleanup()
  }
})

async function runPrompt(model: Model, flags: string[] = []) {
  const cli = new Cli()
  const cmd = mainCommand(cli)
  const rawArgs = ["-p", "Test prompt", "--model", "mock/x", "--tools", "write", ...flags]
  await cli.setup(parseArgs(rawArgs, cmd.args as ArgsDef))
  const ctx = cli.ctx
  // These tests exercise headless output, not the user's configured MCP servers.
  const mcp = new McpManager({ cwd: process.cwd(), logger: ctx.logger, servers: {} })
  const mcpSpy = vi.spyOn(ctx, "mcp").mockResolvedValue(mcp)
  // Don't consume the test runner's stdin.
  const stdin = vi
    .spyOn(process.stdin, Symbol.asyncIterator)
    .mockImplementation(() => Readable.from([])[Symbol.asyncIterator]())
  const session = vi.spyOn(ctx, "session")
  const disposePlugins = vi.spyOn(ctx.plugins, "dispose")
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true)
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  try {
    const config = await ctx.loadConfig()
    Object.defineProperty(config, "$", {
      value: { ...config.$, permissions: { preset: "readonly" } },
    })
    const updateState = vi.spyOn(config.state, "update")
    const models = await ctx.models()
    vi.spyOn(models, "load").mockImplementation(async () => {
      ctx.logger.info("Loading test model")
      return model
    })
    // Setup already ran before installing mocks.
    const error = await runCommand(
      { ...cmd, setup: undefined, cleanup: () => ctx.cleanup() },
      { rawArgs }
    ).then(() => undefined, toError)
    // Once before plugin loading, once on command cleanup.
    expect(disposePlugins).toHaveBeenCalledTimes(2)
    expect(session.mock.calls).toEqual([[{}]])
    expect(ctx.agent.session.path).toBeUndefined()
    expect(ctx.agent.cwd).toBe(config.paths.cwd)
    expect(ctx.agent.cwd).toBe(normPath())
    expect(updateState).not.toHaveBeenCalled()
    return {
      error,
      stderr: stripAnsi(stderr.mock.calls.map(([chunk]) => String(chunk)).join("")),
      stdout: stdout.mock.calls.map(([chunk]) => String(chunk)).join(""),
    }
  } finally {
    stdin.mockRestore()
    stderr.mockRestore()
    stdout.mockRestore()
    await cli.cleanup()
    await mcp.close()
    mcpSpy.mockRestore()
  }
}

const finish: StreamEvent = { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } }

const jsonWithComment = '{\n  // keep this comment\n  "ok": true,\n}'
const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``

test.each([
  { format: "jsonc", reply: fence("json", '{"ok":true}'), expected: '{"ok":true}', lang: "jsonc" },
  { format: "json5", reply: fence("json", '{"ok":true}'), expected: '{"ok":true}', lang: "json5" },
  {
    format: "jsonc",
    reply: [fence("json", "{}"), fence("jsonc", jsonWithComment)].join("\n\n"),
    expected: jsonWithComment,
    lang: "jsonc",
  },
  {
    format: "json5",
    reply: fence("json5", jsonWithComment),
    expected: jsonWithComment,
    lang: "json5",
  },
  {
    format: "csv",
    reply: fence("plaintext", "name,count\nfoo,1"),
    expected: "name,count\nfoo,1",
    lang: "csv",
  },
  {
    format: "ts",
    reply: fence("typescript", "const n = 1"),
    expected: "const n = 1",
    lang: "typescript",
  },
  {
    format: "text",
    reply: "**literal asterisks**",
    expected: "**literal asterisks**",
    lang: undefined,
  },
  {
    format: "txt",
    reply: "**literal asterisks**",
    expected: "**literal asterisks**",
    lang: undefined,
  },
])(
  "--format $format writes the expected artifact ($lang)",
  async ({ format, reply, expected, lang }) => {
    const cwd = await mkdtemp(join(tmpdir(), "zaly-prompt-"))
    const tui = await import("@zaly/tui/shiki")
    const highlight = vi.spyOn(tui, "codeToAnsi").mockImplementation(async (code) => code)
    try {
      const model = mockModel([[{ delta: reply, type: "text-delta" }, finish]])
      const output = await runPrompt(model, ["--format", format])
      if (output.error) throw output.error
      expect(output.stdout).toBe(`${expected}\n`)
      if (hasColors && lang)
        expect(highlight).toHaveBeenCalledWith(expected, lang, expect.anything())
      else expect(highlight).not.toHaveBeenCalled()
    } finally {
      highlight.mockRestore()
      await rm(cwd, { force: true, recursive: true })
    }
  }
)

test("-p runs a fresh non-interactive turn and prints only the final reply", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "zaly-prompt-"))
  const path = join(cwd, "no-approval.txt")
  const model = mockModel([
    [
      { delta: "Not the final reply", type: "text-delta" },
      { id: "write-1", name: "write", params: { content: "no", path }, type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ],
    [{ delta: "Final reply", type: "text-delta" }, finish],
  ])
  const stream = vi.spyOn(model.provider, "stream")
  try {
    const output = await runPrompt(model)
    expect(output.error).toBeUndefined()
    expect(stream).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(stream.mock.calls[0])).toContain("Test prompt")
    expect(JSON.stringify(stream.mock.calls[1])).toContain("PERMISSION_DENIED")
    expect(existsSync(path)).toBe(false)
    expect(stripAnsi(output.stdout).trim()).toBe("Final reply")
    expect(output.stderr).toContain("Loading test model")
  } finally {
    await rm(cwd, { force: true, recursive: true })
  }
})

test.each(["json", "text", "jsonc"])(
  "--json repairs a %s fence and prints only the JSON value",
  async (label) => {
    const cwd = await mkdtemp(join(tmpdir(), "zaly-prompt-"))
    // The Shiki worker has its own integration test outside Vitest's Bun resolution conditions.
    const tui = await import("@zaly/tui/shiki")
    const highlight = vi
      .spyOn(tui, "codeToAnsi")
      .mockImplementation(async (code) => `\x1b[32m${code}\x1b[0m`)
    try {
      const reply = `\`\`\`${label}\n{"ok":true,}\n\`\`\``
      const model = mockModel([[{ delta: reply, type: "text-delta" }, finish]])
      const output = await runPrompt(model, ["--json"])
      if (output.error) throw output.error
      expect(JSON.parse(hasColors ? stripAnsi(output.stdout) : output.stdout)).toEqual({ ok: true })
      expect(highlight).toHaveBeenCalledTimes(hasColors ? 1 : 0)
      expect(output.stderr).toContain("Loading test model")
    } finally {
      highlight.mockRestore()
      await rm(cwd, { force: true, recursive: true })
    }
  }
)

test.each(['"not an object"', "this, is a, test", ""])(
  "--json rejects %j without writing to stdout",
  async (reply) => {
    const cwd = await mkdtemp(join(tmpdir(), "zaly-prompt-"))
    try {
      const model = mockModel([[{ delta: reply, type: "text-delta" }, finish]])
      const output = await runPrompt(model, ["--json"])
      expect(output.error?.message).toBe("Agent did not return a valid JSON object or list")
      expect(output.stdout).toBe("")
      expect(output.stderr).toContain(output.error?.message)
      if (reply) expect(output.stderr).toContain(reply)
    } finally {
      await rm(cwd, { force: true, recursive: true })
    }
  }
)
