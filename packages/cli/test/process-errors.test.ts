import type { ConfigManager } from "@zaly/config"
import type { CliArgsRaw } from "../src/types.ts"

import { afterEach, expect, test, vi } from "vitest"
import { Cli } from "../src/cli.ts"
import { CliContext } from "../src/core/ctx.ts"

afterEach(() => vi.restoreAllMocks())

test.each([false, true])(
  "CLI installs shared process error logging before config loading (headless=%s)",
  async (headless) => {
    const beforeRejections = new Set(process.listeners("unhandledRejection"))
    const beforeExceptions = new Set(process.listeners("uncaughtException"))
    const loadConfig = vi.spyOn(CliContext.prototype, "loadConfig").mockImplementation(async () => {
      expect(process.listenerCount("unhandledRejection")).toBe(beforeRejections.size + 1)
      expect(process.listenerCount("uncaughtException")).toBe(beforeExceptions.size + 1)
      return {} as ConfigManager
    })
    const cli = new Cli()
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true)
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    try {
      await cli.setup({ prompt: headless ? "test" : undefined } as CliArgsRaw)
      expect(loadConfig).toHaveBeenCalledOnce()
      const rejection = process
        .listeners("unhandledRejection")
        .filter((fn) => !beforeRejections.has(fn))
      const exception = process
        .listeners("uncaughtException")
        .filter((fn) => !beforeExceptions.has(fn))
      expect(rejection).toHaveLength(1)
      expect(exception).toHaveLength(1)
      expect(rejection[0]).toBe(exception[0])

      const logged: unknown[] = []
      const sink = headless ? "test" : "tui"
      cli.ctx.logger.detach("cli")
      cli.ctx.logger.attach(sink, ({ level, msg }) => {
        logged.push({ level, msg })
      })
      stdout.mockClear()
      stderr.mockClear()
      const failure = new Error("timer failed")
      // Notify only our callbacks; process.emit() would also notify the test runner.
      exception[0]!(failure, "uncaughtException")
      rejection[0]!("promise failed", Promise.resolve())
      expect(logged).toEqual([
        { level: "error", msg: [failure] },
        { level: "error", msg: ["promise failed"] },
      ])
      expect(cli.ctx.logger.sinks.has(sink)).toBe(true)
      expect(stdout).not.toHaveBeenCalled()
      expect(stderr).not.toHaveBeenCalled()
    } finally {
      await cli.cleanup()
      stdout.mockRestore()
      stderr.mockRestore()
    }
    expect(process.listeners("unhandledRejection")).toEqual([...beforeRejections])
    expect(process.listeners("uncaughtException")).toEqual([...beforeExceptions])
  }
)

test("CLI cleanup removes process error handlers even when resource cleanup fails", async () => {
  const beforeRejections = process.listeners("unhandledRejection")
  const beforeExceptions = process.listeners("uncaughtException")
  vi.spyOn(CliContext.prototype, "loadConfig").mockResolvedValue({} as ConfigManager)
  const cli = new Cli()
  await cli.setup({} as CliArgsRaw)
  const failure = new Error("cleanup failed")
  const cleanup = vi.spyOn(cli.ctx, "cleanup").mockRejectedValue(failure)
  try {
    await expect(cli.cleanup()).rejects.toBe(failure)
    expect(process.listeners("unhandledRejection")).toEqual(beforeRejections)
    expect(process.listeners("uncaughtException")).toEqual(beforeExceptions)
  } finally {
    cleanup.mockRestore()
    await cli.cleanup()
  }
})
