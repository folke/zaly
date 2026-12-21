import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { Box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"
import { expect, test } from "vitest"
import { toolCall, ToolView } from "../src/app/widgets/tool.ts"
import { toolApp } from "./helpers/tool-app.ts"

function view() {
  return new ToolView({
    call: { id: "read", name: "read", params: { path: "test.txt" }, type: "tool-call" },
    cwd: process.cwd(),
    result: { content: "Visible read result" },
  })
}

const cases = (["preview", "compact", "full"] as const).flatMap((mode) =>
  ([undefined, "compact", "preview", "full", "hidden"] as const).flatMap((override) =>
    [0, 1].map((groupIdx) => ({ mode, override, groupIdx }))
  )
)

test.each(cases)(
  "view $mode, override=$override, groupIdx=$groupIdx",
  async ({ mode, override, groupIdx }) => {
    const app = toolApp({
      mode,
      views: { [mode]: { mode, tool: override ? { read: override } : undefined } },
    })
    const node = toolCall(view(), app)
    node.setGroupIdx(groupIdx)
    const ctx = await createCtx({ width: 100 })
    try {
      const rows = await node.render(ctx)
      const resolved = override ?? mode
      expect(stripAnsi(rows.join("\n")).includes("Visible read result")).toBe(
        resolved === "preview" || resolved === "full"
      )
      expect(rows.length === 0).toBe(resolved === "hidden")
      if (!(node instanceof Box)) throw new Error("Expected a tool bubble")
      expect(node.state.padding).toEqual(
        mode === "compact" && resolved === "compact" && groupIdx > 0 ? [0, 0, 0, 0] : [1, 0, 0, 0]
      )
    } finally {
      node.unmount()
    }
  }
)

test("view changes update the same tool widget reactively", async () => {
  const app = toolApp({ views: { focus: { mode: "preview", tool: { read: "hidden" } } } })
  const node = toolCall(view(), app)
  node.setGroupIdx(1)
  const ctx = await createCtx({ width: 100 })
  try {
    for (const [name, mode] of [
      ["preview", "preview"],
      ["compact", "compact"],
      ["full", "full"],
      ["focus", "hidden"],
      ["preview", "preview"],
    ] as const) {
      app.state.view = name
      const rows = await node.render(ctx)
      expect(stripAnsi(rows.join("\n")).includes("Visible read result")).toBe(
        mode === "preview" || mode === "full"
      )
      expect(rows.length === 0).toBe(mode === "hidden")
    }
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

test("result-only plugin overrides preserve the default call renderer", async () => {
  const app = toolApp()
  // api.tools.register(def, { result }) supplies an explicit undefined call.
  app.ctx.widgets.register({
    type: "tool",
    kind: "todo",
    call: undefined,
    result: () => text("Custom todo result"),
  })
  const todo = new ToolView({
    call: { id: "todo", name: "todo", params: { op: { action: "list" } }, type: "tool-call" },
    cwd: process.cwd(),
  })
  const node = toolCall(todo, app)
  const ctx = await createCtx({ width: 100 })
  try {
    const pendingRows = await node.render(ctx)
    const pending = stripAnsi(pendingRows.join("\n"))
    expect(pending).toContain("todo")
    expect(pending).not.toContain("Custom todo result")
    todo.result = { content: "Todo contents" }
    const completedRows = await node.render(ctx)
    const completed = stripAnsi(completedRows.join("\n"))
    expect(completed).toContain("todo")
    expect(completed).toContain("Custom todo result")
  } finally {
    node.unmount()
  }
})

test("call-only plugin overrides preserve the default result renderer", async () => {
  const app = toolApp()
  app.ctx.widgets.register({
    type: "tool",
    kind: "custom-tool",
    call: () => text("Custom call preview"),
    result: undefined,
  })
  const custom = new ToolView({
    call: { id: "custom", name: "custom-tool", params: {}, type: "tool-call" },
    cwd: process.cwd(),
    result: { content: "Default result body" },
  })
  const node = toolCall(custom, app)
  try {
    const ctx = await createCtx({ width: 100 })
    const rows = await node.render(ctx)
    const content = stripAnsi(rows.join("\n"))
    expect(content).toContain("Custom call preview")
    expect(content).toContain("Default result body")
  } finally {
    node.unmount()
  }
})

test("undefined presentation overrides retain built-in description settings", async () => {
  const app = toolApp()
  app.ctx.widgets.register({
    type: "tool",
    kind: "bash",
    result: () => text("Custom bash result"),
    showDescription: undefined,
  })
  const bash = new ToolView({
    call: {
      id: "bash",
      name: "bash",
      params: { command: "echo hello", description: "Hidden description" },
      type: "tool-call",
    },
    cwd: process.cwd(),
    result: { content: "hello" },
  })
  const node = toolCall(bash, app)
  try {
    const ctx = await createCtx({ width: 100 })
    const rows = await node.render(ctx)
    const content = stripAnsi(rows.join("\n"))
    expect(content).toContain("Custom bash result")
    // Bash renders its own description; the outer widget must not duplicate it.
    expect(content.match(/Hidden description/g)).toHaveLength(1)
  } finally {
    node.unmount()
  }
})
