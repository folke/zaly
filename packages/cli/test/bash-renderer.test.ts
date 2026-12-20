import type { BashTool } from "@zaly/agent"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx, createNode } from "@zaly/tui"
import { widget } from "@zaly/tui/widgets/widget"
import { expect, test } from "vitest"
import { ToolView } from "../src/app/widgets/tool.ts"
import { toolRenderer } from "../src/app/widgets/tools/registry.ts"
import { toolApp } from "./helpers/tool-app.ts"

test("Bash renders distinct sandbox violations after the command output", async () => {
  const violation = { line: "deny openat /workspace/probe", timestamp: new Date() }
  const view = new ToolView<BashTool>({
    call: { id: "bash", name: "bash", params: { command: "touch probe" }, type: "tool-call" },
    cwd: "/workspace",
    result: {
      content: "Read-only file system",
      meta: { violations: [violation, violation] },
    },
  })
  const node = createNode(() => widget(toolRenderer<BashTool>("bash").result)(view.attach()))
  const rows = await node.render(await createCtx({ width: 100 }))
  const output = stripAnsi(rows.join("\n"))
  const warning = "Sandbox violation:"
  expect(output.split("Read-only file system")[1]).toContain(`${warning} deny openat`)
  expect(output.match(/deny openat/g)).toHaveLength(1)
})

test.each(["preview", "full"] as const)(
  "Bash %s wraps long output without losing its end",
  async (mode) => {
    const view = new ToolView<BashTool>({
      call: { id: "bash", name: "bash", params: { command: "printf output" }, type: "tool-call" },
      cwd: "/workspace",
      result: { content: `${"long output ".repeat(12)}TAIL_MARKER` },
    })
    const node = createNode(() =>
      widget(toolRenderer<BashTool>("bash").result)(view.attach(toolApp({ mode })))
    )
    try {
      const ctx = await createCtx({ width: 40 })
      const rows = await node.render(ctx)
      const output = stripAnsi(rows.join("\n"))
      expect(output).toContain("TAIL_MARKER")
      expect(output).not.toContain("…")
    } finally {
      node.unmount()
    }
  }
)

test.each(["preview", "full"] as const)(
  "Bash %s shows the same prepared violation groups",
  async (mode) => {
    const line = "deny openat /home/test/.bun/install/cache/@t@/ — 12 files"
    const view = new ToolView<BashTool>({
      call: { id: "bash", name: "bash", params: { command: "bun test" }, type: "tool-call" },
      cwd: "/workspace",
      result: { content: "output", meta: { violations: [{ line, timestamp: new Date() }] } },
    })
    const node = createNode(() =>
      widget(toolRenderer<BashTool>("bash").result)(view.attach(toolApp({ mode })))
    )
    try {
      const rows = await node.render(await createCtx({ width: 120 }))
      const output = stripAnsi(rows.join("\n"))
      expect(output).toContain(`Sandbox violation: ${line}`)
      expect(output.match(/12 files/g)).toHaveLength(1)
      expect(output).not.toContain("Possible sandbox")
    } finally {
      node.unmount()
    }
  }
)
