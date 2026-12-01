import type { BashTool } from "@zaly/agent"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { show } from "@zaly/tui/widgets/show"
import { expect, test } from "vitest"
import { ToolView } from "../src/widgets/tool.ts"
import { toolRenderer } from "../src/widgets/tools/registry.ts"

test("Bash renders distinct sandbox violations after the command output", async () => {
  const violation = { line: "deny openat /workspace/probe", timestamp: new Date() }
  const view = new ToolView<BashTool>({
    call: { id: "bash", name: "bash", params: { command: "touch probe" }, type: "tool-call" },
    cwd: "/workspace",
    result: { content: "Read-only file system", meta: { violations: [violation, violation] } },
  })
  const result = toolRenderer<BashTool>("bash").result(view)
  expect(result).toHaveLength(2)
  const rows = await show(() => result).render(await createCtx({ width: 100 }))
  const output = stripAnsi(rows.join("\n"))
  expect(output).toMatch(/Read-only file system[\s\S]*Sandbox violation: deny openat/)
  expect(output.match(/deny openat/g)).toHaveLength(1)
})
