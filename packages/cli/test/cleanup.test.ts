import { createAgent } from "@zaly/agent"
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
  expect(flush.mock.invocationCallOrder[0]).toBeGreaterThan(close.mock.invocationCallOrder[0])
})

test("cleanup disposes the agent before closing the session and unloading plugins", async () => {
  const ctx = new CliContext()
  const agent = await createAgent({ notify: false })
  ctx.agent = agent
  const order: string[] = []
  agent.on("dispose", async () => {
    await Promise.resolve()
    order.push("agent disposed")
  })
  agent.session.on("close", () => {
    order.push("session closed")
  })
  vi.spyOn(ctx.plugins, "dispose").mockImplementation(async () => {
    order.push("plugins disposed")
  })

  await ctx.cleanup()
  expect(order).toEqual(["agent disposed", "session closed", "plugins disposed"])
})

test("failed plugin cleanup still flushes logs after closing the session", async () => {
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
  expect(flush.mock.invocationCallOrder[0]).toBeGreaterThan(close.mock.invocationCallOrder[0])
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
    expect(dispose.mock.invocationCallOrder[0]).toBeGreaterThan(load.mock.invocationCallOrder[0])
  } finally {
    stdout.mockRestore()
  }
})
