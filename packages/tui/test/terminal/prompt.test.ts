import type { Harness } from "./harness.ts"

import { describe, expect, test } from "vitest"
import { Dialog } from "../../src/services/dialog.ts"
import { Input, input } from "../../src/widgets/input.ts"
import { makeHarness } from "./harness.ts"

async function opened(h: Harness): Promise<void> {
  await new Promise<void>((resolve) => h.renderer.overlay.once("render-node", () => resolve()))
  await h.flush()
}

describe("Prompt", () => {
  test("submits a separate input without changing the composer or its attachments", async () => {
    const h = await makeHarness({ cols: 100, rows: 24 })
    const composer = h.renderer.ui.add(() => input({ value: "draft" }).focus())
    composer.attach({ type: "paste", text: "saved paste" })
    const draft = composer.text
    const prompt = new Dialog(h.renderer.overlay)
    try {
      const answer = prompt.input({ prompt: "Your name?", default: "Folke" })
      await opened(h)
      const editor = h.renderer.input.focused
      expect(editor).toBeInstanceOf(Input)
      expect(editor).not.toBe(composer)
      if (!(editor instanceof Input)) throw new Error("Prompt input is not focused")
      editor.actions["input.submit"]()
      expect(await answer).toBe("Folke")
      await h.flush()
      expect(h.renderer.overlay.active).toHaveLength(0)
      expect(h.renderer.input.focused).toBe(composer)
      expect(composer.text).toBe(draft)
      expect(composer.consume().value).toBe("draftsaved paste")
    } finally {
      h.dispose()
    }
  })

  test("caps multiline input while preserving the full submitted text", async () => {
    const h = await makeHarness({ cols: 100, rows: 20 })
    const prompt = new Dialog(h.renderer.overlay)
    const value = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n")
    try {
      const answer = prompt.input({ prompt: "Edit text", default: value })
      await opened(h)
      const editor = h.renderer.input.focused
      if (!(editor instanceof Input)) throw new Error("Prompt input is not focused")
      expect(editor.state.maxHeight).toBe(8)
      editor.buffer.cursor = value.length
      await h.flush()
      const state = h.renderer.overlay.state[0]
      expect(state.y).toBeGreaterThanOrEqual(1)
      expect(state.y + state.height - 1).toBeLessThanOrEqual(20)
      expect(h.viewport().join("\n")).toContain("line 30")
      editor.actions["input.submit"]()
      expect(await answer).toBe(value)
    } finally {
      h.dispose()
    }
  })

  test.each([true, false])(
    "confirmation submits its %j default with custom labels",
    async (value) => {
      const h = await makeHarness({ cols: 100, rows: 20 })
      const prompt = new Dialog(h.renderer.overlay)
      try {
        const answer = prompt.confirm({
          prompt: "Continue?",
          default: value,
          yes: "Continue",
          no: "Keep everything",
        })
        await opened(h)
        expect(h.viewport().join("\n")).toContain("Continue")
        expect(h.viewport().join("\n")).toContain("Keep everything")
        const node = h.renderer.overlay.active[0]
        node.action("confirm.submit")
        expect(await answer).toBe(value)
        await h.flush()
        expect(h.renderer.overlay.active).toHaveLength(0)
      } finally {
        h.dispose()
      }
    }
  )

  test.each(["input", "confirm"] as const)("closing %s resolves undefined", async (method) => {
    const h = await makeHarness({ cols: 100, rows: 20 })
    const prompt = new Dialog(h.renderer.overlay)
    try {
      const answer = prompt[method]("Question")
      await opened(h)
      h.renderer.overlay.active[0].action("overlay.close")
      expect(await answer).toBeUndefined()
      await h.flush()
      expect(h.renderer.overlay.active).toHaveLength(0)
    } finally {
      h.dispose()
    }
  })

  test("aborting a confirmation closes it without approving", async () => {
    const h = await makeHarness({ cols: 100, rows: 20 })
    const prompt = new Dialog(h.renderer.overlay)
    const controller = new AbortController()
    try {
      const answer = prompt.confirm({ prompt: "Continue?", signal: controller.signal })
      await opened(h)
      expect(h.renderer.overlay.active).toHaveLength(1)
      controller.abort()
      expect(await answer).toBeUndefined()
      await h.flush()
      expect(h.renderer.overlay.active).toHaveLength(0)
      expect(
        await prompt.confirm({ prompt: "Continue?", signal: controller.signal })
      ).toBeUndefined()
    } finally {
      h.dispose()
    }
  })

  test("confirmation selection can be toggled before submitting", async () => {
    const h = await makeHarness({ cols: 100, rows: 20 })
    const prompt = new Dialog(h.renderer.overlay)
    try {
      const answer = prompt.confirm({ prompt: "Continue?", default: false })
      await opened(h)
      const node = h.renderer.overlay.active[0]
      node.action("confirm.toggle")
      node.action("confirm.submit")
      expect(await answer).toBe(true)
    } finally {
      h.dispose()
    }
  })
})
