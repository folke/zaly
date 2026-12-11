import type { ImagePart } from "@zaly/ai"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { show } from "@zaly/tui/widgets/show"
import { widget } from "@zaly/tui/widgets/widget"
import { expect, test } from "vitest"
import { mockMountCtx } from "../../tui/test/renderer/mock.ts"
import { ToolView } from "../src/app/widgets/tool.ts"
import { toolRenderer } from "../src/app/widgets/tools/registry.ts"

const png: ImagePart = {
  mime: "image/png",
  source: {
    data: "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWP4z8AAQVDqPwMDAEHSBfsYFwTiAAAAAElFTkSuQmCC",
    type: "base64",
  },
  type: "image",
}

function preview(name: "read" | "fetch") {
  const params = name === "read" ? { path: "test.png" } : { url: "https://example.com/test.png" }
  const view = new ToolView({
    call: { id: name, name, params, type: "tool-call" },
    cwd: process.cwd(),
  })
  return {
    node: show({ children: () => widget(toolRenderer(name).result)(view.attach()), when: true }),
    view,
  }
}

test.each(["read", "fetch"] as const)(
  "%s previews images as they arrive, with a text fallback",
  async (name) => {
    const { node, view } = preview(name)
    const ctx = await createCtx({ width: 80 })
    const pending = await node.render(ctx)
    expect(stripAnsi(pending.join("\n"))).not.toContain("[Image attachment]")
    view.result = { content: [png, { text: "Image caption", type: "text" }] }
    const rows = await node.render(ctx)
    const text = stripAnsi(rows.join("\n"))
    expect(text).toContain("[Image attachment]")
    expect(text).toContain("Image caption")
    expect(text).not.toContain("base64")
  }
)

test("read and fetch place image previews using Kitty graphics", async () => {
  const bytes: string[] = []
  const ctx = await createCtx({ transmit: (seq) => bytes.push(seq), width: 80 })
  for (const name of ["read", "fetch"] as const) {
    const { node, view } = preview(name)
    view.result = { content: [png] }
    const mount = mockMountCtx()
    mount.input.queries.xtVersion = async () => ({
      kind: "dcs",
      name: "kitty",
      payload: ">|kitty 0",
      sequence: "\x1bP>|kitty 0\x1b\\",
      type: "term-response",
      version: "0",
    })
    node.mount(mount)
    try {
      const rows = await node.render(ctx)
      expect(rows.join("\n")).toContain("\u{10eeee}")
      expect(rows.join("\n")).not.toContain("[Image attachment]")
    } finally {
      node.unmount()
    }
  }
  expect(bytes.join("")).toContain("\x1b_Ga=t,")
})
