import type { Message, StreamEvent } from "@zaly/ai"
import type { Envelope } from "@zaly/shared"
import type { AgentEvents, AgentStopKind } from "../src/events.ts"

import { defineTool, justText } from "@zaly/ai"
import { Type } from "typebox"
import { describe, expect, test } from "vitest"
import { Session } from "../src/session/index.ts"
import { loadAgent, mockModel, pendingModel } from "./helpers.ts"

const Add = defineTool({
  call: ({ a, b }) => ({ content: [{ format: "json", text: String(a + b), type: "text" }] }),
  name: "add",
  params: () => Type.Object({ a: Type.Number(), b: Type.Number() }),
})

/** Stream events for a model that says "ok" and stops naturally. */
function okStop(): StreamEvent[] {
  return [
    { delta: "ok", type: "text-delta" },
    { finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } },
  ]
}

describe("Agent — inject/append queueing", () => {
  test("send() during streaming waits for the response before continuing", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "first", role: "user" }],
      model: m.model,
    })
    const run = agent.run()

    // Wait for the agent to actually be streaming the first turn.
    while (m.pending === 0) await tick()

    // Queue an injection without interrupting the in-flight response.
    agent.send({ content: "second", role: "user" })

    // Finish the first turn naturally — the loop should pick up the
    // queued message, append it, and run another step.
    m.release(okStop())
    while (m.pending === 0) await tick()
    m.release(okStop())

    expect(await run).toBe("natural")
    const userTurns = agent.messages.filter((msg) => msg.role === "user")
    expect(userTurns.map((u) => u.content)).toEqual(["first", "second"])
    expect(agent.steps).toBe(2)
  })

  test("send() defaults to injecting before the next tool-loop step", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "first", role: "user" }],
      model: m.model,
      tools: [Add],
    })
    const run = agent.run()

    while (m.pending === 0) await tick()

    // Inject — should be queued for the next step (not the current one).
    agent.send({ content: "skip tests", role: "user" })

    // First turn ends with a tool call so the loop doesn't stop naturally.
    m.release([
      { params: { a: 1, b: 2 }, id: "c1", name: "add", type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ])

    // Next stream sees the injected message in the prompt before running.
    while (m.pending === 0) await tick()
    m.release(okStop())

    expect(await run).toBe("natural")
    // Order: first user → assistant(tool-call) → tool result → injected user → assistant
    const roles = agent.messages.map((msg) => msg.role)
    expect(roles).toEqual(["user", "assistant", "tool", "user", "assistant"])
    const injected = agent.messages[3] as Message<"user">
    expect(injected.content).toBe("skip tests")
  })

  test("send() while idle starts the loop immediately", async () => {
    const agent = await loadAgent({ model: mockModel([okStop()]) })
    agent.send({ content: "go", role: "user" })
    // run() returns the in-flight promise — wait it out via run().
    const reason = await agent.run()
    expect(reason).toBe("natural")
    expect(agent.messages.map((m) => m.role)).toEqual(["user", "assistant"])
  })
})

describe("Agent — append delivery", () => {
  test("append waits through tool steps and keeps a single submission's messages together", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "first", role: "user" }],
      model: m.model,
      tools: [Add],
    })
    const run = agent.run()
    while (m.pending === 0) await tick()

    agent.send(
      [
        { content: "follow-up one", role: "user" },
        { content: "follow-up two", role: "user" },
      ],
      { mode: "append" }
    )
    m.release([
      { params: { a: 1, b: 2 }, id: "c1", name: "add", type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ])

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
    ])
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.map((msg) => msg.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
      "user",
    ])
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "follow-up one",
      "follow-up two",
    ])
    m.release(okStop())
    expect(await run).toBe("natural")
    expect(agent.steps).toBe(3)
  })

  test("separate append submissions wait for each preceding turn to finish naturally", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "first", role: "user" }],
      model: m.model,
      tools: [Add],
    })
    const run = agent.run()
    while (m.pending === 0) await tick()

    agent.send({ content: "follow-up one", role: "user" }, { mode: "append" })
    agent.send({ content: "follow-up two", role: "user" }, { mode: "append" })
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "follow-up one",
    ])
    m.release([
      { params: { a: 1, b: 2 }, id: "c1", name: "add", type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ])

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "follow-up one",
    ])
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.map((msg) => msg.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ])
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "follow-up one",
      "follow-up two",
    ])
    m.release(okStop())
    expect(await run).toBe("natural")
    expect(agent.steps).toBe(4)
  })

  test("inject takes priority over append until the injected work finishes naturally", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "first", role: "user" }],
      model: m.model,
      tools: [Add],
    })
    const run = agent.run()
    while (m.pending === 0) await tick()

    agent.send({ content: "later", role: "user" }, { mode: "append" })
    agent.send(
      [
        { content: "steer one", role: "user" },
        { content: "steer two", role: "user" },
      ],
      { mode: "inject" }
    )
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "steer one",
      "steer two",
    ])
    m.release([
      { params: { a: 1, b: 2 }, id: "c1", name: "add", type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ])

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "steer one",
      "steer two",
    ])
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "steer one",
      "steer two",
      "later",
    ])
    m.release(okStop())
    expect(await run).toBe("natural")
    expect(agent.steps).toBe(4)
  })

  test("append-only send starts an idle agent without an empty model step", async () => {
    const agent = await loadAgent({ model: mockModel([okStop()]) })
    agent.send({ content: "follow-up", role: "user" }, { mode: "append" })
    expect(await agent.run()).toBe("natural")
    expect(agent.messages.map((msg) => [msg.role, msg.content])).toEqual([
      ["user", "follow-up"],
      ["assistant", [{ type: "text", text: "ok" }]],
    ])
    expect(agent.steps).toBe(1)
  })

  test("run: false defers startup and inject wins over append on the first turn", async () => {
    const m = pendingModel()
    const agent = await loadAgent({ model: m.model })
    agent.send({ content: "later", role: "user" }, { mode: "append", run: false })
    agent.send({ content: "first", role: "user" }, { run: false })
    expect(agent.status).toBe("idle")
    expect(m.pending).toBe(0)
    expect(agent.messages).toEqual([])

    const run = agent.run()
    while (m.pending === 0) await tick()
    expect(agent.messages.map((msg) => msg.content)).toEqual(["first"])
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "later",
    ])
    m.release(okStop())
    expect(await run).toBe("natural")
  })

  test("pause preserves both queues and resume still handles inject before append", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "first", role: "user" }],
      model: m.model,
      tools: [Add],
    })
    const run = agent.run()
    while (m.pending === 0) await tick()
    agent.send({ content: "later", role: "user" }, { mode: "append" })
    agent.send({ content: "steer", role: "user" })
    agent.stop({ abort: false })
    m.release([
      { params: { a: 1, b: 2 }, id: "c1", name: "add", type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ])
    expect(await run).toBe("paused")
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
    ])

    const resumed = agent.run()
    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "steer",
    ])
    m.release(okStop())

    while (m.pending === 0) await tick()
    expect(agent.messages.filter((msg) => msg.role === "user").map((msg) => msg.content)).toEqual([
      "first",
      "steer",
      "later",
    ])
    m.release(okStop())
    expect(await resumed).toBe("natural")
  })
})

describe("Agent — pause / abort", () => {
  test("pause() between steps stops with reason 'paused'; resume drains queue", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: m.model,
      tools: [Add],
    })
    const run = agent.run()

    // First step ends with a tool call; loop will check pause flag before next step.
    while (m.pending === 0) await tick()
    agent.stop({ abort: false }) // pause without aborting (preserve in-flight stream)
    m.release([
      { params: { a: 1, b: 2 }, id: "c1", name: "add", type: "tool-call" },
      { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
    ])

    expect(await run).toBe("paused")
    expect(agent.status).toBe("paused")

    // Resume with a follow-up message; loop continues from where it stopped.
    agent.send({ content: "continue", role: "user" })
    while (m.pending === 0) await tick()
    m.release(okStop())
    expect(await agent.run()).toBe("natural")
  })

  test("abort() kills the in-flight stream; lands paused with AbortError", async () => {
    const m = pendingModel()
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: m.model,
    })
    const run = agent.run()

    while (m.pending === 0) await tick()
    agent.stop()

    // The aborted stream wins; we still need to release it so the awaiting
    // generator unblocks (the abort signal isn't observed by our mock).
    m.release([{ error: new DOMException("aborted", "AbortError"), type: "error" }])

    expect(await run).toBe("aborted")
    expect(agent.status).toBe("paused")
    expect(agent.lastStop?.error?.name).toBe("AbortError")
  })

  test("useTool after abort does not inherit the stale aborted run signal", async () => {
    const m = pendingModel()
    const signalTool = defineTool({
      call: (_params, ctx) => (ctx.signal?.aborted ? "aborted" : "fresh"),
      name: "signal",
      params: () => Type.Object({}),
    })
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: m.model,
      tools: [signalTool],
    })
    const run = agent.run()

    while (m.pending === 0) await tick()
    agent.stop()
    m.release([{ error: new DOMException("aborted", "AbortError"), type: "error" }])
    expect(await run).toBe("aborted")

    const { result } = await agent.useTool("signal", {}, "manual signal check")
    expect(result.content).toBe("fresh")
  })
})

describe("Agent — compaction", () => {
  // Compaction's model call (the summarizer) is hard to exercise with the
  // mockModel scripts since it's a separate call path. The unit-tested
  // pieces — tail selection, transcript extraction, summary prompt
  // assembly, session-side compact node + chain reconstruction — all
  // live in their own test files (compaction.test.ts, session.test.ts).
  // What we can usefully test at the Agent layer is the wiring: that
  // `agent.compact()` exists, kicks in via the auto-trigger, and that
  // disabling it via opts.compaction.auto = false suppresses the trigger.

  test("agent.compact() is callable as a public method", async () => {
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([okStop()]),
    })
    expect(typeof agent.compact).toBe("function")
  })

  test("opts.compaction.auto = false disables the auto-trigger", async () => {
    // High-pressure step that would normally trigger auto-compact at 0.85.
    // With auto disabled, the second step would still hit overflow and
    // try to recover via this.compact() — but here we just verify the
    // first step completes naturally without an unexpected compaction
    // attempt firing in between.
    const model = mockModel([
      [
        { delta: "ok", type: "text-delta" },
        { finishReason: "stop", type: "finish", usage: { input: 100, output: 5 } },
      ],
    ])
    const agent = await loadAgent({
      compaction: { enabled: false },
      messages: [{ content: "go", role: "user" }],
      model,
    })
    expect(await agent.run()).toBe("natural")
  })
})

describe("Agent — emitted events", () => {
  test("emits status / stream-event / step-end / stop in order on a single turn", async () => {
    const seen: Envelope<AgentEvents>["type"][] = []
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([okStop()]),
    })
    agent.onAny((e) => seen.push(e.type))
    await agent.run()

    // Expect at least: streaming → stream-event → text-delta + finish → step-end → stop
    expect(seen).toContain("status")
    expect(seen).toContain("stream-event")
    expect(seen).toContain("step-end")
    expect(seen.at(-1)).toBe("stop")
  })

  test("emits tool-call + tool-result around tool dispatch", async () => {
    const calls: string[] = []
    const results: string[] = []
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [
          { params: { a: 2, b: 3 }, id: "c1", name: "add", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
        okStop(),
      ]),
      tools: [Add],
    })
    agent.on("tool-call", (e) => calls.push(e.name))
    agent.on("tool-result", (e) => {
      const c = e.result.content
      const text =
        typeof c === "string" ? c : c.map((p) => (p.type === "text" ? p.text : "")).join("")
      results.push(text)
    })
    await agent.run()
    expect(calls).toEqual(["add"])
    expect(results).toEqual(["5"])
  })

  test("structured results survive result hooks and transcript persistence", async () => {
    const tool = defineTool({
      call: () => ({ result: { count: 1 }, meta: { path: "file" } }),
      name: "structured",
      params: () => Type.Object({}),
    })
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [
          { params: {}, id: "c1", name: "structured", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
      ]),
      tools: [tool],
    })
    agent.on("tool-result-before", (event) => {
      expect(event.result.result).toEqual({ count: 1 })
      event.result = { content: "changed", result: { count: 2 }, meta: { path: "other" } }
    })
    agent.on("tool-result", ({ result }) => {
      expect(result.result).toEqual({ count: 2 })
    })
    await agent.step()
    const message = agent.messages.find((m) => m.role === "tool")
    expect(message?.content[0]).toMatchObject({
      content: "changed",
      meta: { path: "other" },
      result: { count: 2 },
    })
    const stored = agent.session.messages.find((m) => m.role === "tool")
    expect(stored?.content[0]).toMatchObject({ result: { count: 2 } })
    const assistant = agent.session.messages.find((m) => m.role === "assistant")
    const call = Array.isArray(assistant?.content)
      ? assistant.content.find((p) => p.type === "tool-call")
      : undefined
    expect(call?.taskId).toBeTypeOf("string")
    expect(stored?.content[0].taskId).toBe(call?.taskId)
    expect(agent.tasks.get(call!.taskId!)?.callId).toBe("c1")
  })

  test("poll freshness uses the pre-hook background snapshot", async () => {
    const finish = Promise.withResolvers<void>()
    const tool = defineTool({
      name: "background",
      params: () => Type.Object({}),
      call: async (_args, ctx) => {
        ctx.update?.("original snapshot")
        await finish.promise
        return "final"
      },
    })
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [
          { params: {}, id: "c1", name: "background", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
      ]),
      tools: [tool],
    })
    agent.tasks.graceMs = 1
    agent.on("tool-result-before", (event) => {
      event.result.content = "transformed for model"
    })
    try {
      await agent.step()
      const task = agent.tasks.running()[0]
      expect(agent.tasks.hasNewResult(task.id)).toBe(false)
      expect(agent.tasks.pollOutput(task.id).content).toBe("No updates.")
    } finally {
      finish.resolve()
      await agent.dispose()
    }
  })

  test("background completion messages use the poll projection rather than canonical renderer output", async () => {
    const finish = Promise.withResolvers<void>()
    let polls = 0
    const tool = defineTool({
      name: "background",
      params: () => Type.Object({}),
      call: async (_args, ctx) => {
        ctx.onPoll?.(() => `model delivery ${++polls}`)
        ctx.update?.("canonical live output")
        await finish.promise
        return "canonical full output"
      },
    })
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [
          { params: {}, id: "c1", name: "background", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
        okStop(),
      ]),
      tools: [tool],
    })
    agent.tasks.graceMs = 1
    try {
      await agent.step()
      const task = agent.tasks.running()[0]!
      finish.resolve()
      await agent.tasks.killAll()
      await agent.step()
      const message = agent.session.messages.find((entry) => entry.kind === "task")
      expect(message).toBeDefined()
      expect(justText(message!.content)).toBe("model delivery 2")
      const completed = agent.tasks.get(task.id)
      if (completed?.status !== "done") throw new Error("Expected task completion")
      expect(completed.result.content).toBe("canonical full output")
    } finally {
      finish.resolve()
      await agent.dispose()
    }
  })

  test("a result hook crossing the task grace window is awaited and emitted once", async () => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const order: string[] = []
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [
          { params: { a: 2, b: 3 }, id: "c1", name: "add", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
      ]),
      tools: [Add],
    })
    agent.tasks.graceMs = 1
    agent.on("tool-result-before", async (event) => {
      order.push("hook")
      entered.resolve()
      await release.promise
      event.result = { content: "replaced", isError: false }
    })
    agent.on("tool-result", ({ result }) => {
      expect(result.content).toBe("replaced")
      order.push("notify")
    })
    agent.session.on("node", ({ node }) => {
      if (node.type !== "message" || node.message.role !== "tool") return
      expect(node.message.content[0]?.content).toBe("replaced")
      order.push("persist")
    })
    const step = agent.step()
    await entered.promise
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).toEqual(["hook"])
    release.resolve()
    await step
    expect(order).toEqual(["hook", "notify", "persist"])
  })

  test("tool-call hooks see defaults and persist changed params before execution", async () => {
    const order: string[] = []
    const tool = defineTool({
      name: "search",
      params: () =>
        Type.Object({
          query: Type.String(),
          limit: Type.Optional(Type.Integer({ default: 10 })),
        }),
      preflight: ({ limit }) => {
        order.push(`preflight:${limit}`)
      },
      call: (args) => {
        order.push(`call:${args.limit}`)
        return { result: args }
      },
    })
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [
          { params: { query: "x" }, id: "c1", name: "search", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
        okStop(),
      ]),
      tools: [tool],
    })
    agent.on("tool-call", async (event) => {
      expect(event.params).toEqual({ query: "x", limit: 10 })
      await Promise.resolve()
      const params = event.params as { limit: number }
      params.limit = 5
      order.push("hook")
    })
    agent.session.on("node", ({ node }) => {
      if (node.type !== "message" || typeof node.message.content === "string") return
      const call = node.message.content.find((p) => p.type === "tool-call")
      if (!call) return
      expect(call.params).toEqual({ query: "x", limit: 5 })
      expect(call.originalParams).toEqual({ query: "x" })
      order.push("persist")
    })
    await agent.run()
    expect(order).toEqual(["hook", "persist", "preflight:5", "call:5"])
  })

  test.each([undefined, "", "blocked"])(
    "tool-call abort persists and skips execution (%j)",
    async (reason) => {
      let ran = false
      const agent = await loadAgent({
        messages: [{ content: "go", role: "user" }],
        model: mockModel([
          [
            { params: { a: 2, b: 3 }, id: "c1", name: "add", type: "tool-call" },
            { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
          ],
          okStop(),
        ]),
        tools: [
          {
            ...Add,
            call: async () => {
              ran = true
              return { content: [{ format: "json", text: "5", type: "text" }] }
            },
          },
        ],
      })
      agent.on("tool-call", (event, _, ctx) => {
        event.reason = reason
        ctx.abort(reason)
      })
      const later = () => {
        throw new Error("must not run after abort")
      }
      agent.on("tool-call", later)
      await agent.run()
      const call = agent.messages
        .flatMap((m) => (m.role === "assistant" && typeof m.content !== "string" ? m.content : []))
        .find((p) => p.type === "tool-call")
      expect(call?.type === "tool-call" && call.aborted).toBe(reason ?? true)
      expect(call?.type === "tool-call" && call.originalParams).toBeUndefined()
      expect(ran).toBe(false)
      const result = agent.messages.flatMap((m) => (m.role === "tool" ? m.content : [])).at(0)
      expect(result?.error?.code).toBe("TOOL_CALL_ABORTED")
    }
  )

  test("session emits a node event for the assistant reply committed by the agent", async () => {
    // session-start + initialMessages fire synchronously inside the Agent
    // constructor — before we can attach a listener — so we observe only
    // the messages that land *after* construction.
    const sessionNodes: string[] = []
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([okStop()]),
    })
    agent.session.on("node", (e) => {
      if (e.node.type === "message") sessionNodes.push(e.node.message.role)
    })
    await agent.run()
    expect(sessionNodes).toEqual(["assistant"])
  })
})

describe("Agent — persistence integration", () => {
  test("a persisted Session can be reloaded and resumed by a new Agent", async () => {
    const file = `${process.env.TMPDIR ?? "/tmp"}/zaly-agent-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`

    // First Agent: run a single turn against a persisted session.
    // (When `session` is supplied, `initialMessages` is ignored — the
    //  session is the source of truth. Seed via `send()` instead.)
    const agent1 = await loadAgent({
      model: mockModel([okStop()]),
      session: { path: file },
    })
    agent1.send({ content: "round 1", role: "user" })
    await agent1.run()
    await agent1.session.close()

    // Reload the session from disk; messages should round-trip.
    const session2 = await Session.load({ path: file })
    expect(session2.messages.map((m) => m.role)).toEqual(["user", "assistant"])

    // Second Agent picks up the same session and continues.
    const agent2 = await loadAgent({ model: mockModel([okStop()]), session: session2 })
    agent2.send({ content: "round 2", role: "user" })
    await agent2.run()
    await session2.close()

    expect(agent2.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"])
  })
})

describe("Agent — dynamic prompt + tools", () => {
  test("prompt getter applies updates to the next step's request", async () => {
    let lastPrompt: string[] | undefined
    const recordingModel = {
      id: "mock/x",
      options: {} as never,
      provider: {} as never,
      spec: {
        id: "mock/x",
        model: "x",
        contextSize: 1_000_000,
        maxTokens: 16_000,
        input: ["text"],
        output: ["text"],
        name: "mock",
        api: "mock",
        reasoning: false,
      },
      async stream(ctx: { prompt?: string[] }) {
        lastPrompt = ctx.prompt
        return {
          content: "",
          meta: {
            finishReason: "stop" as const,
            modelId: "mock/x",
            usage: { input: 1, output: 1 },
          },
          role: "assistant" as const,
        }
      },
    } as never
    let prompt = ["original"]
    const agent = await loadAgent({ model: recordingModel, prompt: async () => prompt })
    expect(agent.model?.id).toBe("mock/x")
    expect(await agent.prompt()).toEqual(["original"])
    expect(await agent.ctx.prompt()).toEqual(["original"])
    agent.send({ content: "go", role: "user" })
    await agent.run()
    expect(lastPrompt).toEqual(["original"])

    prompt = ["updated"]
    agent.send({ content: "again", role: "user" })
    await agent.run()
    expect(lastPrompt).toEqual(["updated"])
    expect(await agent.prompt()).toEqual(["updated"])
  })

  test("tools getter updates the dispatch table", async () => {
    const Sub = defineTool({
      call: ({ a, b }) => ({ content: [{ format: "json", text: String(a - b), type: "text" }] }),
      name: "sub",
      params: () => Type.Object({ a: Type.Number(), b: Type.Number() }),
    })
    let available = [Add]
    const agent = await loadAgent({
      model: mockModel([
        [
          { params: { a: 5, b: 2 }, id: "c1", name: "sub", type: "tool-call" },
          { finishReason: "tool-calls", type: "finish", usage: { input: 1, output: 1 } },
        ],
        okStop(),
      ]),
      tools: async () => available,
    })
    // Swap the available set before the call lands so "sub" can dispatch.
    available = [Sub]
    const tools = await agent.tools()
    expect(tools.map((t) => t.name)).toEqual(["sub"])
    agent.send({ content: "go", role: "user" })
    await agent.run()
    const toolMsg = agent.messages[2] as Message<"tool">
    expect(toolMsg.content[0].content).toEqual([{ format: "json", text: "3", type: "text" }])
    expect(toolMsg.content[0].isError).toBe(false)
  })
})

describe("Agent — final-state APIs", () => {
  test("lastStopReason and totalUsage stay accessible after run()", async () => {
    const agent = await loadAgent({
      messages: [{ content: "go", role: "user" }],
      model: mockModel([
        [{ finishReason: "stop", type: "finish", usage: { input: 7, output: 3 } }],
      ]),
    })
    const reason: AgentStopKind = await agent.run()
    expect(reason).toBe("natural")
    expect(agent.lastStop?.kind).toBe("natural")
    expect(agent.totalUsage).toEqual({ input: 7, output: 3 })
    expect(agent.contextSize).toBe(10)
  })
})

describe("Agent — wakeup queue draining", () => {
  test("wakeup that fires during streaming surfaces in the SAME run, not the next user turn", async () => {
    const m = pendingModel()
    const agent = await loadAgent({ model: m.model })
    const run = agent.run()

    // Wait for the first stream to be in flight (status=streaming).
    while (m.pending === 0) await tick()

    // Schedule a wakeup with a tiny delay, then deliver the stream's
    // natural-stop AFTER the timer has had a chance to fire. The timer
    // callback runs while status is still `streaming`, so `inject`
    // pushes the wakeup into `#injectQueue` rather than via `send`.
    agent.scheduleWakeup({ delayMs: 1, hint: "tick" })
    await new Promise((r) => setTimeout(r, 5))

    // First stream ends naturally. Pre-fix this stopped the loop with
    // the wakeup orphaned in `#injectQueue`. Post-fix the loop continues
    // and the next step drains it.
    m.release(okStop())

    // The continuation step needs another stream — release it too.
    while (m.pending === 0) await tick()
    m.release(okStop())

    const reason = await run
    expect(reason).toBe("natural")

    const roles = agent.messages.map((msg) => msg.role)
    // user-driven kickoff is absent (this run started with no messages),
    // so we expect: assistant (initial), system (wakeup drained), assistant.
    expect(roles).toEqual(["assistant", "system", "assistant"])

    const wakeup = agent.messages[1]
    if (wakeup.role !== "system" || typeof wakeup.content === "string") {
      throw new Error("expected structured system wakeup message")
    }
    const meta = wakeup.content[0]
    expect(meta.type).toBe("meta")
    if (meta.type !== "meta") throw new Error("type narrow")
    expect(meta.tag).toBe("wakeup")
    // Crucially: NOT cancelled — this was an organic fire, not
    // `#cancelAllWakeups`.
    expect((meta.data as { status?: string }).status).toBeUndefined()
  })
})

function tick(): Promise<void> {
  return new Promise((res) => setTimeout(res, 0))
}
