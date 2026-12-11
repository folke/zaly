import type { Message } from "@zaly/ai"

import { defineTool } from "@zaly/ai"
import { Type } from "typebox"
import { expect, test, vi } from "vitest"
import { loadAgent, mockModel } from "./helpers.ts"

const finish = { finishReason: "stop", type: "finish", usage: { input: 2, output: 1 } } as const

test("assistant lifecycle exposes detached updates and awaits end mutation before persistence", async () => {
  const release = Promise.withResolvers<void>()
  const updated = Promise.withResolvers<void>()
  const order: string[] = []
  const snapshots: Readonly<Message>[] = []
  const legacy = vi.fn(async () => {
    updated.resolve()
    await release.promise
  })
  const agent = await loadAgent({
    messages: [{ content: "prompt", role: "user" }],
    model: mockModel([
      [{ delta: "a", type: "text-delta" }, { delta: "b", type: "text-delta" }, finish],
    ]),
    onUpdate: legacy,
  })
  agent.on("message-start", async ({ message }) => {
    await Promise.resolve()
    expect(message).toEqual({ content: "", role: "assistant" })
    order.push("start")
  })
  agent.on("message-update", ({ message }) => {
    snapshots.push(message)
    order.push("update")
  })
  agent.on("message-end", async (event) => {
    expect(agent.messages).toHaveLength(1)
    expect(event.message.role).toBe("assistant")
    expect(event.message.meta?.finishReason).toBe("stop")
    await Promise.resolve()
    event.message.content = "transformed"
    order.push("end")
  })
  try {
    const running = agent.step()
    await updated.promise
    expect(order).not.toContain("end")
    release.resolve()
    const result = await running
    expect(result.kind).toBe("natural")
    expect(order).toEqual(["start", "update", "update", "end"])
    expect(legacy).toHaveBeenCalledTimes(2)
    expect(snapshots.map((message) => message.content)).toEqual([
      [{ text: "a", type: "text" }],
      [{ text: "ab", type: "text" }],
    ])
    expect(result.message?.content).toBe("transformed")
    expect(agent.messages.at(-1)?.content).toBe("transformed")
  } finally {
    release.resolve()
    await agent.dispose()
  }
})

test("empty responses still have start/end, without update events", async () => {
  const agent = await loadAgent({ model: mockModel([[finish]]) })
  const events: string[] = []
  agent.on("message-start", () => {
    events.push("start")
  })
  agent.on("message-update", () => {
    events.push("update")
  })
  agent.on("message-end", () => {
    events.push("end")
  })
  try {
    await agent.step()
    expect(events).toEqual(["start", "end"])
  } finally {
    await agent.dispose()
  }
})

test("message-end replacement is chained and precedes tool-call processing", async () => {
  const execute = vi.fn(() => "executed")
  const tool = defineTool({ name: "work", params: () => Type.Object({}), call: execute })
  const agent = await loadAgent({
    model: mockModel([
      [
        { id: "call", name: "work", params: {}, type: "tool-call" },
        { ...finish, finishReason: "tool-calls" },
      ],
    ]),
    tools: [tool],
  })
  agent.on("message-end", (event) => {
    if (event.message.role !== "assistant") return
    event.message = { ...event.message, content: "replacement" }
  })
  const observed: string[] = []
  agent.on("message-end", ({ message }) => {
    if (typeof message.content === "string") observed.push(message.content)
  })
  try {
    const result = await agent.step()
    expect(result.kind).toBe("natural")
    expect(observed).toEqual(["replacement"])
    expect(execute).not.toHaveBeenCalled()
    expect(agent.messages.at(-1)?.content).toBe("replacement")
    expect(agent.tasks.info()).toEqual([])
  } finally {
    await agent.dispose()
  }
})

test("a changed role is rejected without persisting the provider message", async () => {
  const agent = await loadAgent({
    model: mockModel([[{ delta: "original", type: "text-delta" }, finish]]),
  })
  agent.on("message-end", (event) => {
    Reflect.set(event.message, "role", "user")
  })
  try {
    const result = await agent.step()
    expect(result.kind).toBe("error")
    expect(result.error).toMatchObject({ code: "INVALID_MESSAGE" })
    expect(agent.messages).toEqual([])
  } finally {
    await agent.dispose()
  }
})

test("stream failures have a start but no successful end or persisted assistant message", async () => {
  const agent = await loadAgent({
    model: mockModel([[{ type: "error", error: new Error("stream failed") }]]),
  })
  const start = vi.fn()
  const end = vi.fn()
  agent.on("message-start", start)
  agent.on("message-end", end)
  try {
    const result = await agent.step()
    expect(result.kind).toBe("error")
    expect(start).toHaveBeenCalledOnce()
    expect(end).not.toHaveBeenCalled()
    expect(agent.messages).toEqual([])
  } finally {
    await agent.dispose()
  }
})

test.each(["inject", "append"] as const)(
  "%s messages have awaited start/end and persist same-role replacements",
  async (mode) => {
    const agent = await loadAgent({ model: mockModel([[finish]]) })
    const queued: Message[] = [
      { role: "user", content: "queued user" },
      { role: "system", kind: "report", content: "queued custom" },
      { role: "assistant", content: "queued assistant" },
    ]
    const events: string[] = []
    agent.on("message-start", ({ message, signal }) => {
      events.push(`start:${message.role}`)
      if (typeof message.content === "string" && message.content.startsWith("queued")) {
        expect(signal).toBeUndefined()
        Reflect.set(message, "content", "preview-only mutation")
      }
    })
    agent.on("message-end", async (event) => {
      events.push(`end:${event.message.role}`)
      if (event.message.role === "tool" || typeof event.message.content !== "string") return
      if (!event.message.content.startsWith("queued")) return
      expect(event.message.meta).toBeUndefined()
      await Promise.resolve()
      event.message = { ...event.message, content: `${event.message.content} transformed` }
    })
    agent.on("message-update", () => {
      events.push("update")
    })
    agent.on("context", ({ messages }) => {
      expect(messages.map((message) => message.content)).toEqual([
        "queued user transformed",
        "queued custom transformed",
        "queued assistant transformed",
      ])
    })
    try {
      agent.send(queued, { mode, run: false })
      expect(events).toEqual([])
      await agent.run()
      expect(events).toEqual([
        "start:user",
        "end:user",
        "start:system",
        "end:system",
        "start:assistant",
        "end:assistant",
        "start:assistant",
        "end:assistant",
      ])
      expect(
        agent.messages
          .slice(0, 3)
          .map((message) => ({ role: message.role, content: message.content, kind: message.kind }))
      ).toEqual([
        { role: "user", content: "queued user transformed", kind: undefined },
        { role: "system", content: "queued custom transformed", kind: "report" },
        { role: "assistant", content: "queued assistant transformed", kind: undefined },
      ])
    } finally {
      await agent.dispose()
    }
  }
)

test("queued message replacements must preserve the original role", async () => {
  const agent = await loadAgent({ model: mockModel([[finish]]) })
  agent.on("message-end", (event) => {
    if (event.message.role === "user") event.message = { role: "system", content: "wrong role" }
  })
  try {
    agent.send({ role: "user", content: "queued" }, { mode: "append", run: false })
    expect(await agent.run()).toBe("error")
    expect(agent.lastStop?.error).toMatchObject({ code: "INVALID_MESSAGE" })
    expect(agent.messages).toEqual([])
  } finally {
    await agent.dispose()
  }
})

test("tool-batch results emit message events and return/persist the final replacement without replaying history", async () => {
  const tool = defineTool({ name: "work", params: () => Type.Object({}), call: () => "done" })
  const agent = await loadAgent({
    messages: [{ content: "initial", role: "user" }],
    model: mockModel([
      [
        { id: "call", name: "work", params: {}, type: "tool-call" },
        { ...finish, finishReason: "tool-calls" },
      ],
      [finish],
    ]),
    tools: [tool],
  })
  const roles: string[] = []
  agent.on("message-start", ({ message }) => {
    roles.push(message.role)
  })
  agent.on("message-end", (event) => {
    roles.push(event.message.role)
    if (event.message.role !== "tool") return
    event.message = {
      ...event.message,
      content: event.message.content.map((part) => ({
        ...part,
        content: "transformed tool result",
      })),
    }
  })
  try {
    const step = await agent.step()
    if (step.kind !== "tool-calls") throw new Error("expected tool-calls step")
    expect(step.toolMessage?.content).toMatchObject([
      { id: "call", name: "work", content: "transformed tool result" },
    ])
    expect(agent.messages.at(-1)).toMatchObject(step.toolMessage!)
    await agent.run()
    expect(roles).toEqual(["assistant", "assistant", "tool", "tool", "assistant", "assistant"])
    expect(agent.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ])
  } finally {
    await agent.dispose()
  }
})
