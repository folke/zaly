import type {
  Tool,
  ToolCallPart,
  ToolContext,
  ToolResult,
  ToolResultPart,
  ToolReturn,
} from "@zaly/ai"
import type { Envelope } from "@zaly/shared"
import type { DoneTaskInfo, TaskMeta, TasksEvents } from "../src/tasks.ts"

import { AiError, defineTool, justText } from "@zaly/ai"
import { Type } from "typebox"
import { afterEach, describe, expect, test, vi } from "vitest"
import { taskCompletionMessage, taskInfoPart, Tasks } from "../src/tasks.ts"
import { taskListTool } from "../src/tools/tasks.ts"

// ── Test helpers ─────────────────────────────────────────────────────────

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// Tight grace window — every test that exercises grace expiry uses this.
// Real timers throughout (Bun's test runner doesn't speak vitest fake-timer
// APIs, and the actual code paths we want to test are timing-driven).
const GRACE = 20

let counter = 0
const callOf = (name: string, params: unknown = {}): ToolCallPart => ({
  id: `call-${++counter}`,
  name,
  params,
  type: "tool-call",
})

/** Sync tool: returns its own params.value as content. */
const syncTool = defineTool({
  name: "sync",
  parallel: true,
  params: () => Type.Object({ value: Type.String() }),
  call: ({ value }) => value,
})

/** Sync tool that always throws a AiError. */
const failTool = defineTool({
  name: "fail",
  parallel: true,
  params: () => Type.Object({}),
  call: () => {
    throw new AiError({ code: "BANG", message: "boom" })
  },
})

interface CallHandle {
  call: (ctx: ToolContext) => Promise<ToolReturn>
  finish: (result?: Partial<ToolResult>) => void
  setPartial: (content: ToolResult["content"]) => void
  readonly aborted: boolean
}

/** Controllable async execution with push snapshots and cooperative cancellation. */
function makeCall(): CallHandle {
  const done = Promise.withResolvers<void>()
  let update: ToolContext["update"]
  const state = {
    aborted: false,
    content: "" as ToolResult["content"],
    partial: false,
    error: false,
  }
  return {
    call: async (ctx) => {
      update = ctx.update
      ctx.signal?.addEventListener(
        "abort",
        () => {
          state.aborted = true
        },
        { once: true }
      )
      if (state.partial) update?.({ content: state.content })
      await done.promise
      if (state.error) return { error: new AiError({ code: "ERROR", message: "test failure" }) }
      return { content: state.content }
    },
    finish: (result) => {
      if (result?.content !== undefined) state.content = result.content
      state.error = result?.isError ?? false
      done.resolve()
    },
    setPartial: (content) => {
      state.content = content
      state.partial = true
      update?.({ content })
    },
    get aborted() {
      return state.aborted
    },
  }
}

function updatingTool(opts: {
  name?: string
  parallel?: boolean
  produce: () => CallHandle["call"]
}): Tool {
  return defineTool({
    name: opts.name ?? "stream",
    parallel: opts.parallel,
    params: () => Type.Object({}),
    call: (_args, ctx) => opts.produce()(ctx),
  })
}

/** Let validation and completion promise chains settle before inspecting task state. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

afterEach(() => {
  counter = 0
})

// ── Sync paths ──────────────────────────────────────────────────────────

describe("Tasks.run — sync tool", () => {
  test("returns a result part 1:1 with the assistant call", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    const parts = await tasks.run([callOf("sync", { value: "hello" })], {})
    expect(parts).toHaveLength(1)
    expect(parts[0].id).toMatch(/^call-/)
    expect(parts[0].name).toBe("sync")
    expect(parts[0].isError).toBe(false)
    expect(parts[0].content).toBe("hello")
  })

  test("unknown tool name returns UNKNOWN_TOOL error part", async () => {
    const tasks = new Tasks()
    const parts = await tasks.run([callOf("does-not-exist")], {})
    expect(parts[0].isError).toBe(true)
    expect(parts[0].error?.code).toBe("UNKNOWN_TOOL")
  })

  test("validation failure surfaces as INVALID_INPUT error", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    const parts = await tasks.run([callOf("sync", {})], {})
    expect(parts[0].isError).toBe(true)
    expect(parts[0].error?.code).toBe("INVALID_INPUT")
  })

  test("thrown AiError is captured into the result", async () => {
    const tasks = new Tasks()
    tasks.$tools = [failTool]
    const parts = await tasks.run([callOf("fail")], {})
    expect(parts[0].isError).toBe(true)
    expect(parts[0].error?.code).toBe("BANG")
  })

  test("each part stamps meta.task.{id,status,type}", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    const parts = (await tasks.run([callOf("sync", { value: "x" })], {})) as ToolResultPart<
      string,
      TaskMeta
    >[]
    expect(parts[0].meta?.task?.status).toBe("done")
    expect(parts[0].meta?.task?.type).toBe("sync")
    expect(typeof parts[0].meta?.task?.id).toBe("string")
  })
})

// ── Async execution / grace-window paths ─────────────────────────────────────

describe("Tasks.run — async execution within grace", () => {
  test("call that completes inside the window folds into the part", async () => {
    const tasks = new Tasks()
    tasks.graceMs = 5000
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const events: Envelope<TasksEvents>[] = []
    tasks.onAny((event) => events.push(event))

    const runP = tasks.run([callOf("stream")], {})
    await flush()
    ctrl.finish({ content: "all done" })
    const parts = await runP

    expect(parts[0].content).toBe("all done")
    expect(parts[0].isError).toBe(false)
    // Round-internal completions DO NOT fire `task-done`.
    expect(events.some((e) => e.type === "task-done")).toBe(false)
  })
})

describe("Tasks.run — async execution exceeds grace", () => {
  test("returns a running placeholder; task-done fires after grace", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const events: Envelope<TasksEvents>[] = []
    tasks.onAny((event) => events.push(event))

    const parts = (await tasks.run([callOf("stream")], {})) as ToolResultPart<string, TaskMeta>[]

    expect(parts[0].isError).toBe(false)
    expect(parts[0].meta?.task?.status).toBe("running")
    expect(events.some((e) => e.type === "task-done")).toBe(false)

    // Now resolve the call; task-done fires post-round.
    ctrl.finish({ content: "late" })
    await flush()
    const done = events.find((e) => e.type === "task-done")
    if (done?.type !== "task-done") throw new Error("expected task-done event")
    expect(done.task.result.content).toBe("late")
  })

  test("running placeholder includes partial content from poll()", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    ctrl.setPartial("partial-output")
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const parts = await tasks.run([callOf("stream")], {})
    // Running placeholders are now structured: [partial text, <task> trailer].
    if (typeof parts[0].content === "string") throw new Error("expected parts")
    const text = parts[0].content.find((p) => p.type === "text")
    if (!text) throw new Error("expected text part")
    expect(text.text).toBe("partial-output")
    const trailer = parts[0].content.find((p) => p.type === "meta" && p.tag === "task")
    expect(trailer).toBeDefined()
    ctrl.finish()
    await flush()
  })
})

// ── Chaining (parallel: false) ──────────────────────────────────────────

describe("Tasks.run — chain", () => {
  test.each([false, true])(
    "reports a dependent's in-round result only once (preflight=%s)",
    async (preflight) => {
      const tasks = new Tasks()
      tasks.graceMs = 1000
      const first = makeCall()
      first.finish({ content: "first result" })
      tasks.$tools = [
        updatingTool({ name: "first", parallel: false, produce: () => first.call }),
        { ...syncTool, parallel: false, preflight: preflight ? async () => {} : undefined },
      ]
      const done = vi.fn()
      tasks.on("task-done", done)
      const parts = await tasks.run(
        [callOf("first"), callOf("sync", { value: "second result" })],
        {}
      )
      expect(parts.map((part) => part.content)).toEqual(["first result", "second result"])
      expect(done).not.toHaveBeenCalled()
    }
  )

  test("two non-parallel calls: second waits for first", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const a = makeCall()
    const b = makeCall()
    tasks.$tools = [
      updatingTool({ name: "first", parallel: false, produce: () => a.call }),
      updatingTool({ name: "second", parallel: false, produce: () => b.call }),
    ]

    const parts = (await tasks.run([callOf("first"), callOf("second")], {})) as ToolResultPart<
      string,
      TaskMeta
    >[]

    expect(parts[0].meta?.task?.status).toBe("running")
    expect(parts[1].meta?.task?.status).toBe("pending")
    expect(parts[1].meta?.task?.dependsOn).toBe(parts[0].meta?.task?.id)

    a.finish({ content: "a" })
    b.finish({ content: "b" })
    await flush()
  })

  test("dependent starts running once predecessor completes", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const a = makeCall()
    const b = makeCall()
    tasks.$tools = [
      updatingTool({ name: "first", parallel: false, produce: () => a.call }),
      updatingTool({ name: "second", parallel: false, produce: () => b.call }),
    ]

    const events: Envelope<TasksEvents>[] = []
    tasks.onAny((event) => events.push(event))

    const clock = vi.spyOn(Date, "now").mockReturnValue(100_000)
    try {
      await tasks.run([callOf("first"), callOf("second")], {})
      clock.mockReturnValue(103_000)
      expect(tasks.info().find((t) => t.type === "second")).toMatchObject({
        elapsedMs: 3000,
        status: "pending",
      })
      a.finish({ content: "ok" })
      await flush()

      clock.mockReturnValue(104_000)
      expect(tasks.info().find((t) => t.type === "second")).toMatchObject({
        durationMs: 1000,
        elapsedMs: 4000,
        status: "running",
      })
      b.finish({ content: "ok-b" })
      await flush()
      clock.mockReturnValue(105_000)
      expect(tasks.finished().find((t) => t.type === "second")).toMatchObject({
        durationMs: 1000,
        elapsedMs: 4000,
        status: "done",
      })
      expect(events.filter((e) => e.type === "task-done")).toHaveLength(2)
    } finally {
      clock.mockRestore()
    }
  })

  test("dependent gets UPSTREAM_FAILED when predecessor errors", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const b = makeCall()
    // Force fail to be serial so the second call chains behind it.
    const serialFail: Tool = { ...failTool, parallel: false }
    tasks.$tools = [
      serialFail,
      updatingTool({ name: "after", parallel: false, produce: () => b.call }),
    ]

    await tasks.run([callOf("fail"), callOf("after")], {})
    await flush()

    const after = tasks.finished().find((t) => t.type === "after")
    expect(after?.result.isError).toBe(true)
    expect(after?.result.error?.code).toBe("UPSTREAM_FAILED")
    expect(after?.durationMs).toBeUndefined()
    expect(after?.elapsedMs).toBeGreaterThanOrEqual(0)
  })

  test("parallel:true tool does NOT establish a chain head", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const a = makeCall()
    const b = makeCall()
    tasks.$tools = [
      updatingTool({ name: "para", parallel: true, produce: () => a.call }),
      updatingTool({ name: "para2", parallel: true, produce: () => b.call }),
    ]
    const parts = (await tasks.run([callOf("para"), callOf("para2")], {})) as ToolResultPart<
      string,
      TaskMeta
    >[]
    expect(parts[0].meta?.task?.status).toBe("running")
    expect(parts[1].meta?.task?.status).toBe("running")
    expect(parts[1].meta?.task?.dependsOn).toBeUndefined()
    a.finish()
    b.finish()
    await flush()
  })
})

// ── Abort / signal ──────────────────────────────────────────────────────

describe("Tasks.run — ctx.signal abort", () => {
  test("signal aborted mid-flight short-circuits the wait", async () => {
    const tasks = new Tasks()
    tasks.graceMs = 60_000
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const ac = new AbortController()
    setTimeout(() => ac.abort(), 5)
    const parts = (await tasks.run([callOf("stream")], { signal: ac.signal })) as ToolResultPart<
      string,
      TaskMeta
    >[]
    expect(parts[0].meta?.task?.status).toBe("running")
    ctrl.finish()
  })

  test("pre-aborted signal resolves immediately", async () => {
    const tasks = new Tasks()
    tasks.graceMs = 60_000
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const ac = new AbortController()
    ac.abort()
    const parts = await tasks.run([callOf("stream")], { signal: ac.signal })
    expect(parts).toHaveLength(1)
    ctrl.finish()
  })
})

// ── Public registry surface ─────────────────────────────────────────────

describe("task_list", () => {
  test("omits the current invocation but retains other active and requested finished tasks", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [taskListTool, updatingTool({ produce: () => ctrl.call })]

    const [empty] = await tasks.run([callOf("task_list")], {})
    expect(empty.content).toEqual([taskInfoPart([])])
    const previous = tasks.finished()[0]
    await tasks.run([callOf("stream")], {})
    try {
      const active = tasks.running()[0]
      const [listed] = await tasks.run([callOf("task_list", { includeFinished: true })], {})
      const [part] = typeof listed.content === "string" ? [] : listed.content
      expect(part).toMatchObject({ tag: "tasks", type: "meta" })
      if (part.type !== "meta" || typeof part.data !== "string")
        throw new Error("Expected task inventory")
      expect(part.data.split("\n").map((line) => JSON.parse(line).id)).toEqual([
        active.id,
        previous.id,
      ])
    } finally {
      ctrl.finish()
      await flush()
    }
  })
})

describe("Tasks — public registry", () => {
  test("running() / finished() / info() / get() reflect lifecycle", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]
    await tasks.run([callOf("stream")], {})

    expect(tasks.running()).toHaveLength(1)
    expect(tasks.finished()).toHaveLength(0)
    expect(tasks.info()).toHaveLength(1)

    const id = tasks.running()[0].id
    expect(tasks.get(id)?.id).toBe(id)
    expect(tasks.get("nope")).toBeUndefined()

    ctrl.finish({ content: "ok" })
    await flush()
    expect(tasks.running()).toHaveLength(0)
    expect(tasks.finished()).toHaveLength(1)
  })

  test("remove() drops a known task and emits task-removed", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    await tasks.run([callOf("sync", { value: "x" })], {})
    const id = tasks.finished()[0].id

    const events: Envelope<TasksEvents>[] = []
    tasks.onAny((event) => events.push(event))
    expect(tasks.remove(id)).toBe(true)
    expect(tasks.remove(id)).toBe(false)
    expect(events.some((e) => e.type === "task-removed")).toBe(true)
  })
})

describe("Tasks.pollOutput / hasNewResult", () => {
  test("pollOutput unknown id → NOT_FOUND", () => {
    const tasks = new Tasks()
    expect(() => tasks.pollOutput("missing")).toThrow(/no task with id/)
  })

  test("pollOutput on a done task → TASK_DONE", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    await tasks.run([callOf("sync", { value: "x" })], {})
    const id = tasks.finished()[0].id
    expect(() => tasks.pollOutput(id)).toThrow(/already completed/)
  })

  test("pollOutput without updates returns a no-updates response", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const neverDone = defineTool({
      name: "slow-sync",
      parallel: true,
      params: () => Type.Object({}),
      call: () => new Promise<string>(() => undefined),
    })
    tasks.$tools = [neverDone]
    await tasks.run([callOf("slow-sync")], {})
    const t = tasks.running()[0]
    expect(tasks.pollOutput(t.id).content).toBe("No updates.")
  })

  test("pollOutput returns a changed replacement snapshot", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    ctrl.setPartial("partial")
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]
    await tasks.run([callOf("stream")], {})
    const id = tasks.running()[0].id
    expect(tasks.pollOutput(id).content).toBe("No updates.")
    ctrl.setPartial("changed partial")
    const snap = tasks.pollOutput(id)
    expect(snap.content).toBe("changed partial")
    expect(tasks.pollOutput(id).content).toBe("No updates.")
    expect(snap.running).toBe(true)
    ctrl.finish()
    await flush()
  })

  test("hasNewResult is false without an undelivered snapshot", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]
    await tasks.run([callOf("stream")], {})
    const id = tasks.running()[0].id

    expect(tasks.hasNewResult("nope")).toBe(false)
    expect(tasks.hasNewResult(id)).toBe(false)
    ctrl.setPartial("new output")
    expect(tasks.hasNewResult(id)).toBe(true)
    ctrl.finish()
    await flush()
    expect(tasks.hasNewResult(id)).toBe(false)
  })
})

describe("push snapshots and execution identity", () => {
  test("uses the preassigned task id on calls, results, and queued executions", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const first = makeCall()
    const second = makeCall()
    tasks.$tools = [
      updatingTool({ name: "first", produce: () => first.call }),
      updatingTool({ name: "second", produce: () => second.call }),
    ]
    const calls = [
      { ...callOf("first"), taskId: "task-first" },
      { ...callOf("second"), taskId: "task-second" },
    ]
    const parts = await tasks.run(calls, {})
    expect(parts.map((part) => part.taskId)).toEqual(["task-first", "task-second"])
    expect(tasks.get("task-first")?.callId).toBe(calls[0].id)
    expect(tasks.get("task-second")?.status).toBe("pending")
    first.finish()
    await flush()
    expect(tasks.get("task-second")?.status).toBe("running")
    second.finish()
    await flush()
    expect(tasks.get("task-second")?.id).toBe("task-second")
  })

  test("uncloneable final metadata settles as an error instead of leaving a task running", async () => {
    const tasks = new Tasks()
    tasks.$tools = [
      defineTool({
        name: "bad-meta",
        params: () => Type.Object({}),
        call: () => ({ content: "done", meta: { callback: () => undefined } }),
      }),
    ]
    const [part] = await tasks.run([callOf("bad-meta")], {})
    expect(part.error?.code).toBe("INVALID_TOOL_RESULT")
    expect(tasks.running()).toHaveLength(0)
  })

  test("rejects duplicate assigned ids without overwriting an existing task", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    const call = { ...callOf("sync", { value: "original" }), taskId: "same" }
    await tasks.run([call], {})
    await expect(
      tasks.run([{ ...call, params: { value: "replacement" } }], {})
    ).rejects.toMatchObject({ code: "DUPLICATE_TASK" })
    expect(tasks.finished()[0].result.content).toBe("original")
  })

  test("clones snapshots and delivered baselines, with non-consuming live observation", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const finished = Promise.withResolvers<void>()
    let update: ToolContext["update"]
    tasks.$tools = [
      defineTool({
        name: "snapshots",
        params: () => Type.Object({}),
        call: async (_args, ctx) => {
          update = ctx.update
          await finished.promise
          return "done"
        },
      }),
    ]
    const [part] = await tasks.run([callOf("snapshots")], {})
    const id = part.taskId!
    const source = { result: { count: 1 }, meta: { phase: "working" } }
    update?.(source)
    source.result.count = 99
    const live = tasks.get(id)
    expect(live?.status === "running" && live.result?.result).toEqual({ count: 1 })
    expect(tasks.hasNewResult(id)).toBe(true)
    tasks.info()
    expect(tasks.hasNewResult(id)).toBe(true)
    const polled = tasks.pollOutput(id)
    expect(polled.partial).toBe(true)
    expect(polled.result).toEqual({ count: 1 })
    if (!polled.result || !("count" in polled.result)) throw new Error("Expected a count result")
    polled.result.count = 88
    expect(tasks.hasNewResult(id)).toBe(false)
    update?.({ result: { count: 1 }, meta: { phase: "working" } })
    expect(tasks.hasNewResult(id)).toBe(false)
    update?.({ content: "replacement" })
    expect(tasks.hasNewResult(id)).toBe(true)
    const replacement = tasks.pollOutput(id)
    expect(replacement.content).toBe("replacement")
    expect(replacement.meta).toBeUndefined()
    expect(replacement.result).toBeUndefined()
    finished.resolve()
    await flush()
  })

  test("metadata-only updates are live but do not replace model output or create freshness", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const finished = Promise.withResolvers<void>()
    let update: ToolContext["update"]
    tasks.$tools = [
      defineTool({
        name: "progress",
        params: () => Type.Object({}),
        call: async (_args, ctx) => {
          update = ctx.update
          ctx.update?.({ content: "model snapshot", meta: { secret: "hidden-model-metadata" } })
          await finished.promise
          return "done"
        },
      }),
    ]
    const [part] = await tasks.run([callOf("progress")], {})
    expect(JSON.stringify(part.content)).not.toContain("hidden-model-metadata")
    const id = part.taskId!
    update?.({ meta: { completed: 8 } })
    const live = tasks.get(id)
    expect(live?.status === "running" && live.result?.meta).toEqual({ completed: 8 })
    expect(tasks.hasNewResult(id)).toBe(false)
    expect(tasks.pollOutput(id).content).toBe("No updates.")
    update?.({ content: "next snapshot" })
    expect(tasks.hasNewResult(id)).toBe(true)
    expect(tasks.pollOutput(id).content).toBe("next snapshot")
    finished.resolve()
    await flush()
  })

  test("completion is delivered even for identical content, and later updates are ignored", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const finished = Promise.withResolvers<void>()
    let update: ToolContext["update"]
    tasks.$tools = [
      defineTool({
        name: "identical",
        params: () => Type.Object({}),
        call: async (_args, ctx) => {
          update = ctx.update
          ctx.update?.("same")
          await finished.promise
          return "same"
        },
      }),
    ]
    const done = vi.fn()
    const changed = vi.fn()
    tasks.on("task-done", done)
    tasks.on("task-update", changed)
    const [part] = await tasks.run([callOf("identical")], {})
    expect(part.partial).toBe(true)
    finished.resolve()
    await flush()
    expect(done).toHaveBeenCalledOnce()
    expect(tasks.finished()[0].result).toMatchObject({ content: "same", partial: false })
    const count = changed.mock.calls.length
    update?.("late")
    expect(changed.mock.calls).toHaveLength(count)
    expect(tasks.finished()[0].result.content).toBe("same")
  })
})

// ── Abort / killAll ─────────────────────────────────────────────────────

function getResult(tasks: Tasks, id: string): ToolResult | undefined {
  const task = tasks.get(id)
  return task?.status === "running" || task?.status === "done" ? task.result : undefined
}

describe("model-facing poll producers", () => {
  test("projects initial, changed poll, and completion deliveries without consuming live snapshots", async () => {
    const finish = Promise.withResolvers<void>()
    let update: ToolContext["update"]
    let polls = 0
    const tasks = new Tasks()
    tasks.graceMs = 1
    tasks.$tools = [
      defineTool({
        name: "projected",
        params: () => Type.Object({}),
        call: async (_args, ctx) => {
          update = ctx.update
          ctx.onPoll?.(() => ({ content: `delivery-${++polls}` }))
          ctx.update?.({ content: "canonical first" })
          await finish.promise
          return "canonical final"
        },
      }),
    ]
    const completions: { task: DoneTaskInfo; result: ToolResult }[] = []
    tasks.on("task-done", (event) => completions.push(event))
    const [part] = await tasks.run([callOf("projected")], {}, { onResult: () => {} })
    const id = part!.taskId!
    expect(justText(part!.content)).toBe("delivery-1")
    expect(polls).toBe(1)
    expect(getResult(tasks, id)?.content).toBe("canonical first")
    tasks.info()
    expect(tasks.running()).toHaveLength(1)
    expect(tasks.hasNewResult(id)).toBe(false)
    expect(tasks.pollOutput(id).content).toBe("No updates.")
    expect(polls).toBe(1)
    update?.({ content: "canonical second" })
    expect(tasks.hasNewResult(id)).toBe(true)
    expect(tasks.pollOutput(id).content).toBe("delivery-2")
    expect(tasks.hasNewResult(id)).toBe(false)
    expect(getResult(tasks, id)?.content).toBe("canonical second")
    finish.resolve()
    await flush()
    expect(completions).toHaveLength(1)
    expect(polls).toBe(3)
    expect(completions[0]?.result).toMatchObject({ content: "delivery-3", partial: false })
    expect(completions[0]?.task.result.content).toBe("canonical final")
    expect(getResult(tasks, id)?.content).toBe("canonical final")
    expect(
      justText(taskCompletionMessage(completions[0]!.task, completions[0]!.result).content)
    ).toBe("delivery-3")
  })

  test("last registration wins and final in-round delivery is produced only once", async () => {
    let polls = 0
    const tasks = new Tasks()
    tasks.$tools = [
      defineTool({
        name: "projected",
        params: () => Type.Object({}),
        call: (_args, ctx) => {
          ctx.onPoll?.(() => {
            throw new Error("superseded")
          })
          ctx.onPoll?.(() => {
            polls++
            return { result: { projected: true }, meta: { local: true } }
          })
          return "canonical"
        },
      }),
    ]
    const delivered: ToolResultPart[] = []
    const [part] = await tasks.run(
      [callOf("projected")],
      {},
      { onResult: (_call, result) => delivered.push(result) }
    )
    expect(polls).toBe(1)
    expect(part.result).toEqual({ projected: true })
    expect(part.partial).toBe(false)
    expect(part.meta).toMatchObject({ local: true })
    expect(delivered).toHaveLength(1)
    expect(getResult(tasks, part!.taskId!)?.content).toBe("canonical")
  })

  test("producer failures are returned as errors and leave the canonical revision unread", async () => {
    const finish = Promise.withResolvers<void>()
    let fail = true
    const tasks = new Tasks()
    tasks.graceMs = 1
    tasks.$tools = [
      defineTool({
        name: "projected",
        params: () => Type.Object({}),
        call: async (_args, ctx) => {
          ctx.update?.({ content: "canonical" })
          ctx.onPoll?.(() => {
            if (fail) throw new Error("broken projection")
            return "recovered"
          })
          await finish.promise
          return "canonical final"
        },
      }),
    ]
    const [part] = await tasks.run([callOf("projected")], {})
    const id = part!.taskId!
    expect(part.content).toContainEqual(
      expect.objectContaining({ message: "broken projection", type: "error" })
    )
    expect(tasks.hasNewResult(id)).toBe(true)
    fail = false
    expect(tasks.pollOutput(id).content).toBe("recovered")
    expect(tasks.hasNewResult(id)).toBe(false)
    finish.resolve()
    await flush()
    expect(tasks.get(id)?.status).toBe("done")
  })

  test("an execution error cannot be hidden by a successful poll projection", async () => {
    let polls = 0
    const tasks = new Tasks()
    tasks.$tools = [
      defineTool({
        name: "projected",
        params: () => Type.Object({}),
        call: (_args, ctx) => {
          ctx.onPoll?.(() => {
            polls++
            return "apparently fine"
          })
          throw new Error("actual execution failure")
        },
      }),
    ]
    const [part] = await tasks.run([callOf("projected")], {})
    expect(part.isError).toBe(true)
    expect(part.error?.message).toContain("actual execution failure")
    expect(polls).toBe(0)
  })
})

describe("Tasks.abort / killAll", () => {
  test("abort signals an async tool before it settles", async () => {
    const tasks = new Tasks()
    const started = Promise.withResolvers<AbortSignal>()
    const tool = defineTool({
      name: "wait",
      params: () => Type.Object({}),
      call: async (_params, ctx) => {
        const signal = ctx.signal!
        started.resolve(signal)
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true })
        )
        signal.throwIfAborted()
        return "unexpected"
      },
    })
    tasks.$tools = [tool]
    const running = tasks.run([callOf("wait")], {})
    const signal = await started.promise
    tasks.abort(tasks.running()[0].id)
    expect(signal.aborted).toBe(true)
    const results = await running
    expect(results[0].isError).toBe(true)
    await tasks.reset()
    expect(tasks.info()).toEqual([])
  })

  test("reset removes completed task results and emits removals", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    await tasks.run([callOf("sync", { value: "old session" })], {})
    const removed = vi.fn()
    tasks.on("task-removed", removed)
    await tasks.reset()
    expect(removed).toHaveBeenCalledOnce()
    expect(tasks.finished()).toEqual([])
  })

  test("abort() on a running task aborts its execution signal", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]
    await tasks.run([callOf("stream")], {})

    const id = tasks.running()[0].id
    tasks.abort(id)
    expect(ctrl.aborted).toBe(true)
    ctrl.finish()
    await flush()
  })

  test("aborting a running task cancels dependents even when the tool returns a normal result", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const first = makeCall()
    const next = vi.fn(async () => "must not run")
    tasks.$tools = [
      updatingTool({ name: "first", produce: () => first.call }),
      defineTool({ name: "next", params: () => Type.Object({}), call: next }),
    ]
    const [part] = await tasks.run([callOf("first"), callOf("next")], {})
    tasks.abort(part.taskId!)
    first.finish({ content: "output before cancellation" })
    await flush()
    expect(next).not.toHaveBeenCalled()
    expect(tasks.finished().find((task) => task.type === "next")?.result.error?.code).toBe(
      "UPSTREAM_FAILED"
    )
  })

  test("abort() on an unknown id is a silent no-op", () => {
    const tasks = new Tasks()
    expect(() => tasks.abort("nope")).not.toThrow()
  })

  test("abort() on a pending task transitions it to done with TASK_ABORTED", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const a = makeCall()
    const b = makeCall()
    tasks.$tools = [
      updatingTool({ name: "first", parallel: false, produce: () => a.call }),
      updatingTool({ name: "second", parallel: false, produce: () => b.call }),
    ]
    await tasks.run([callOf("first"), callOf("second")], {})
    const pending = tasks.running().find((t) => t.status === "pending")
    if (!pending) throw new Error("expected pending task")
    tasks.abort(pending.id, "user request")
    const finished = tasks.finished().find((t) => t.id === pending.id)
    expect(finished?.result.error?.code).toBe("TASK_ABORTED")
    a.finish()
    await flush()
  })

  test("killAll drains active tasks after their calls settle", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const a = makeCall()
    const b = makeCall()
    // Both serial so y queues as pending behind running x — exercises both
    // killAll branches: execution signal abort for running, done(TASK_ABORTED)
    // for pending.
    tasks.$tools = [
      updatingTool({ name: "x", parallel: false, produce: () => a.call }),
      updatingTool({ name: "y", parallel: false, produce: () => b.call }),
    ]
    await tasks.run([callOf("x"), callOf("y")], {})
    const killP = tasks.killAll()
    a.finish() // resolve x's call so its donePromise can settle
    await killP
    expect(tasks.running()).toHaveLength(0)
  })
})

// ── done() direct ───────────────────────────────────────────────────────

describe("Tasks.done direct", () => {
  test("idempotent — calling done() twice is a no-op", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    await tasks.run([callOf("sync", { value: "x" })], {})
    const id = tasks.finished()[0].id
    expect(() => tasks.done(id, { content: "y", isError: false })).not.toThrow()
  })

  test("fires task-done when the task is no longer round-owned", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const events: Envelope<TasksEvents>[] = []
    tasks.onAny((event) => events.push(event))

    await tasks.run([callOf("stream")], {})
    // After the round, ownership is released. Settling now fires task-done.
    ctrl.finish({ content: "free" })
    // The call normalization → tasks.done() → emit chain happens across
    // multiple microtasks; flush a few rounds to settle.
    await flush()
    await flush()
    expect(events.some((e) => e.type === "task-done")).toBe(true)
  })
})

// ── Heartbeat ───────────────────────────────────────────────────────────

describe("Tasks.heartbeatMs", () => {
  test("emits heartbeat events while a task is active; stops when none remain", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    tasks.heartbeatMs = 25
    const ctrl = makeCall()
    tasks.$tools = [updatingTool({ produce: () => ctrl.call })]

    const events: Envelope<TasksEvents>[] = []
    tasks.onAny((event) => events.push(event))

    await tasks.run([callOf("stream")], {})
    await sleep(80)
    const beats = events.filter((e) => e.type === "heartbeat")
    expect(beats.length).toBeGreaterThanOrEqual(1)

    ctrl.finish({ content: "done" })
    await flush()
    const beforeFinal = events.length
    await sleep(80)
    expect(events.length).toBe(beforeFinal)
  })

  test("setting heartbeatMs to undefined clears the timer", () => {
    const tasks = new Tasks()
    tasks.heartbeatMs = 100
    tasks.heartbeatMs = undefined
    expect(tasks.heartbeatMs).toBeUndefined()
  })
})

// ── Pure helpers ────────────────────────────────────────────────────────

describe("taskInfoPart", () => {
  test("empty list → 'no active tasks'", () => {
    expect(taskInfoPart([])).toEqual({ data: "no active tasks", tag: "tasks", type: "meta" })
  })

  test("strips `result` from done entries", () => {
    const done: DoneTaskInfo = {
      desc: "x",
      durationMs: 10,
      elapsedMs: 20,
      id: "t1",
      result: { content: "secret-output", isError: false },
      status: "done",
      type: "sync",
    }
    const part = taskInfoPart([done])
    expect(typeof part.data).toBe("string")
    expect(part.data as string).not.toContain("secret-output")
    expect(part.data as string).toContain("t1")
  })
})

describe("taskCompletionMessage", () => {
  test("renders a system message with header MetaPart + body text", () => {
    const done: DoneTaskInfo = {
      desc: "demo",
      durationMs: 12,
      elapsedMs: 12,
      id: "t-2",
      result: { content: "the body", isError: false },
      status: "done",
      type: "sync",
    }
    const msg = taskCompletionMessage(done)
    expect(msg.role).toBe("system")
    if (typeof msg.content === "string") throw new Error("expected parts")
    const text = msg.content.find((p) => p.type === "text")
    expect(text?.type === "text" ? text.text : "").toBe("the body")
  })

  test("preserves image and PDF parts after the task header", () => {
    const result = {
      content: [
        { type: "text" as const, text: "Camera snapshot" },
        {
          type: "image" as const,
          mime: "image/jpeg" as const,
          source: { type: "base64" as const, data: "image-bytes" },
        },
        {
          type: "pdf" as const,
          mime: "application/pdf" as const,
          source: { type: "base64" as const, data: "pdf-bytes" },
        },
      ],
    }
    const done: DoneTaskInfo = {
      desc: "Attachments",
      elapsedMs: 1,
      id: "attachments",
      result,
      status: "done",
      type: "sync",
    }
    const msg = taskCompletionMessage(done)
    expect(msg.role).toBe("system")
    if (typeof msg.content === "string") throw new Error("expected parts")
    expect(msg.content[0]).toMatchObject({ type: "meta", tag: "task" })
    expect(msg.content.slice(1)).toEqual(result.content)
  })

  test("omits the body part when result content is empty", () => {
    const done: DoneTaskInfo = {
      desc: "empty",
      elapsedMs: 1,
      id: "t-3",
      result: { content: "", isError: false },
      status: "done",
      type: "sync",
    }
    const msg = taskCompletionMessage(done)
    if (typeof msg.content === "string") throw new Error("expected parts")
    expect(msg.content.filter((p) => p.type === "text")).toHaveLength(0)
  })
})

describe("descOfCall (via task desc)", () => {
  test("uses params.description when present", async () => {
    const tasks = new Tasks()
    tasks.$tools = [
      defineTool({
        name: "withdesc",
        parallel: true,
        params: () => Type.Object({ description: Type.String() }),
        call: ({ description }) => description,
      }),
    ]
    await tasks.run([callOf("withdesc", { description: "do the thing" })], {})
    expect(tasks.finished()[0].desc).toBe("do the thing")
  })

  test("falls back to the tool name when no description param is set", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool]
    await tasks.run([callOf("sync", { value: "x" })], {})
    expect(tasks.finished()[0].desc).toBe("sync")
  })
})

describe("task_list limits and sorting", () => {
  test("defaults to 20 results and reports the total without leaking completed output", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool, taskListTool]
    await tasks.run(
      Array.from({ length: 25 }, () => callOf("sync", { value: "private output" })),
      {}
    )
    const [listed] = await tasks.run([callOf("task_list", { includeFinished: true })], {})
    expect(listed.meta).toMatchObject({ total: 25 })
    const content = justText(listed.content)
    expect(content).toContain("Showing 20 of 25 tasks")
    expect(content).not.toContain("private output")
    const part = typeof listed.content === "string" ? undefined : listed.content[0]
    if (part?.type !== "meta" || typeof part.data !== "string")
      throw new Error("Expected task inventory")
    expect(part.data.split("\n")).toHaveLength(20)
  })

  test("keeps unfinished tasks ahead of newer completed tasks before applying the limit", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const ctrl = makeCall()
    tasks.$tools = [syncTool, taskListTool, updatingTool({ produce: () => ctrl.call })]
    await tasks.run([callOf("stream"), callOf("sync", { value: "pending" })], {})
    const active = tasks.running().map((task) => task.id)
    expect(tasks.running().map((task) => task.status)).toEqual(["running", "pending"])
    try {
      await tasks.run(
        Array.from({ length: 25 }, () => callOf("sync", { value: "done" })),
        {}
      )
      const [listed] = await tasks.run(
        [callOf("task_list", { includeFinished: true, limit: 2 })],
        {}
      )
      const meta = listed.meta as { tasks: { id: string; status: string }[]; total: number }
      expect(meta.tasks.map((task) => task.id).toSorted()).toEqual(active.toSorted())
      expect(meta.tasks.every((task) => task.status !== "done")).toBe(true)
      expect(meta.total).toBe(27)
    } finally {
      ctrl.finish()
      await flush()
    }
  })

  test("sorts finished tasks by completion time without changing default registry order", async () => {
    const tasks = new Tasks()
    tasks.graceMs = GRACE
    const controls = [makeCall(), makeCall(), makeCall()]
    let next = 0
    tasks.$tools = [updatingTool({ parallel: true, produce: () => controls[next++].call })]
    await tasks.run([callOf("stream"), callOf("stream"), callOf("stream")], {})
    const [first, second, third] = tasks.running()
    const now = Date.now()
    const clock = vi.spyOn(Date, "now")
    try {
      clock.mockReturnValue(now + 100)
      tasks.done(second.id, { content: "second done first" })
      clock.mockReturnValue(now + 150)
      tasks.done(third.id, { content: "third done second" })
      clock.mockReturnValue(now + 200)
      tasks.done(first.id, { content: "first done last" })
      expect(tasks.info().map((task) => task.id)).toEqual([first.id, second.id, third.id])
      expect(tasks.info({ sort: true }).map((task) => task.id)).toEqual([
        first.id,
        third.id,
        second.id,
      ])
    } finally {
      clock.mockRestore()
      for (const ctrl of controls) ctrl.finish()
      await flush()
    }
  })

  test("an explicit larger limit can return the complete inventory", async () => {
    const tasks = new Tasks()
    tasks.$tools = [syncTool, taskListTool]
    await tasks.run(
      Array.from({ length: 25 }, () => callOf("sync", { value: "done" })),
      {}
    )
    const [listed] = await tasks.run(
      [callOf("task_list", { includeFinished: true, limit: 200 })],
      {}
    )
    const meta = listed.meta as { tasks: unknown[]; total: number }
    expect(meta.tasks).toHaveLength(25)
    expect(meta.total).toBe(25)
    expect(justText(listed.content)).not.toContain("Showing")
    const [active] = await tasks.run([callOf("task_list")], {})
    expect(active.meta).toMatchObject({ tasks: [], total: 0 })
  })

  test.each([0, -1, 201])("rejects an invalid limit: %s", async (limit) => {
    const tasks = new Tasks()
    tasks.$tools = [taskListTool]
    const [listed] = await tasks.run([callOf("task_list", { limit })], {})
    expect(listed.isError).toBe(true)
  })
})
