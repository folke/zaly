import type { EditTool, EditToolMeta } from "@zaly/agent"

import { stripAnsi } from "@zaly/shared/ansi"
import {
  createCtx,
  createRender,
  createRoot,
  createSuspenseBoundary,
  provideContext,
  SuspenseContext,
} from "@zaly/tui"
import { widget } from "@zaly/tui/widgets/widget"
import { expect, test } from "vitest"
import { ToolView } from "../src/app/widgets/tool.ts"
import { editRenderer } from "../src/app/widgets/tools/edit.ts"

test("edit renderer handles pending results, patches, and legacy content snapshots reactively", async () =>
  createRoot(async () => {
    const boundary = createSuspenseBoundary()
    provideContext(SuspenseContext, boundary)
    const view = new ToolView<EditTool>({
      call: {
        type: "tool-call",
        id: "edit",
        name: "edit",
        params: { path: "file.txt", edits: [{ oldText: "before", newText: "after" }] },
      },
      cwd: process.cwd(),
    })
    const node = widget(editRenderer.result!)(view.attach())
    const ctx = await createCtx({ width: 80 })
    const output = async () => {
      const rows = await createRender(node, { ...ctx, boundary })
      return stripAnsi(rows.join("\n"))
    }
    const setMeta = (meta: EditToolMeta) => {
      view.result = { content: [{ type: "text", text: "ok" }], isError: false, meta }
    }
    try {
      expect(await output()).toBe("")
      setMeta({
        kind: "edit",
        path: "file.txt",
        mtime: 0,
        original: "before\n",
        patch: "--- original\n+++ modified\n@@ -1 +1 @@\n-before\n+after\n",
      })
      expect(await output()).toContain("before")
      expect(await output()).toContain("after")
      const patchNode = node.children[0]
      setMeta({
        kind: "edit",
        path: "file.txt",
        mtime: 0,
        original: "second before\n",
        patch: "--- original\n+++ modified\n@@ -1 +1 @@\n-second before\n+second after\n",
      })
      expect(node.children[0]).toBe(patchNode)
      expect(await output()).toContain("second before")
      expect(await output()).toContain("second after")
      setMeta({
        kind: "edit",
        path: "file.txt",
        mtime: 0,
        original: "legacy before\n",
        content: "legacy after\n",
      })
      expect(await output()).toContain("legacy before")
      expect(await output()).toContain("legacy after")
      const legacyNode = node.children[0]
      setMeta({
        kind: "edit",
        path: "file.txt",
        mtime: 0,
        original: "delete this content\n",
        content: "",
      })
      expect(node.children[0]).toBe(legacyNode)
      expect(await output()).toContain("delete this content")
      expect(await output()).not.toContain("legacy after")
      setMeta({
        kind: "edit",
        path: "file.txt",
        mtime: 0,
        original: "another before\n",
        patch: "--- original\n+++ modified\n@@ -1 +1 @@\n-another before\n+another after\n",
      })
      expect(await output()).toContain("another before")
      expect(await output()).toContain("another after")
    } finally {
      node.unmount()
      view.close()
    }
  }))
