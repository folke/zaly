import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { expect, test } from "vitest"
import { toolCall, ToolView } from "../src/app/widgets/tool.ts"

test("backgrounded results show the timeline marker and errors take color priority", async () => {
  const view = new ToolView({
    call: { id: "call", name: "unknown", params: {}, type: "tool-call" },
    cwd: process.cwd(),
    result: { content: "partial output", partial: true },
  })
  const node = toolCall(view)
  const ctx = await createCtx({ width: 100 })
  try {
    let rows = await node.render(ctx)
    let rendered = rows.join("\n")
    expect(rendered).toContain(ctx.style.warn("●"))
    expect(stripAnsi(rendered)).toContain("Continuing in background…")
    view.result = {
      content: "failed",
      error: { code: "ERROR", message: "failure" },
      isError: true,
      partial: true,
    }
    rows = await node.render(ctx)
    rendered = rows.join("\n")
    expect(rendered).toContain(ctx.style.error("●"))
    expect(rendered).not.toContain(ctx.style.warn("●"))
    expect(stripAnsi(rendered)).toContain("failure")
    expect(stripAnsi(rendered)).toContain("Continuing in background…")
  } finally {
    await node.emit("unmount")
    view.dispose()
  }
})
