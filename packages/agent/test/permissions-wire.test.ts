import type { StreamEvent } from "@zaly/ai"
import type { Agent } from "../src/agent.ts"

import { defineTool } from "@zaly/ai"
import { Type } from "typebox"
import { describe, expect, test } from "vitest"
import { bashTool } from "../src/tools/bash.ts"
import { findTool } from "../src/tools/find.ts"
import { loadAgent, mockModel } from "./helpers.ts"

/** Two-script model: turn 1 calls the named tool, turn 2 stops naturally. */
const callThenStop = (toolName: string): StreamEvent[][] => [
  [
    { id: "c1", name: toolName, params: {}, type: "tool-call" },
    { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
  ],
  [
    { delta: "done", type: "text-delta" },
    { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } },
  ],
]

const lastToolPart = (agent: Agent) => {
  for (let i = agent.messages.length - 1; i >= 0; i--) {
    const m = agent.messages[i]
    if (m.role === "tool") return m.content[0]
  }
  return undefined
}

const runWithTimeout = async (agent: Agent, ms = 2000) => {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`agent.run() did not settle within ${ms}ms`)), ms)
  )
  return await Promise.race([agent.run(), timeout])
}

describe("real tools do not leave the agent stuck in running-tools", () => {
  test("bash runs without a command approval gate", async () => {
    const agent = await loadAgent({
      model: mockModel([
        [
          {
            id: "bash-1",
            name: "bash",
            params: { command: "ls", description: "list files", limit: 20, timeout: 1000 },
            type: "tool-call",
          },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
        [{ finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } }],
      ]),
      permissions: { preset: "strict" },
      tools: [bashTool],
    })

    await runWithTimeout(agent)

    expect(agent.status).toBe("idle")
    const part = lastToolPart(agent)
    if (!part) throw new Error("expected tool-result")
    expect(part.isError).toBe(false)
  })

  test("find with default permissions commits a tool result and stops", async () => {
    const agent = await loadAgent({
      model: mockModel(callThenStop("find")),
      permissions: {},
      tools: [findTool],
    })

    await runWithTimeout(agent)

    expect(agent.status).toBe("idle")
    const part = lastToolPart(agent)
    if (!part) throw new Error("expected tool-result")
    expect(part.isError).toBe(false)
  })
})

describe("sensitive file confirmation", () => {
  test.each([
    { preset: "permissive", approve: undefined, runs: false },
    { preset: "permissive", approve: false, runs: false },
    { preset: "permissive", approve: true, runs: true },
    { preset: "yolo", approve: undefined, runs: true },
  ] as const)("$preset with approval=$approve runs=$runs", async ({ preset, approve, runs }) => {
    for (const scope of ["read", "write"] as const) {
      let toolRan = false
      const seen: { scope: string; input: string; reason: string }[] = []
      const tool = defineTool({
        name: "sensitive",
        parallel: true,
        params: Type.Object({}),
        async preflight(_args, ctx) {
          await ctx.permissions?.[scope]("/workspace/.env")
        },
        call() {
          toolRan = true
          return "ok"
        },
      })
      const agent = await loadAgent({
        model: mockModel(callThenStop("sensitive")),
        permissions: { preset },
        tools: [tool],
        allow:
          approve === undefined
            ? undefined
            : async (req) => {
                if (req.access.kind !== scope) throw new Error("Wrong access kind")
                seen.push({ scope: req.access.kind, input: req.access.path, reason: req.reason })
                return approve
              },
      })
      await agent.run()
      expect(toolRan).toBe(runs)
      if (!runs) expect(lastToolPart(agent)?.error?.code).toBe("PERMISSION_DENIED")
      if (approve !== undefined)
        expect(seen).toEqual([
          {
            scope,
            input: "/workspace/.env",
            reason: "/workspace/.env: potentially sensitive file",
          },
        ])
    }
  })
})
