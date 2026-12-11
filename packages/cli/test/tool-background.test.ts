import type { Tool } from "@zaly/ai"

import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { expect, test } from "vitest"
import { Tasks } from "../../agent/src/tasks.ts"
import { toolCall, ToolView } from "../src/app/widgets/tool.ts"

test.each(["success", "error"] as const)(
  "completed live tasks drop background styling on %s",
  async (outcome) => {
    const finished = Promise.withResolvers<void>()
    const tool: Tool = {
      name: "unknown",
      params: {},
      validator: { cleanParams: async (params) => params, validateParams: async () => ({}) },
      call: async (_args, ctx) => {
        ctx.update?.("live preview")
        await finished.promise
        if (outcome === "error") throw new Error("final failure")
        return "final output"
      },
    }
    const tasks = new Tasks()
    tasks.$tools = [tool]
    tasks.graceMs = 1
    const call = {
      id: "call",
      name: "unknown",
      params: {},
      taskId: "live-task",
      type: "tool-call" as const,
    }
    const view = new ToolView({ call, cwd: process.cwd(), tasks })
    const node = toolCall(view, new WidgetCollection())
    const ctx = await createCtx({ width: 100 })
    try {
      const [response] = await tasks.run([call], {})
      view.result = response
      view.close()
      let rows = await node.render(ctx)
      let rendered = rows.join("\n")
      expect(rendered).toContain(ctx.style.warn("●"))
      expect(stripAnsi(rendered)).toContain("Continuing in the background…")
      finished.resolve()
      await tasks.killAll()
      rows = await node.render(ctx)
      rendered = rows.join("\n")
      expect(view.toolResult?.partial).toBe(true)
      expect(view.task?.status).toBe("done")
      expect(stripAnsi(rendered)).not.toContain("Continuing in the background…")
      expect(rendered).not.toContain(ctx.style.warn("●"))
      expect(rendered).toContain(
        outcome === "error" ? ctx.style.error("●") : ctx.style.success("●")
      )
      expect(stripAnsi(rendered)).toContain(outcome === "error" ? "final failure" : "final output")
    } finally {
      finished.resolve()
      await tasks.killAll()
      await node.emit("unmount")
    }
  }
)

test("backgrounded results show the timeline marker and errors take color priority", async () => {
  const view = new ToolView({
    call: { id: "call", name: "unknown", params: {}, type: "tool-call" },
    cwd: process.cwd(),
    result: { content: "partial output", partial: true },
  })
  const node = toolCall(view, new WidgetCollection())
  const ctx = await createCtx({ width: 100 })
  try {
    let rows = await node.render(ctx)
    let rendered = rows.join("\n")
    expect(rendered).toContain(ctx.style.warn("●"))
    expect(stripAnsi(rendered)).toContain("Continuing in the background…")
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
    expect(stripAnsi(rendered)).toContain("Continuing in the background…")
  } finally {
    await node.emit("unmount")
  }
})
