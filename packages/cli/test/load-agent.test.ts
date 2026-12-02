import type { CliArgs } from "../src/cli.ts"

import { setImmediate as tick } from "node:timers/promises"
import { expect, test, vi } from "vitest"
import { mockModel } from "../../agent/test/helpers.ts"
import { loadAgent } from "../src/app/agent.ts"
import { Context } from "../src/context.ts"

async function withContext(run: (ctx: Context) => Promise<void>) {
  const ctx = new Context({ _: [] } as unknown as CliArgs)
  try {
    await ctx.loadConfig()
    await run(ctx)
  } finally {
    await ctx.agent.dispose()
    await ctx.agent.session.close()
    await ctx.stop()
  }
}

test("loadAgent waits for the initial tools and prompt with a supplied model", async () => {
  await withContext(async (ctx) => {
    const tools = await ctx.tools()
    const load = vi.spyOn(tools, "load").mockResolvedValue([])
    const prompts = await ctx.prompts()
    const render = vi.spyOn(prompts, "render").mockResolvedValue([{ name: "test", text: "ready" }])
    const { agent } = await loadAgent(ctx, { model: mockModel([]), session: {} })
    expect(load).toHaveBeenCalledOnce()
    expect(render).toHaveBeenCalledOnce()
    expect(agent.ctx.prompt).toEqual(["ready"])
  })
})

test("loadAgent waits for the latest prompt refresh, not a superseded one", async () => {
  await withContext(async (ctx) => {
    const prompts = await ctx.prompts()
    const started = Promise.withResolvers<void>()
    const stale = Promise.withResolvers<{ name: string; text: string }[]>()
    vi.spyOn(prompts, "render")
      .mockImplementationOnce(() => {
        started.resolve()
        return stale.promise
      })
      .mockResolvedValue([{ name: "test", text: "latest" }])
    const loading = loadAgent(ctx, { model: mockModel([]), session: {} })
    await started.promise
    prompts.register({ name: "test", text: "latest" })
    const { agent } = await loading
    expect(agent.ctx.prompt).toEqual(["latest"])
    stale.resolve([{ name: "test", text: "stale" }])
    await tick()
    expect(agent.ctx.prompt).toEqual(["latest"])
  })
})

test("loadAgent rejects if the initial tools loader throws synchronously", async () => {
  await withContext(async (ctx) => {
    const tools = await ctx.tools()
    vi.spyOn(tools, "load").mockImplementation(() => {
      throw new Error("tools failed")
    })
    await expect(loadAgent(ctx, { model: mockModel([]), session: {} })).rejects.toThrow(
      "tools failed"
    )
  })
})
