import { stringWidth, stripAnsi } from "@zaly/shared/ansi"
import { describe, expect, test } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { signal } from "../../src/core/reactive.ts"
import { button } from "../../src/widgets/button.ts"

describe("Button", () => {
  test.each(["Yes", "Continue", "Delete everything", "削除を続行する"])(
    "sizes to fit %s",
    async (label) => {
      const node = button({ content: label })
      try {
        const rows = await node.render(createCtx({ width: 60 }))
        expect(rows.map((row) => stripAnsi(row)).join("\n")).toContain(label)
        expect(stringWidth(rows[0])).toBe(Math.max(10, stringWidth(label) + 4))
      } finally {
        await node.emit("unmount")
      }
    }
  )

  test("truncates safely when the available width is narrower than the label", async () => {
    const node = button({ content: "Delete everything" })
    try {
      const rows = await node.render(createCtx({ width: 8 }))
      expect(rows.every((row) => stringWidth(row) <= 8)).toBe(true)
      expect(rows.map((row) => stripAnsi(row)).join("\n")).toContain("…")
    } finally {
      await node.emit("unmount")
    }
  })

  test("updates its width when a reactive label changes", async () => {
    const content = signal("Yes")
    const node = button({ content: content.get })
    try {
      const ctx = createCtx({ width: 60 })
      const initial = await node.render(ctx)
      expect(stringWidth(initial[0])).toBe(10)
      content.set("Continue with changes")
      const rows = await node.render(ctx)
      expect(rows.map((row) => stripAnsi(row)).join("\n")).toContain("Continue with changes")
      expect(stringWidth(rows[0])).toBe(stringWidth(content.get()) + 4)
    } finally {
      await node.emit("unmount")
    }
  })
})
