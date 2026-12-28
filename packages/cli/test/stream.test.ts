import type { AgentContextEvents, AgentEvents } from "@zaly/agent"
import type { SessionEvents, SessionNode } from "@zaly/agent/session"
import type { Message, StreamEvent, ToolCallPart } from "@zaly/ai"
import type { Node } from "@zaly/tui"
import type { StreamAppendOptions } from "@zaly/tui/renderer"
import type { App } from "../src/app/app.ts"

import { justText } from "@zaly/ai"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { Emitter } from "@zaly/shared"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { Box } from "@zaly/tui/widgets/box"
import { afterEach, expect, test, vi } from "vitest"
import { Renderer } from "../../tui/src/renderer/renderer.ts"
import { MockReader, MockWriter } from "../../tui/test/renderer/mock.ts"
import { attachStream } from "../src/app/stream.ts"
import { toolAppFixture } from "./helpers/tool-app.ts"

const ai = await import("@zaly/ai")

const streams: ReturnType<typeof attachStream>[] = []
afterEach(() => {
  for (const stream of streams.splice(0)) stream.reset()
  vi.restoreAllMocks()
})

async function setup({ lazy = false } = {}) {
  const nodes: Node[] = []
  const entries: { create: () => Node | readonly Node[]; opts?: StreamAppendOptions }[] = []
  const ctx = await createCtx({ width: 160 })
  const agent = Object.assign(new Emitter<AgentEvents>(), {
    ctx: Object.assign(new Emitter<AgentContextEvents>(), { cwd: process.cwd() }),
    session: new Emitter<SessionEvents>(),
  })
  const app = {
    ...toolAppFixture(),
    agent,
    ctx: { widgets: new WidgetCollection() },
    renderer: {
      stream: {
        append: (create: () => Node | readonly Node[], opts?: StreamAppendOptions) => {
          entries.push({ create, opts })
          if (!lazy) nodes.push(...[create()].flat())
        },
      },
    },
  } as unknown as App
  const stream = attachStream(app)
  streams.push(stream)
  const output = async () => {
    const rows = await Promise.all(nodes.map((node) => node.render(ctx)))
    return stripAnsi(rows.flat().join("\n"))
  }
  return {
    agent,
    entries,
    state: app.state,
    widgets: app.ctx.widgets,
    nodes,
    stream,
    event: (event: StreamEvent) => agent.emit("stream-event", { event }),
    output,
    contains: async (text: string) => {
      const rendered = await output()
      return rendered.includes(text)
    },
  }
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 2000
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for streamed preview")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const delta = (
  args: string,
  extra: Partial<Extract<StreamEvent, { type: "tool-call-delta" }>> = {}
): StreamEvent => ({
  type: "tool-call-delta",
  key: "0",
  id: "call-0",
  name: "write",
  args,
  ...extra,
})
const call = (id = "call-0", path = "final.py"): ToolCallPart => ({
  type: "tool-call",
  id,
  name: "write",
  params: { path, content: "written content\n" },
})

test.each(["system", "user", "assistant"] as const)(
  "pending custom %s messages settle in place with committed props",
  async (role) => {
    const view = await setup()
    view.widgets.register({
      type: "message",
      kind: "notice",
      render: (props) => justText(props.message.content),
    })
    const message: Message = { id: "notice", role, kind: "notice", content: "queued" }
    await view.agent.emit("pending", { messages: [message] })
    const node = view.nodes[0]
    expect(await view.output()).toContain("queued")
    expect(node.state.sticky).toBe(true)
    await view.agent.session.emit("node", {
      node: {
        type: "message",
        uuid: "notice",
        ts: 1,
        message: { id: "notice", role, kind: "notice", content: "committed" },
      },
    })
    expect(view.nodes).toEqual([node])
    expect(await view.output()).toContain("committed")
    expect(await view.output()).not.toContain("queued")
    expect(node.state.sticky).toBe(false)
  }
)

test("committed kind messages without a preview append between text segments", async () => {
  const view = await setup()
  view.widgets.register({ type: "message", kind: "notice", render: () => "notice" })
  await view.event({ type: "text-delta", delta: "before" })
  await view.agent.session.emit("node", {
    node: {
      type: "message",
      uuid: "notice",
      ts: 1,
      message: { role: "system", kind: "notice", content: "body" },
    },
  })
  await view.event({ type: "text-delta", delta: "after" })
  expect(view.nodes).toHaveLength(3)
  const output = await view.output()
  expect(output.indexOf("before")).toBeLessThan(output.indexOf("notice"))
  expect(output.indexOf("notice")).toBeLessThan(output.indexOf("after"))
  expect(view.nodes[0].state.sticky).toBe(false)
})

test.each(["custom", "state"] as const)(
  "live session %s nodes render between text segments",
  async (type) => {
    const view = await setup()
    view.widgets.register({
      type: `session:${type}`,
      kind: "notice",
      render: (props: { node: SessionNode<"custom" | "state"> }) => String(props.node.data.label),
    })
    await view.event({ type: "text-delta", delta: "before" })
    const record: SessionNode<typeof type> = {
      type,
      kind: "notice",
      uuid: "notice",
      ts: 1,
      data: { label: "snapshot" },
    }
    await view.agent.session.emit("node", { node: record })
    await view.event({ type: "text-delta", delta: "after" })
    expect(view.nodes).toHaveLength(3)
    const output = await view.output()
    expect(output.indexOf("before")).toBeLessThan(output.indexOf("snapshot"))
    expect(output.indexOf("snapshot")).toBeLessThan(output.indexOf("after"))
  }
)

test("unregistered session records and hidden custom messages do not split a text segment", async () => {
  const view = await setup()
  const render = vi.fn(() => "hidden")
  view.widgets.register({ type: "message", kind: "notice", render })
  await view.event({ type: "text-delta", delta: "before" })
  await view.agent.session.emit("node", {
    node: { type: "state", kind: "unknown", uuid: "state", ts: 1, data: {} },
  })
  await view.agent.session.emit("node", {
    node: { type: "custom", kind: "unknown", uuid: "custom", ts: 2, data: {} },
  })
  await view.agent.session.emit("node", {
    node: {
      type: "message",
      uuid: "hidden",
      ts: 3,
      message: { role: "system", kind: "notice", content: "hidden", meta: { visible: false } },
    },
  })
  await view.event({ type: "text-delta", delta: "after" })
  expect(view.nodes).toHaveLength(1)
  expect(await view.output()).toContain("beforeafter")
  expect(render).not.toHaveBeenCalled()
})

test("committing ordinary assistant and tool messages does not duplicate live previews", async () => {
  const view = await setup()
  await view.event({ type: "text-delta", delta: "answer" })
  await view.agent.session.emit("node", {
    node: {
      type: "message",
      uuid: "assistant",
      ts: 1,
      message: { role: "assistant", content: "answer" },
    },
  })
  await view.agent.emit("tool-calls", { calls: [call()] })
  await view.agent.session.emit("node", {
    node: {
      type: "message",
      uuid: "calls",
      ts: 2,
      message: { role: "assistant", content: [call()] },
    },
  })
  await view.agent.emit("tool-result", {
    call: call(),
    result: { content: "ok", meta: { path: "final.py", original: "" } },
  })
  await view.agent.session.emit("node", {
    node: {
      type: "message",
      uuid: "results",
      ts: 3,
      message: {
        role: "tool",
        content: [{ type: "tool-result", id: "call-0", name: "write", content: "ok" }],
      },
    },
  })
  expect(view.nodes).toHaveLength(2)
  expect(await view.output()).toContain("answer")
  expect(await view.output()).toContain("written content")
})

test("live transcript entries can be recreated with settled content and the current mode", async () => {
  const view = await setup({ lazy: true })
  const unregister = view.widgets.register({
    type: "message",
    kind: "notice",
    render: (props) => `${props.mode}: ${justText(props.message.content)}`,
  })
  const unregisterSession = view.widgets.register({
    type: "session:custom",
    kind: "record",
    render: () => "old record renderer",
  })
  const user: Message = { id: "notice", role: "user", kind: "notice", content: "queued" }
  await view.agent.emit("pending", { messages: [user] })
  view.stream.onMessage({ ...user, content: "committed" })
  await view.event({ type: "text-delta", delta: "answer" })
  await view.agent.emit("tool-calls", { calls: [call()] })
  await view.agent.emit("tool-result", {
    call: call(),
    result: { content: "ok", meta: { path: "final.py", original: "" } },
  })
  view.stream.flush()

  view.stream.onSessionNode({ type: "custom", kind: "record", uuid: "record", ts: 1, data: {} })
  expect(view.entries).toHaveLength(4)
  for (const { opts } of view.entries) expect(opts?.revive).toBe(true)
  view.nodes.push(...view.entries.flatMap(({ create }) => create()))
  const preview = await view.output()
  expect(preview).toContain("preview: committed")
  expect(preview).toContain("old record renderer")
  expect(preview).toContain("answer")
  expect(preview).toContain("final.py")
  expect(preview).toContain("written content")

  await Promise.all(view.nodes.splice(0).map((node) => node.emit("unmount")))
  unregister()
  unregisterSession()
  view.widgets.register({
    type: "message",
    kind: "notice",
    render: (props) => `new ${props.mode}: ${justText(props.message.content)}`,
  })
  view.widgets.register({
    type: "session:custom",
    kind: "record",
    render: () => "new record renderer",
  })
  view.state.view = "compact"
  view.nodes.push(...view.entries.flatMap(({ create }) => create()))
  const compact = await view.output()
  expect(compact).toContain("new compact: committed")
  expect(compact).toContain("new record renderer")
  expect(compact).not.toContain("old record renderer")
  expect(compact).toContain("answer")
  expect(compact).toContain("final.py")
  expect(compact).not.toContain("written content")
})

test("streamed compact blocks join across steps and keep their spacing on revival", async () => {
  const view = await setup({ lazy: true })
  await view.event({ type: "reasoning-delta", delta: "first thought" })
  await view.event(call())
  await view.agent.emit("step-end", { step: 0, outcome: "tool-calls" })
  view.stream.onSessionNode({
    type: "state",
    kind: "hidden",
    uuid: "hidden",
    ts: 1,
    data: {},
  })
  await view.event({ type: "reasoning-delta", delta: "next thought" })
  await view.event({ type: "text-delta", delta: "assistant prose" })
  await view.event(call("call-1"))
  const user = { id: "new-turn", role: "user", content: "new turn" } as const
  await view.agent.emit("pending", { messages: [user] })
  await view.event({ type: "reasoning-delta", delta: "new thought" })
  view.stream.onMessage(user)
  view.stream.flush()

  const render = async () => {
    const renderer = new Renderer({
      altScreen: true,
      hookSignals: false,
      stdin: new MockReader(),
      stdout: new MockWriter(160, 40),
    })
    renderer.start()
    try {
      const blocks: Node[][] = []
      for (const [index, { create }] of view.entries.entries())
        renderer.stream.append(() => {
          const nodes = [create()].flat()
          blocks[index] = nodes
          return nodes
        })
      await renderer.render()
      view.nodes.push(...blocks.flat())
      return view.nodes.map((node) => {
        if (!(node instanceof Box)) throw new Error("Expected a transcript bubble")
        return node.state.padding
      })
    } finally {
      renderer.stop()
    }
  }
  const gap = [1, 0, 0, 0]
  expect(await render()).toEqual([gap, gap, gap, gap, gap, gap, gap])
  await Promise.all(view.nodes.splice(0).map((node) => node.emit("unmount")))
  view.state.view = "compact"
  const joined = [0, 0, 0, 0]
  expect(await render()).toEqual([gap, joined, joined, gap, gap, gap, gap])
})

test("partial JSON shows a write destination before finalization and reuses its widget", async () => {
  const view = await setup()
  await view.event(delta('{"path":"early.py","content":"unfinished'))
  expect(view.nodes).toHaveLength(1)
  await until(() => view.contains("early.py"))
  const node = view.nodes[0]
  await view.event(call())
  await view.agent.emit("tool-calls", { calls: [call()] })
  expect(view.nodes).toEqual([node])
  expect(await view.output()).toContain("final.py")
  expect(await view.output()).not.toContain("early.py")
  await view.agent.emit("tool-result", {
    call: call(),
    result: { content: "ok", meta: { path: "final.py", original: "" } },
  })
  expect(await view.output()).toContain("written content")
})

test("name and id can arrive after the first argument fragments", async () => {
  const view = await setup()
  await view.event({ type: "tool-call-delta", key: "0", delta: '{"path":"late.py"' })
  expect(view.nodes).toHaveLength(0)
  await view.event({
    type: "tool-call-delta",
    key: "0",
    id: "late",
    name: "write",
    delta: ',"content":"body',
  })
  await until(() => view.contains("late.py"))
  await view.event(call("late", "complete.py"))
  expect(view.nodes).toHaveLength(1)
  expect(await view.output()).toContain("complete.py")
})

test("parallel same-name calls and interleaved text retain their own previews/results", async () => {
  const view = await setup()
  await view.event(delta('{"path":"one.py"}'))
  await view.event({ type: "text-delta", delta: "between calls" })
  await view.event(delta('{"path":"two.py"}', { key: "1", id: "call-1" }))
  await until(async () => {
    const output = await view.output()
    return output.includes("one.py") && output.includes("two.py")
  })
  await view.agent.emit("tool-calls", {
    calls: [call("call-1", "two.py"), call("call-0", "one.py")],
  })
  await view.agent.emit("tool-result", {
    call: call("call-1", "two.py"),
    result: { content: "ok", meta: { original: "", path: "two.py" } },
  })
  await view.output()
  expect(view.nodes[0].state.sticky).toBe(true)
  expect(view.nodes[2].state.sticky).toBe(false)
  await view.agent.emit("tool-result", {
    call: call("call-0", "one.py"),
    result: { content: "ok", meta: { original: "", path: "one.py" } },
  })
  expect(view.nodes).toHaveLength(3)
  expect(await view.output()).toContain("between calls")
  const output = await view.output()
  expect(output.match(/written content/g)).toHaveLength(2)
})

test("complete calls without deltas still render normally", async () => {
  const view = await setup()
  await view.agent.emit("tool-calls", { calls: [call()] })
  expect(view.nodes).toHaveLength(1)
  expect(await view.output()).toContain("final.py")
})

test("generic call parameters and descriptions update reactively", async () => {
  const view = await setup()
  await view.event(
    delta('{"command":"echo first","description":"First command"}', { name: "bash" })
  )
  await until(() => view.contains("First command"))
  await view.event(
    delta('{"command":"echo second","description":"Second command"}', { name: "bash" })
  )
  await until(() => view.contains("Second command"))
  // The description can update before asynchronous command highlighting.
  await until(() => view.contains("echo second"))
  const output = await view.output()
  expect(output).toContain("echo second")
  expect(output).not.toContain("First command")
  expect(output).not.toContain("echo first")
})

test("failed or non-object repairs preserve the last usable parameter preview", async () => {
  const view = await setup()
  const parse = vi.spyOn(ai, "parseJson")
  await view.event(delta('{"path":"keep.py"}'))
  await until(() => view.contains("keep.py"))
  await view.event(delta("not an object"))
  await until(() => parse.mock.calls.length >= 1)
  expect(await view.output()).toContain("keep.py")
})

test("step completion settles unfinished previews and permits reuse of delta keys", async () => {
  const view = await setup()
  await view.event(delta('{"path":"first.py"}'))
  await until(() => view.contains("first.py"))
  await view.agent.emit("step-end", { step: 0, outcome: "error" })
  expect(view.nodes[0].state.sticky).toBe(false)
  await view.event(delta('{"path":"second.py"}'))
  await until(() => view.contains("second.py"))
  expect(view.nodes).toHaveLength(2)
  expect(await view.output()).toContain("first.py")
})

test("an older async parse cannot overwrite a finalized call", async () => {
  const view = await setup()
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof ai.parseJson>>>()
  vi.spyOn(ai, "parseJson").mockImplementationOnce(() => pending.promise)
  await view.event(delta('{"path":"stale.py"'))
  await view.event(call())
  pending.resolve({ success: true, data: { path: "stale.py" }, repaired: true })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(await view.output()).toContain("final.py")
  expect(await view.output()).not.toContain("stale.py")
})

test("newer argument buffers win over older async repairs", async () => {
  const view = await setup()
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof ai.parseJson>>>()
  const parse = ai.parseJson
  vi.spyOn(ai, "parseJson")
    .mockImplementationOnce(() => pending.promise)
    .mockImplementation(parse)
  await view.event(delta('{"path":"stale.py"'))
  await view.event(delta('{"path":"newest.py"}'))
  pending.resolve({ success: true, data: { path: "stale.py" }, repaired: true })
  await until(() => view.contains("newest.py"))
  expect(await view.output()).not.toContain("stale.py")
})

test.each(["flush", "reset"] as const)(
  "%s prevents stale repairs and allows a fresh next step",
  async (method) => {
    const view = await setup()
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof ai.parseJson>>>()
    const parse = ai.parseJson
    vi.spyOn(ai, "parseJson")
      .mockImplementationOnce(() => pending.promise)
      .mockImplementation(parse)
    await view.event(delta('{"path":"stale.py"'))
    view.stream[method]()
    pending.resolve({ success: true, data: { path: "stale.py" }, repaired: true })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(await view.output()).not.toContain("stale.py")
    if (method === "reset") view.stream.attach()
    await view.event(delta('{"path":"next.py"}'))
    await until(() => view.contains("next.py"))
    expect(view.nodes).toHaveLength(2)
  }
)
