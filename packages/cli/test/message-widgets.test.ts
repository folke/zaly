import type { Message } from "@zaly/ai"
import type { App } from "../src/app/app.ts"

import { stripAnsi } from "@zaly/shared/ansi"
import { createRender } from "@zaly/tui"
import { expect, test } from "vitest"
import { messageWidgets } from "../src/app/message.ts"

const app = { $: { ui: { reasoning: false, collapsedTools: [] } } } as unknown as App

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
