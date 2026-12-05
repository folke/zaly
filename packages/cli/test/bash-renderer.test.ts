import type { BashTool } from "@zaly/agent"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { show } from "@zaly/tui/widgets/show"
import { expect, test } from "vitest"
import { ToolView } from "../src/app/widgets/tool.ts"
import { toolRenderer } from "../src/app/widgets/tools/registry.ts"

test.each([false, true])(
  "Bash renders distinct sandbox violations after the command output (possible: %s)",
  async (possibleViolations) => {
    const violation = { line: "deny openat /workspace/probe", timestamp: new Date() }
    const view = new ToolView<BashTool>({
      call: { id: "bash", name: "bash", params: { command: "touch probe" }, type: "tool-call" },
      cwd: "/workspace",
      result: {
        content: "Read-only file system",
        meta: { possibleViolations, violations: [violation, violation] },
      },
    })
    const result = toolRenderer<BashTool>("bash").result(view)
    expect(result).toHaveLength(2)
    const rows = await show({ children: () => result, when: true }).render(
      await createCtx({ width: 100 })
    )
    const output = stripAnsi(rows.join("\n"))
    const warning = possibleViolations ? "Possible sandbox violation:" : "Sandbox violation:"
    expect(output.split("Read-only file system")[1]).toContain(`${warning} deny openat`)
    expect(output.match(/deny openat/g)).toHaveLength(1)
  }
)
