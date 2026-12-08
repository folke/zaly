import type { WriteTool } from "@zaly/agent"

import { expect, test } from "vitest"
import { ToolView } from "../src/app/widgets/tool.ts"

function typed<T>(value: T): T {
  return value
}

test("tool views retain inferred structured result and metadata types", () => {
  const view = new ToolView<WriteTool>({
    call: { id: "c1", name: "write", params: { path: "file", content: "x" }, type: "tool-call" },
    cwd: process.cwd(),
    result: {
      content: "written",
      result: { bytes: 1, lines: 1, ok: true, path: "file" },
      meta: { full: true, kind: "write", mtime: 1, path: "file" },
    },
  })
  try {
    expect(typed<number | undefined>(view.result?.result?.bytes)).toBe(1)
    expect(typed<string | undefined>(view.result?.meta?.path)).toBe("file")
    // @ts-expect-error Renderer-facing structured values retain their inferred types.
    typed<string | undefined>(view.result?.result?.bytes)
  } finally {
    view.close()
  }
})
