import type { Tool, ToolContext, ToolReturn } from "@zaly/ai"

import { createRoot } from "@zaly/tui"
import { expect, test } from "vitest"
import { Tasks } from "../../agent/src/tasks.ts"
import { ToolView } from "../src/app/widgets/tool.ts"
import { toolApp } from "./helpers/tool-app.ts"

function setup(poll?: () => ToolReturn) {
  const finished = Promise.withResolvers<string>()
  let update: ToolContext["update"]
  const tool: Tool = {
    name: "live",
    params: {},
    validator: { cleanParams: async (params) => params, validateParams: async () => ({}) },
    call: async (_params, ctx) => {
      update = ctx.update
      if (poll) ctx.onPoll?.(poll)
      ctx.update?.("initial")
      return finished.promise
    },
  }
  const tasks = new Tasks()
  tasks.$tools = [tool]
  tasks.graceMs = 1
  const call = {
    id: "provider-call",
    name: "live",
    params: {},
    taskId: "task-live",
    type: "tool-call" as const,
  }
  return createRoot((dispose) => {
    const view = new ToolView({ call, cwd: process.cwd() })
    view.attach(toolApp({ tasks }))
    return { call, dispose, finished, tasks, view, update: (value: string) => update?.(value) }
  })
}

test("live task snapshots continue after backgrounding without consuming model polling state", async () => {
  const { call, dispose, finished, tasks, view, update } = setup()
  try {
    const [response] = await tasks.run([call], {})
    view.result = response
    view.close()
    expect(view.task?.status).toBe("running")
    expect(view.result.content).toBe("initial")
    expect(view.result.partial).toBe(true)
    update("new output")
    expect(view.result.content).toBe("new output")
    expect(view.toolResult).toBe(response)
    expect(tasks.hasNewResult("task-live")).toBe(true)
    expect(tasks.pollOutput("task-live").content).toBe("new output")
    expect(tasks.hasNewResult("task-live")).toBe(false)
    finished.resolve("final")
    await tasks.killAll()
    expect(view.task?.status).toBe("done")
    expect(view.result.content).toBe("final")
    expect(view.result.partial).toBe(false)
    expect(view.toolResult?.partial).toBe(true)
  } finally {
    finished.resolve("final")
    await tasks.killAll()
    dispose()
  }
})

test("model poll projections never replace the live or canonical final renderer result", async () => {
  let polls = 0
  const { call, dispose, finished, tasks, view, update } = setup(() => `delivery-${++polls}`)
  try {
    const [response] = await tasks.run([call], {})
    view.result = response
    view.close()
    expect(view.result.content).toBe("initial")
    expect(polls).toBe(1)
    update("cumulative live preview")
    expect(tasks.pollOutput("task-live").content).toBe("delivery-2")
    expect(view.result.content).toBe("cumulative live preview")
    finished.resolve("canonical full output")
    await tasks.killAll()
    expect(view.result.content).toBe("canonical full output")
    expect(polls).toBe(3)
  } finally {
    finished.resolve("canonical full output")
    await tasks.killAll()
    dispose()
  }
})

test("an in-round poll projection leaves the renderer's final output canonical", async () => {
  const { call, dispose, finished, tasks, view } = setup(() => "model-only projection")
  tasks.graceMs = 1000
  try {
    const running = tasks.run([call], {})
    finished.resolve("canonical full output")
    const [response] = await running
    expect(view.result?.content).toBe("initial")
    view.result = response
    expect(view.toolResult?.content).toBe("model-only projection")
    expect(view.result.content).toBe("canonical full output")
  } finally {
    dispose()
    await tasks.killAll()
  }
})

test("in-round final results wait for the renderer notification rather than bypassing result hooks", async () => {
  const { call, dispose, finished, tasks, view } = setup()
  tasks.graceMs = 1000
  try {
    const running = tasks.run([call], {})
    finished.resolve("raw final")
    const [response] = await running
    expect(view.result?.content).toBe("initial")
    view.result = { ...response, content: "post-hook final" }
    expect(view.result.content).toBe("post-hook final")
  } finally {
    dispose()
    await tasks.killAll()
  }
})

test("replayed results do not imply a live task, and disposed views stop observing", async () => {
  const { call, dispose, finished, tasks, view, update } = setup()
  const replay = new ToolView({
    call,
    cwd: process.cwd(),
    result: { content: "stored", partial: true },
  })
  try {
    expect(replay.task).toBeUndefined()
    expect(replay.result?.content).toBe("stored")
    await tasks.run([call], {})
    expect(view.result?.content).toBe("initial")
    dispose()
    update("later")
    expect(view.result?.content).toBe("initial")
  } finally {
    dispose()
    finished.resolve("done")
    await tasks.killAll()
  }
})
