import type { SessionNode } from "@zaly/agent/session"
import type { Message } from "@zaly/ai"
import type { App } from "../src/app/app.ts"

import { justText } from "@zaly/ai"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx, createRender } from "@zaly/tui"
import { text } from "@zaly/tui/widgets/text"
import { afterEach, expect, test, vi } from "vitest"
import { mockMountCtx } from "../../tui/test/renderer/mock.ts"
import { messageWidgets, sessionNodeWidgets } from "../src/app/message.ts"
import { toolAppFixture } from "./helpers/tool-app.ts"

const app = {
  ...toolAppFixture(),
  ctx: { widgets: new WidgetCollection() },
} as unknown as App

afterEach(() => Object.assign(app.ctx, { widgets: new WidgetCollection() }))

async function renderMessages(messages: Message[]) {
  const groups = messageWidgets(messages, app)
  const rendered: string[] = []
  for (const group of groups) {
    for (const make of group.widgets) {
      let node: ReturnType<typeof make> | undefined
      const rows = await createRender(() => (node = make()))
      rendered.push(...rows)
      node?.unmount()
    }
  }
  return stripAnsi(rendered.join("\n"))
}

test.each([false, true, undefined])(
  "tool result indexing honors message visible=%s",
  async (visible) => {
    const messages: Message[] = [
      {
        role: "assistant",
        content: [
          { type: "tool-call", id: "call", name: "bash", params: { command: "echo example" } },
        ],
      },
      {
        role: "tool",
        meta: { visible },
        content: [
          {
            type: "tool-result",
            id: "call",
            name: "bash",
            isError: false,
            content: [{ type: "text", text: "PRIVATE_TOOL_OUTPUT" }],
          },
        ],
      },
    ]
    const rendered = await renderMessages(messages)
    expect(rendered).toContain("echo example")
    if (visible === false) expect(rendered).not.toContain("PRIVATE_TOOL_OUTPUT")
    else expect(rendered).toContain("PRIVATE_TOOL_OUTPUT")
  }
)

test.each(["system", "user", "assistant", "tool"] as const)(
  "kind renderers replace the whole %s message before role fallback",
  async (role) => {
    app.ctx.widgets.register({
      type: "message",
      kind: "notice",
      render: ({ message }) => `custom:${message.role}`,
    })
    const message = {
      role,
      kind: "notice",
      content: role === "tool" ? [] : "default body",
    } as Message
    const output = await renderMessages([message])
    expect(output.trim()).toBe(`${role === "user" ? "❯" : "●"} custom:${role}`)
  }
)

test.each(["function", "widget"] as const)(
  "custom %s factories retain reactive message props without reconstruction",
  async (form) => {
    const make = vi.fn((props: { message: Message }) => text(() => justText(props.message.content)))
    app.ctx.widgets.register(
      form === "function"
        ? Object.assign(make, { type: "message" as const, kind: "notice" })
        : { type: "message", kind: "notice", widget: make }
    )
    const [entry] = messageWidgets([{ role: "system", kind: "notice", content: "initial" }], app)
    const node = entry.widgets[0]()
    const ctx = await createCtx({ width: 40 })
    const initial = await node.render(ctx)
    expect(stripAnsi(initial.join("\n")).trim()).toBe("● initial")
    entry.setMessage?.({ role: "system", kind: "notice", content: "updated" })
    const updated = await node.render(ctx)
    expect(stripAnsi(updated.join("\n")).trim()).toBe("● updated")
    expect(make).toHaveBeenCalledOnce()
    await node.emit("unmount")
  }
)

test("hidden kind messages never construct their renderer", () => {
  const make = vi.fn(() => text("hidden"))
  app.ctx.widgets.register({ type: "message", kind: "notice", widget: make })
  expect(
    messageWidgets(
      [{ role: "system", kind: "notice", content: "hidden", meta: { visible: false } }],
      app
    )
  ).toEqual([])
  expect(make).not.toHaveBeenCalled()
})

test("unknown kinds use the existing role fallback", async () => {
  expect(
    await renderMessages([{ role: "assistant", kind: "unknown", content: "fallback body" }])
  ).toContain("fallback body")
})

test("custom message props update in place and the host releases pending widgets", async () => {
  const dispose = vi.fn((_props: { message: Message }) => {})
  app.ctx.widgets.register({
    type: "message",
    kind: "notice",
    render: (props) => justText(props.message.content),
    dispose,
  })
  const [entry] = messageWidgets(
    [{ id: "notice", role: "system", kind: "notice", content: "queued" }],
    app,
    { pending: true }
  )
  const node = entry.widgets[0]().mount(mockMountCtx())
  const ctx = await createCtx({ width: 40 })
  const queued = await node.render(ctx)
  expect(stripAnsi(queued.join("\n")).trim()).toMatch(/^\S+ queued$/)
  expect(node.state.sticky).toBe(true)
  entry.setMessage?.({ id: "notice", role: "system", kind: "notice", content: "committed" })
  entry.setPending?.(false)
  const committed = await node.render(ctx)
  expect(stripAnsi(committed.join("\n")).trim()).toBe("● committed")
  expect(node.state.sticky).toBe(false)
  node.unmount()
  expect(dispose).toHaveBeenCalledOnce()
  expect(dispose.mock.calls[0][0].message.content).toBe("committed")
})

test.each(["custom", "state"] as const)(
  "session %s renderers receive the original node and host pending state",
  async (type) => {
    const record: SessionNode<typeof type> = {
      type,
      kind: "notice",
      uuid: "record",
      ts: 1,
      data: { value: "snapshot" },
    }
    const render = vi.fn((props: { node: SessionNode<"custom" | "state"> }) =>
      String(props.node.data.value)
    )
    app.ctx.widgets.register({ type: `session:${type}`, kind: "notice", render })
    const [entry] = sessionNodeWidgets(record, app, { pending: true })
    const node = entry.widgets[0]().mount(mockMountCtx())
    const ctx = await createCtx({ width: 40 })
    const rows = await node.render(ctx)
    expect(stripAnsi(rows.join("\n")).trim()).toMatch(/^\S+ snapshot$/)
    expect(render.mock.calls[0][0].node).toBe(record)
    expect(node.state.sticky).toBe(true)
    entry.setPending?.(false)
    expect(node.state.sticky).toBe(false)
    const settled = await node.render(ctx)
    expect(stripAnsi(settled.join("\n")).trim()).toBe("● snapshot")
    node.unmount()
  }
)

test.each(["custom", "state"] as const)(
  "session %s bubble resolvers receive the node prop",
  async (type) => {
    const record: SessionNode<typeof type> = {
      type,
      kind: "notice",
      uuid: "record",
      ts: 1,
      data: { icon: "!" },
    }
    const bubble = vi.fn((props: { node: SessionNode<"custom" | "state"> }) => ({
      icon: String(props.node.data.icon),
    }))
    app.ctx.widgets.register({
      type: `session:${type}`,
      kind: "notice",
      bubble,
      render: () => "body",
    })
    const [entry] = sessionNodeWidgets(record, app)
    const node = entry.widgets[0]().mount(mockMountCtx())
    const rows = await node.render(await createCtx({ width: 40 }))
    expect(stripAnsi(rows.join("\n")).trim()).toBe("! body")
    expect(bubble.mock.calls[0][0].node).toBe(record)
    node.unmount()
  }
)

test("explicitly visible system messages still follow normal role rendering rules", () => {
  expect(
    messageWidgets([{ role: "system", content: "system-only", meta: { visible: true } }], app)
  ).toEqual([])
})

test("invisible assistant messages do not render tool calls or results", async () => {
  expect(
    await renderMessages([
      {
        role: "assistant",
        meta: { visible: false },
        content: [
          { type: "tool-call", id: "call", name: "bash", params: { command: "hidden command" } },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call",
            name: "bash",
            isError: false,
            content: [{ type: "text", text: "hidden result" }],
          },
        ],
      },
    ])
  ).toBe("")
})

test("message rules hide registered kinds, not ordinary conversation messages", async () => {
  const previous = app.state.views
  app.state.views = { ...previous, focus: { mode: "preview", message: { "*": "hidden" } } }
  app.state.view = "focus"
  app.ctx.widgets.register({ type: "message", kind: "notice", render: () => "CUSTOM_NOTICE" })
  try {
    const output = await renderMessages([
      { role: "user", content: "ORDINARY_USER" },
      { role: "assistant", content: "ORDINARY_ASSISTANT" },
      { role: "system", kind: "notice", content: "notice" },
    ])
    expect(output).toContain("ORDINARY_USER")
    expect(output).toContain("ORDINARY_ASSISTANT")
    expect(output).not.toContain("CUSTOM_NOTICE")
  } finally {
    app.state.view = "preview"
    app.state.views = previous
  }
})
