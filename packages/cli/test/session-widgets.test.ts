import type { DeferredEntry, Node } from "@zaly/tui"
import type { App } from "../src/app/app.ts"

import { Session } from "@zaly/agent/session"
import { justText } from "@zaly/ai"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { expect, test, vi } from "vitest"
import { replay } from "../src/app/replay.ts"

function widgets() {
  const ret = new WidgetCollection()
  ret.register({
    type: "message",
    kind: "plain",
    render: (props) => justText(props.message.content),
  })
  ret.register({
    type: "session:custom",
    kind: "plain",
    render: (props) => String(props.node.data.label),
  })
  ret.register({
    type: "session:state",
    kind: "plain",
    render: (props) => String(props.node.data.label),
  })
  return ret
}

async function renderSession(session: Session, collection = widgets(), deferredKey?: string) {
  const nodes: Node[] = []
  const sticky: number[] = []
  const app = {
    ctx: { widgets: collection },
    $: { ui: { reasoning: false, collapsedTools: [] } },
    state: { mode: "preview" },
    config: { paths: { cwd: process.cwd() } },
    renderer: {
      running: true,
      terminal: { altScreen: deferredKey !== undefined },
      render: async () => {
        sticky.push(nodes.filter((node) => node.state.sticky).length)
      },
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        prependDeferred: (entries: readonly DeferredEntry[]) => {
          const first = entries.find(({ key }) => key === deferredKey)!.create()
          nodes.push(...(Array.isArray(first) ? first : [first as Node]))
        },
        waitIdle: async () => {},
      },
    },
  } as unknown as App
  try {
    await replay({ app, session })
    const ctx = await createCtx({ width: 120 })
    const output = await Promise.all(
      nodes.map(async (node) => {
        const rows = await node.render(ctx)
        return stripAnsi(rows.join("\n")).trim()
      })
    )
    return { output, sticky, pending: nodes.some((node) => node.state.sticky) }
  } finally {
    await Promise.all(nodes.map((node) => node.emit("unmount")))
  }
}

test("replay interleaves kind messages with custom records and each state change", async () => {
  const session = await Session.load()
  try {
    await session.add({ role: "user", kind: "plain", content: "first" })
    await session.setState("plain", { label: "state-one" })
    await session.addCustom({ kind: "plain", data: { label: "custom" } })
    await session.add({
      role: "system",
      kind: "plain",
      content: "hidden",
      meta: { visible: false },
    })
    await session.addCustom({ kind: "unknown", data: { label: "unregistered" } })
    await session.add({ role: "assistant", kind: "plain", content: "second" })
    await session.setState("plain", { label: "state-two" })
    const result = await renderSession(session)
    expect(result.output).toEqual(["❯ first", "● state-one", "● custom", "● second", "● state-two"])
    expect(result.sticky).toEqual([5, 5, 0])
    expect(result.pending).toBe(false)
  } finally {
    await session.close()
  }
})

test("replay renders sessions with no model messages", async () => {
  const session = await Session.load()
  try {
    await session.setState("plain", { label: "state-one" })
    await session.addCustom({ kind: "plain", data: { label: "custom" } })
    await session.setState("plain", { label: "state-two" })
    expect(session.messages).toHaveLength(0)
    const result = await renderSession(session)
    expect(result.output).toEqual(["● state-one", "● custom", "● state-two"])
  } finally {
    await session.close()
  }
})

test("replay limits visible timeline entries and retains a sticky tail for bare plugin nodes", async () => {
  const session = await Session.load()
  try {
    for (let i = 0; i < 225; i++)
      await session.addCustom({ kind: "plain", data: { label: `entry-${i}` } })
    const result = await renderSession(session)
    expect(result.output).toHaveLength(200)
    expect(new Set(result.output)).toEqual(
      new Set(Array.from({ length: 200 }, (_, i) => `● entry-${i + 25}`))
    )
    expect(result.sticky).toEqual([20, 20, 0])
    expect(result.pending).toBe(false)
  } finally {
    await session.close()
  }
})

test("fullscreen replay registers the whole timeline without creating its widgets", async () => {
  const session = await Session.load()
  const collection = widgets()
  let rendered = 0
  collection.register({
    kind: "deferred",
    render: () => String(++rendered),
    type: "session:custom",
  })
  const lookup = vi.spyOn(collection, "get")
  const keys: string[] = []
  const app = {
    $: { ui: { collapsedTools: [], reasoning: false } },
    state: { mode: "preview" },
    ctx: { widgets: collection },
    renderer: {
      render: async () => {},
      running: true,
      stream: {
        prependDeferred: (entries: readonly { key: string }[]) => {
          keys.push(...entries.map(({ key }) => key))
        },
      },
      terminal: { altScreen: true },
    },
  } as unknown as App
  try {
    const expected: string[] = []
    for (let i = 0; i < 225; i++)
      expected.push(await session.addCustom({ kind: "deferred", data: {} }))
    await replay({ app, session })
    expect(keys.filter((key) => expected.includes(key))).toEqual(expected)
    expect(lookup).not.toHaveBeenCalled()
    expect(rendered).toBe(0)
  } finally {
    await session.close()
  }
})

test("replay excludes custom records on inactive branches", async () => {
  const session = await Session.load()
  try {
    const base = await session.addCustom({ kind: "plain", data: { label: "base" } })
    await session.addCustom({ kind: "plain", data: { label: "orphan" } })
    await session.checkout(base)
    await session.addCustom({ kind: "plain", data: { label: "active" } })
    const result = await renderSession(session)
    expect(result.output).toEqual(["● base", "● active"])
  } finally {
    await session.close()
  }
})

test("replay projects compaction summaries before the tail without rendering checkpoint state", async () => {
  const session = await Session.load()
  try {
    await session.setState("plain", { label: "baseline" })
    await session.add({ role: "user", kind: "plain", content: "old" })
    await session.add({ role: "assistant", kind: "plain", content: "retained" })
    await session.compact({
      tail: 1,
      summary: { role: "system", kind: "plain", content: "summary" },
    })
    await session.addCustom({ kind: "plain", data: { label: "after" } })
    await session.setState("plain", { label: "updated" })
    const result = await renderSession(session)
    expect(result.output).toEqual(["● summary", "● retained", "● after", "● updated"])
  } finally {
    await session.close()
  }
})

test("tool results remain paired across the interleaved sticky-tail boundary", async () => {
  const session = await Session.load()
  try {
    const assistant = await session.add({
      role: "assistant",
      content: [
        {
          type: "tool-call",
          id: "write",
          name: "write",
          params: { path: "test.txt", content: "written body" },
        },
      ],
    })
    for (let i = 0; i < 20; i++)
      await session.addCustom({ kind: "plain", data: { label: `custom-${i}` } })
    await session.add({
      role: "tool",
      content: [
        {
          type: "tool-result",
          id: "write",
          name: "write",
          content: "ok",
          meta: { path: "test.txt", original: "" },
        },
      ],
    })
    const result = await renderSession(session)
    expect(result.output).toHaveLength(21)
    expect(result.output.join("\n")).toContain("written body")
    expect(result.sticky).toEqual([20, 20, 0])

    const fullscreen = await renderSession(session, widgets(), assistant)
    expect(fullscreen.output).toHaveLength(1)
    expect(fullscreen.output[0]).toContain("written body")
  } finally {
    await session.close()
  }
})
