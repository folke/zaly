import type { Message, ProviderRequest } from "@zaly/ai"

import { defineTool, Model, stringifyContent } from "@zaly/ai"
import { Type } from "typebox"
import { describe, expect, test } from "vitest"
import { MemoryStore } from "../src/session/index.ts"
import { loadAgent, mockModel, runAgent, throwingModel } from "./helpers.ts"

const Add = defineTool({
  call: ({ a, b }) => ({ content: [{ format: "json", text: String(a + b), type: "text" }] }),
  name: "add",
  params: () => Type.Object({ a: Type.Number(), b: Type.Number() }),
})

describe("Agent — no tool calls", () => {
  test("uses the session id for conversation identity and provider caching", async () => {
    const model = mockModel([
      [{ finishReason: "stop", type: "finish", usage: { input: 10, output: 2 } }],
    ])
    const agent = await loadAgent({ messages: [{ content: "hi", role: "user" }], model })
    let cacheKey: string | undefined
    let sessionId: string | undefined
    agent.on("context", (ctx) => {
      cacheKey = ctx.cacheKey
      sessionId = ctx.sessionId
    })

    await agent.run()

    expect(cacheKey).toBe(agent.ctx.session.id)
    expect(sessionId).toBe(agent.ctx.session.id)
  })

  test("keeps conversation identity across turns, compaction, and resume", async () => {
    const finish = {
      finishReason: "stop",
      type: "finish",
      usage: { input: 10, output: 2 },
    } as const
    const model = mockModel([
      [{ delta: "Hello", type: "text-delta" }, finish],
      [{ delta: "Summary", type: "text-delta" }, finish],
      [{ delta: "Next", type: "text-delta" }, finish],
      [{ delta: "Resumed", type: "text-delta" }, finish],
    ])
    const requests: ProviderRequest[] = []
    const stream = model.provider.stream
    model.provider.stream = (req) => {
      requests.push(req)
      return stream(req)
    }
    const store = new MemoryStore()
    const agent = await loadAgent({
      compaction: { keepTokens: 0 },
      messages: [{ content: "hi", role: "user" }],
      model,
      session: { store },
    })
    await agent.run()
    await agent.compact()
    agent.send({ content: "next", role: "user" })
    await agent.run()
    const resumed = await loadAgent({ model, session: { store } })
    resumed.send({ content: "continue", role: "user" })
    await resumed.run()

    expect(requests).toHaveLength(4)
    expect(requests.map((r) => r.ctx.sessionId)).toEqual(Array(4).fill(agent.session.id))
    expect(resumed.session.id).toBe(agent.session.id)
    expect(requests[1].opts.caching).toBe(false)
  })

  test("completes in one step when the model stops", async () => {
    const model = mockModel([
      [
        { delta: "Hello!", type: "text-delta" },
        { finishReason: "stop", type: "finish", usage: { input: 10, output: 2 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "hi", role: "user" }],
      model,
    })
    expect(result.steps).toBe(1)
    expect(result.stopReason).toBe("natural")
    expect(result.messages.at(-1)?.role).toBe("assistant")
  })
})

describe("Agent — effective reasoning", () => {
  test("context and model changes expose the effective effort without losing the preference", async () => {
    const base = mockModel([])
    const always = new Model({
      id: base.id,
      provider: base.provider,
      spec: {
        ...base.spec,
        reasoning: true,
        reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }],
      },
    })
    const agent = await loadAgent({ model: always, request: { reasoning: "off" } })
    expect(agent.ctx.reasoning).toBe("low")
    const changes: string[] = []
    agent.ctx.on("reasoning", ({ reasoning }) => {
      changes.push(reasoning)
    })
    const toggle = new Model({
      id: base.id,
      provider: base.provider,
      spec: {
        ...base.spec,
        reasoning: true,
        reasoning_options: [
          { type: "toggle" },
          { type: "effort", values: ["low", "medium", "high"] },
        ],
      },
    })
    agent.ctx.model = toggle
    expect(agent.ctx.reasoning).toBe("off")
    expect(changes).toEqual(["off"])
    agent.ctx.reasoning = "max"
    expect(agent.ctx.reasoning).toBe("high")
    expect(changes).toEqual(["off", "high"])
  })
})

describe("Agent — tool-calls loop", () => {
  test("executes a tool call and continues until natural stop", async () => {
    const model = mockModel([
      [
        { params: { a: 2, b: 3 }, id: "call_1", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 10, output: 5 } },
      ],
      [
        { delta: "The answer is 5.", type: "text-delta" },
        { finishReason: "stop", type: "finish", usage: { input: 15, output: 8 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "what is 2+3?", role: "user" }],
      model,
      tools: [Add],
    })
    expect(result.steps).toBe(2)
    expect(result.stopReason).toBe("natural")
    const roles = result.messages.map((m) => m.role)
    expect(roles).toEqual(["user", "assistant", "tool", "assistant"])
    const toolMsg = result.messages[2] as Message<"tool">
    expect(toolMsg.content[0].content).toEqual([{ format: "json", text: "5", type: "text" }])
    expect(toolMsg.content[0].isError).toBe(false)
  })

  test("surfaces an unknown-tool error to the model and keeps going", async () => {
    const model = mockModel([
      [
        { params: {}, id: "c1", name: "mystery", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 5, output: 3 } },
      ],
      [
        { delta: "sorry", type: "text-delta" },
        { finishReason: "stop", type: "finish", usage: { input: 8, output: 1 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model,
      tools: [Add],
    })
    const toolMsg = result.messages[2] as Message<"tool">
    expect(toolMsg.content[0].isError).toBe(true)
    expect(stringifyContent(toolMsg.content[0].content)).toMatch(/UNKNOWN_TOOL|mystery/)
  })

  test("stops after maxSteps even if the model keeps calling tools", async () => {
    const model = mockModel([
      [
        { params: { a: 1, b: 1 }, id: "c1", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        { params: { a: 1, b: 1 }, id: "c2", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "loop", role: "user" }],
      model,
      stop: { maxSteps: 2 },
      tools: [Add],
    })
    expect(result.steps).toBe(2)
    expect(result.stopReason).toBe("max-steps")
  })
})

describe("Agent — usage accumulation", () => {
  test("totalUsage sums across all streams; usage is the last step's", async () => {
    const model = mockModel([
      [
        { params: { a: 1, b: 1 }, id: "c1", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 10, output: 5 } },
      ],
      [
        { delta: "ok", type: "text-delta" },
        { finishReason: "stop", type: "finish", usage: { input: 20, output: 3 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model,
      tools: [Add],
    })
    expect(result.totalUsage).toEqual({ input: 30, output: 8 })
    expect(result.usage.input).toEqual(20)
    expect(result.usage.output).toEqual(3)
  })
})

describe("Agent — token budget", () => {
  test("stops with token-budget when summed usage exceeds the cap", async () => {
    const model = mockModel([
      [
        { params: { a: 1, b: 1 }, id: "c1", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 60, output: 30 } },
      ],
      [
        { params: { a: 1, b: 1 }, id: "c2", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 80, output: 40 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model,
      stop: { tokenBudget: 80 },
      tools: [Add],
    })
    expect(result.stopReason).toBe("token-budget")
    expect(result.steps).toBe(1)
  })
})

describe("Agent — max tool errors", () => {
  test("stops after N consecutive failing tool calls", async () => {
    const model = mockModel([
      [
        { params: {}, id: "c1", name: "missing", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        { params: {}, id: "c2", name: "missing", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        { params: {}, id: "c3", name: "missing", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model,
      stop: {
        // Disable loop detection so repeated identical failing calls
        // don't trip "loop-detected" before the error cap fires.
        loopConsecutive: Infinity,
        loopWindowRepeats: Infinity,
        maxToolErrors: 3,
      },
      tools: [Add],
    })
    expect(result.stopReason).toBe("max-tool-errors")
    expect(result.steps).toBe(3)
  })

  test("a successful tool call resets the consecutive counter", async () => {
    const model = mockModel([
      [
        { params: {}, id: "c1", name: "missing", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        { params: { a: 1, b: 2 }, id: "c2", name: "add", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        { params: {}, id: "c3", name: "missing", type: "tool-call" },
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        { delta: "ok", type: "text-delta" },
        { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model,
      stop: { maxToolErrors: 2 },
      tools: [Add],
    })
    expect(result.stopReason).toBe("natural")
  })
})

describe("Agent — context overflow", () => {
  test("detects overflow from a thrown stream error", async () => {
    // `compaction.auto: false` opts out of the auto-recovery path so the
    // test focuses on detection — that the overflow pattern is matched
    // and surfaces as `context-overflow` rather than `error`.
    const result = await runAgent({
      compaction: { enabled: false },
      messages: [{ content: "go", role: "user" }],
      model: throwingModel("This model's maximum context length is 8192 tokens."),
    })
    expect(result.stopReason).toBe("context-overflow")
  })

  test("detects silent overflow against contextLimit", async () => {
    const model = mockModel([
      [{ finishReason: "stop", type: "finish", usage: { input: 9000, output: 5 } }],
    ])
    const result = await runAgent({
      compaction: { enabled: false },
      contextLimit: 8000,
      messages: [{ content: "go", role: "user" }],
      model,
    })
    expect(result.stopReason).toBe("context-overflow")
  })

  test("genuine errors surface as stopReason: error", async () => {
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model: throwingModel("network down"),
    })
    expect(result.stopReason).toBe("error")
  })
})

function sameAddCall(id: string): {
  id: string
  name: "add"
  params: { a: number; b: number }
  type: "tool-call"
} {
  return { id, name: "add", params: { a: 1, b: 1 }, type: "tool-call" }
}

describe("Agent — loop detection", () => {
  test("stops with loop-detected after N identical consecutive calls", async () => {
    // Three iterations, each calling add(1,1) — trips loopConsecutive=3.
    const sameCall = sameAddCall
    const model = mockModel([
      [
        sameCall("c1"),
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        sameCall("c2"),
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
      [
        sameCall("c3"),
        { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
      ],
    ])
    const result = await runAgent({
      messages: [{ content: "go", role: "user" }],
      model,
      stop: { loopConsecutive: 3 },
      tools: [Add],
    })
    expect(result.stopReason).toBe("loop-detected")
  })
})

test.each(["stop", "status"])("%s listeners can immediately start the next run", async (event) => {
  const finish = {
    finishReason: "stop" as const,
    type: "finish" as const,
    usage: { input: 1, output: 1 },
  }
  const agent = await loadAgent({
    messages: [{ content: "first", role: "user" }],
    model: mockModel([
      [{ delta: "first answer", type: "text-delta" }, finish],
      [{ delta: "second answer", type: "text-delta" }, finish],
    ]),
  })
  let replied = false
  const reply = () => {
    if (replied) return
    replied = true
    agent.send({ content: "second", role: "user" })
  }
  if (event === "stop") agent.on("stop", reply)
  else
    agent.on("status", ({ status }) => {
      if (status === "idle") reply()
    })
  try {
    await agent.run()
    await agent.waitIdle()
    expect(agent.queued).toBe(0)
    expect(
      agent.messages
        .filter((m) => m.role === "assistant")
        .map((m) =>
          typeof m.content === "string"
            ? m.content
            : m.content
                .filter((part) => part.type === "text")
                .map((part) => part.text)
                .join("\n")
        )
    ).toEqual(["first answer", "second answer"])
  } finally {
    await agent.dispose()
  }
})
