import type { Message } from "@zaly/ai"
import type { Node } from "@zaly/tui"
import type { App } from "../src/app/app.ts"

import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { Box } from "@zaly/tui/widgets/box"
import { Doc } from "@zaly/tui/widgets/doc"
import { expect, test } from "vitest"
import { messageWidgets } from "../src/app/message.ts"
import { userMessage } from "../src/app/widgets/user.ts"

function descendants(node: Node): Node[] {
  return [node, ...node.children.flatMap(descendants)]
}

test("ordinary user content uses a document without inferring Bash from text", async () => {
  const node = userMessage({ message: { role: "user", content: "!not a shell command" } })
  const rows = await node.render(await createCtx({ width: 80 }))
  expect(stripAnsi(rows.join("\n"))).toContain("!not a shell command")
  expect(descendants(node).filter((child) => child instanceof Doc)).toHaveLength(1)
})

test("stored user-bash kind selects an inherited zero-padding code block", async () => {
  const node = userMessage({
    message: { role: "user", kind: "user-bash", content: "!echo example" },
  })
  const rows = await node.render(await createCtx({ width: 80 }))
  expect(stripAnsi(rows.join("\n"))).toContain("!echo example")
  expect(descendants(node).filter((child) => child instanceof Doc)).toHaveLength(0)
  const block = descendants(node).find(
    (child) => child instanceof Box && child.state.style === "inherit"
  )
  expect(block).toBeDefined()
  expect(block?.state).toMatchObject({ padding: 0 })
})

test("the outer message factory supplies the finalized saved message", async () => {
  const app = { ctx: { widgets: new WidgetCollection() } } as unknown as App
  const pending: Message<"user"> = { id: "pending", role: "user", content: "draft" }
  const [entry] = messageWidgets([pending], app, { pending: true })
  const ctx = await createCtx({ width: 80 })
  const first = await entry.widgets[0]().render(ctx)
  expect(stripAnsi(first.join("\n"))).toContain("draft")
  entry.setMessage?.({ ...pending, content: "saved", kind: "user-bash" })
  entry.setPending?.(false)
  const saved = entry.widgets[0]()
  const rows = await saved.render(ctx)
  expect(stripAnsi(rows.join("\n"))).toContain("saved")
  expect(descendants(saved).filter((child) => child instanceof Doc)).toHaveLength(0)
})
