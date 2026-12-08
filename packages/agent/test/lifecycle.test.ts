import type { Message } from "@zaly/ai"

import { expect, test } from "vitest"
import { createAgent } from "../src/ctx.ts"
import { mockModel } from "./helpers.ts"

const stop = () =>
  [{ finishReason: "stop", type: "finish", usage: { input: 1, output: 1 } }] as const
const tick = () => Promise.resolve()

test("init is once per instance, start/stop are per run, and run startup is not reentrant", async () => {
  const agent = await createAgent({
    messages: [{ content: "initial", role: "user" }],
    model: mockModel([[...stop()], [...stop()]]),
    notify: false,
  })
  const events: string[] = []
  const started = Promise.withResolvers<void>()
  let nested: ReturnType<typeof agent.run> | undefined
  agent.onAny((event) => {
    if (
      ["init", "start", "turn-start", "step-start", "step-end", "turn-end", "stop"].includes(
        event.type
      )
    )
      events.push(event.type)
  })
  agent.on("start", async () => {
    nested = agent.run()
    started.resolve()
    await tick()
  })
  try {
    await Promise.all([agent.init(), agent.init()])
    expect(agent.initialized).toBe(true)
    expect(events).toEqual(["init"])
    const running = agent.run()
    await started.promise
    expect(nested).toBe(running)
    await running
    await agent.run()
    expect(events).toEqual([
      "init",
      ...Array.from({ length: 2 }, () => [
        "start",
        "turn-start",
        "step-start",
        "step-end",
        "turn-end",
        "stop",
      ]).flat(),
    ])
  } finally {
    await agent.dispose()
  }
})

test("an awaited turn-end injection is seen by later handlers and starts the next turn", async () => {
  const agent = await createAgent({ model: mockModel([[...stop()], [...stop()]]), notify: false })
  const decisions: boolean[] = []
  agent.on("turn-end", async (event) => {
    decisions.push(event.continue)
    if (event.turn === 1) {
      await tick()
      agent.send({ content: "follow-up", role: "user" })
      decisions.push(event.continue)
    }
  })
  agent.on("turn-end", (event) => {
    decisions.push(event.continue)
  })
  try {
    agent.send({ content: "initial", role: "user" })
    expect(await agent.run()).toBe("natural")
    expect(decisions).toEqual([false, true, true, false, false])
    expect(
      agent.messages.filter((message) => message.role === "user").map((message) => message.content)
    ).toEqual(["initial", "follow-up"])
  } finally {
    await agent.dispose()
  }
})

test("passive notifications do not count as queued work or start a new turn", async () => {
  const agent = await createAgent({ model: mockModel([[...stop()], [...stop()]]), notify: false })
  const decisions: boolean[] = []
  agent.on("turn-end", async (event) => {
    await tick()
    agent.notify("passive", { value: 1 })
    expect(agent.queued).toBe(0)
    decisions.push(event.continue)
  })
  try {
    agent.send({ content: "first", role: "user" })
    await agent.run()
    expect(decisions).toEqual([false])
    expect(agent.messages.some((message) => message.role === "system")).toBe(false)
    agent.send({ content: "second", role: "user" })
    await agent.run()
    expect(decisions).toEqual([false, false])
    expect(agent.messages.some((message) => message.role === "system")).toBe(true)
  } finally {
    await agent.dispose()
  }
})

test.each(["step-start", "step-end", "turn-end"] as const)(
  "stopping from awaited %s does not run queued work",
  async (boundary) => {
    const agent = await createAgent({ model: mockModel([[...stop()]]), notify: false })
    const decisions: boolean[] = []
    agent.on(boundary, async () => {
      await tick()
      agent.send({ content: "left queued", role: "user" })
      agent.stop({ abort: false, reason: "boundary pause" })
    })
    agent.on("turn-end", (event) => {
      decisions.push(event.continue)
    })
    try {
      agent.send({ content: "initial", role: "user" })
      expect(await agent.run()).toBe("paused")
      expect(agent.queued).toBeGreaterThan(0)
      expect(decisions).toEqual([false])
      expect(agent.lastStop?.reason).toBe("boundary pause")
    } finally {
      await agent.dispose()
    }
  }
)

test("request context changes cannot mutate nested persisted messages", async () => {
  const agent = await createAgent({
    messages: [{ content: [{ text: "original", type: "text" }], role: "user" }],
    model: mockModel([[...stop()]]),
    notify: false,
  })
  let outgoing: Message[] = []
  agent.on("context", (event) => {
    const content = event.messages[0]?.content
    if (!Array.isArray(content) || content[0]?.type !== "text") throw new Error("expected text")
    content[0].text = "request-only"
    outgoing = event.messages
  })
  try {
    await agent.run()
    expect(outgoing[0]?.content).toEqual([{ text: "request-only", type: "text" }])
    expect(agent.messages[0]?.content).toEqual([{ text: "original", type: "text" }])
  } finally {
    await agent.dispose()
  }
})
