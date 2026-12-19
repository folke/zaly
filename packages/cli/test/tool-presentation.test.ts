import type { WidgetMode } from "@zaly/plugin"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { Box } from "@zaly/tui/widgets/box"
import { expect, test } from "vitest"
import { toolCall, ToolView } from "../src/app/widgets/tool.ts"
import { toolApp } from "./helpers/tool-app.ts"

function view(join = true) {
  return new ToolView({
    call: { id: "read", name: "read", params: { path: "test.txt" }, type: "tool-call" },
    cwd: process.cwd(),
    join,
    result: { content: "Visible read result" },
  })
}

const cases = (["preview", "compact", "full"] as const).flatMap((mode) =>
  [false, true].flatMap((collapsed) => [false, true].map((join) => ({ mode, collapsed, join })))
)

test.each(cases)(
  "global $mode, collapsed=$collapsed, join=$join separates content and spacing",
  async ({ mode, collapsed, join }) => {
    const app = toolApp({ mode, collapsedTools: collapsed ? ["read"] : [] })
    const node = toolCall(view(join), app)
    const ctx = await createCtx({ width: 100 })
    try {
      const rows = await node.render(ctx)
      const content = stripAnsi(rows.join("\n"))
      const visible = mode === "full" || (mode === "preview" && !collapsed)
      expect(content.includes("Visible read result")).toBe(visible)
      if (!(node instanceof Box)) throw new Error("Expected a tool bubble")
      expect(node.state.padding).toEqual(mode === "compact" && join ? [0, 0, 0, 0] : [1, 0, 0, 0])
    } finally {
      node.unmount()
    }
  }
)

test("mode and collapsed-tool changes update the same tool widget reactively", async () => {
  const app = toolApp({ collapsedTools: ["read"] })
  const node = toolCall(view(), app)
  const ctx = await createCtx({ width: 100 })
  if (!(node instanceof Box)) throw new Error("Expected a tool bubble")
  const check = async (mode: WidgetMode, collapsed: boolean, visible: boolean, joined: boolean) => {
    app.state.mode = mode
    app.$.ui.collapsedTools = collapsed ? ["read"] : []
    const rows = await node.render(ctx)
    expect(stripAnsi(rows.join("\n")).includes("Visible read result")).toBe(visible)
    expect(node.state.padding).toEqual(joined ? [0, 0, 0, 0] : [1, 0, 0, 0])
  }
  try {
    await check("preview", true, false, false)
    await check("compact", true, false, true)
    await check("preview", true, false, false)
    await check("preview", false, true, false)
    await check("full", true, true, false)
  } finally {
    node.unmount()
  }
})

test("rendering a persisted tool does not require an active agent", async () => {
  const app = toolApp()
  Object.defineProperty(app, "agent", {
    get() {
      throw new Error("agent not loaded yet")
    },
  })
  const node = toolCall(view(), app)
  try {
    const ctx = await createCtx({ width: 100 })
    const rows = await node.render(ctx)
    expect(stripAnsi(rows.join("\n"))).toContain("Visible read result")
  } finally {
    node.unmount()
  }
})
