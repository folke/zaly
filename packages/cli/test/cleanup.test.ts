import { Session } from "@zaly/agent/session"
import { runCommand } from "citty"
import { expect, test, vi } from "vitest"
import { Cli, mainCommand } from "../src/cli.ts"
import { CliContext } from "../src/core/ctx.ts"

test("exit is only a request; cleanup closes any session opened during startup once", async () => {
  const ctx = new CliContext()
  const session = await Session.load()
  const close = vi.spyOn(session, "close")
  const dispose = vi.spyOn(ctx.plugins, "dispose")
  const flush = vi.spyOn(ctx, "flush")
  const opening = ctx.session(session)

  ctx.exit(143)
  ctx.exit(130)
  expect(await ctx.waitExit()).toBe(143)
  expect(dispose).not.toHaveBeenCalled()

  const cleanup = ctx.cleanup()
  expect(ctx.cleanup()).toBe(cleanup)
  await opening
  await cleanup
  expect(dispose).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(flush).toHaveBeenCalledAfter(close)
})

test("failed plugin cleanup still closes the session and flushes logs", async () => {
  const ctx = new CliContext()
  const session = await Session.load()
  await ctx.session(session)
  const close = vi.spyOn(session, "close")
  const flush = vi.spyOn(ctx, "flush")
  const error = vi.spyOn(ctx.logger, "error").mockImplementation(() => {})
  vi.spyOn(ctx.plugins, "dispose").mockRejectedValue(new Error("plugin cleanup failed"))
  await expect(ctx.cleanup()).rejects.toThrow("plugin cleanup failed")
  expect(error).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(flush).toHaveBeenCalledAfter(close)
})

test("the root cleanup hook disposes plugins after the models subcommand", async () => {
  const cli = new Cli()
  const command = mainCommand(cli)
  const load = vi.fn(async () => {})
  const dispose = vi.fn(async () => {})
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true)
  try {
    await runCommand(
      {
        ...command,
        async setup(context) {
          await command.setup?.(context)
          cli.ctx.plugins.load = load
          cli.ctx.plugins.dispose = dispose
          const models = await cli.ctx.models()
          vi.spyOn(models, "list").mockResolvedValue([])
        },
      },
      { rawArgs: ["--no-plugins", "models", "--json"] }
    )
    expect(load).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledAfter(load)
  } finally {
    stdout.mockRestore()
  }
})
