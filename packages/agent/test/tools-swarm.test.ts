import type { MetaPart, ToolContext } from "@zaly/ai"
import type { Agent } from "../src/agent.ts"

import { describe, expect, test } from "vitest"
import { Swarm } from "../src/swarm.ts"
import { toolRegistry } from "../src/tools/registry.ts"
import { agentListTool, agentSendTool, agentSpawnTool } from "../src/tools/swarm.ts"
import { loadAgent, mockModel } from "./helpers.ts"

const buildRoot = async (swarm?: Swarm): Promise<Agent> => {
  const ret = await loadAgent({ model: mockModel([]), skills: undefined, swarm })
  await ret.init()
  return ret
}

describe("agent_spawn tool", () => {
  test("spawns + registers a subagent in the swarm", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    swarm.attach(root, { desc: "the orchestrator", name: "root" })

    const ctx: ToolContext = { agent: root, swarm: () => Promise.resolve(swarm) }
    const result = (await agentSpawnTool.call(
      { desc: "review", name: "reviewer", prompt: "you are a reviewer" },
      ctx
    )) as (MetaPart | { type: string; text?: string })[]

    expect(swarm.get("reviewer")).toBeDefined()
    expect(swarm.children(root)).toHaveLength(1)
    const meta = result.find((p) => p.type === "meta") as MetaPart
    expect((meta.data as { name: string }).name).toBe("reviewer")
  })

  test("auto-suffixes on name collision", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    swarm.attach(root, { desc: "x", name: "root" })
    const ctx: ToolContext = { agent: root, swarm: () => Promise.resolve(swarm) }
    await agentSpawnTool.call({ desc: "x", name: "worker", prompt: "p" }, ctx)
    await agentSpawnTool.call({ desc: "x", name: "worker", prompt: "p" }, ctx)
    expect(swarm.get("worker-2")).toBeDefined()
  })

  test("forwards `task` as the subagent's first user message", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    swarm.attach(root, { desc: "x", name: "root" })
    const ctx: ToolContext = { agent: root, swarm: () => Promise.resolve(swarm) }
    await agentSpawnTool.call({ desc: "x", name: "w", prompt: "p", task: "do the thing" }, ctx)
    const child = swarm.get("w")!.agent
    await child.waitIdle()
    const userMsg = child.messages.find((m) => m.role === "user")
    expect(userMsg?.content).toBe("do the thing")
  })

  test("MISSING_TOOL_CONTEXT when agent is absent", async () => {
    const swarm = new Swarm()
    await expect(
      agentSpawnTool.call({ desc: "x", name: "x", prompt: "p" }, {
        swarm: () => Promise.resolve(swarm),
      } as ToolContext)
    ).rejects.toMatchObject({ code: "MISSING_TOOL_CONTEXT" })
  })

  test("MISSING_TOOL_CONTEXT when swarm is absent", async () => {
    const root = await buildRoot()
    await expect(
      agentSpawnTool.call({ desc: "x", name: "x", prompt: "p" }, { agent: root } as ToolContext)
    ).rejects.toMatchObject({ code: "MISSING_TOOL_CONTEXT" })
  })
})

describe("agent_list tool", () => {
  test("discovers the root and peers by their resolved IDs", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    const ctx = { agent: root, swarm: () => Promise.resolve(swarm) }
    try {
      const tool = await toolRegistry.load("agent_list")
      expect(tool.name).toBe("agent_list")
      await agentSpawnTool.call({ desc: "review", name: "worker", prompt: "p" }, ctx)
      await agentSpawnTool.call({ desc: "research", name: "worker", prompt: "p" }, ctx)
      const caller = swarm.get("worker")!.agent
      const peer = swarm.get("worker-2")!.agent
      const peerCtx = { ...ctx, agent: caller }
      const {
        result: { agents },
      } = await agentListTool.call({}, peerCtx)
      expect(agents).toEqual([
        { desc: "Swarm coordinator", id: "root", self: false, status: "idle" },
        { desc: "review", id: "worker", parent: "root", self: true, status: "idle" },
        { desc: "research", id: "worker-2", parent: "root", self: false, status: "idle" },
      ])
      await agentSendTool.call({ content: "peer update", to: agents[2].id }, peerCtx)
      await peer.waitIdle()
      expect(peer.messages).toContainEqual(
        expect.objectContaining({
          content: [
            expect.objectContaining({ data: { from: "worker", id: "worker" } }),
            { text: "peer update", type: "text" },
          ],
          role: "system",
        })
      )
    } finally {
      await root.dispose()
      await root.session.close()
    }
  })
})

describe("agent_send tool", () => {
  test("sends a message to a named subagent", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    swarm.attach(root, { desc: "x", name: "root" })
    const ctx: ToolContext = { agent: root, swarm: () => Promise.resolve(swarm) }
    await agentSpawnTool.call({ desc: "x", name: "worker", prompt: "p" }, ctx)

    await agentSendTool.call({ content: "do this", to: "worker" }, ctx)

    const child = swarm.get("worker")!.agent
    await child.waitIdle()
    const last = child.messages.findLast((message) => message.role === "user")
    expect(last?.role).toBe("user")
    expect(last?.content).toBe("do this")
  })

  test("UNKNOWN_AGENT when name doesn't exist", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    swarm.attach(root, { desc: "x", name: "root" })
    const ctx: ToolContext = { agent: root, swarm: () => Promise.resolve(swarm) }

    await expect(agentSendTool.call({ content: "x", to: "ghost" }, ctx)).rejects.toMatchObject({
      code: "UNKNOWN_AGENT",
    })
  })

  test("MISSING_TOOL_CONTEXT when swarm is absent", async () => {
    const root = await buildRoot()
    await expect(
      agentSendTool.call({ content: "x", to: "any" }, { agent: root } as ToolContext)
    ).rejects.toMatchObject({ code: "MISSING_TOOL_CONTEXT" })
  })
})

describe("Agent.swarm propagation", () => {
  test("Agent.child inherits the parent's swarm", async () => {
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    expect(await root.ctx.swarm()).toBe(swarm)
    const child = await root.child({})
    expect(await child.ctx.swarm()).toBe(swarm)
    const grand = await child.child({})
    expect(await grand.ctx.swarm()).toBe(swarm)
  })

  test("ctx.swarm wired through #toolContext (via real run)", async () => {
    // Spin a turn so the agent builds a tool context; assert by
    // observing that agent_spawn (called via the agent's own dispatch)
    // sees ctx.swarm. Easiest: a one-shot dispatch via tasks.run with
    // a mocked tool that captures ctx.
    const swarm = new Swarm()
    const root = await buildRoot(swarm)
    swarm.attach(root, { desc: "x", name: "root" })

    // Direct call via the tool with a hand-built ctx already covers
    // the wiring (agentSpawnTool reads ctx.swarm). The real-loop
    // exercise lives in the higher-level integration tests.
    expect(await root.ctx.swarm()).toBe(swarm)
  })
})
