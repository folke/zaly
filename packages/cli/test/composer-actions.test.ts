import type { App } from "../src/app/app.ts"
import type { ComposerFormatCtx } from "../src/app/composer.ts"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { defaultInputController } from "@zaly/tui/edit"
import { expect, test } from "vitest"
import { Composer } from "../src/app/composer.ts"
import { ActionsComposer } from "../src/app/composer/actions.ts"

test.each(["/mcp", "/mcp ", "/mcp  ", "/mcp  letters", "/mcp\t\tletters"])(
  "slash command highlighting preserves the exact input: %j",
  async (value) => {
    const { style } = await createCtx()
    const ctx = { style, stop: () => {} } as ComposerFormatCtx
    const formatted = await new ActionsComposer().format(value, ctx)
    expect(formatted).toBeDefined()
    expect(stripAnsi(formatted!)).toBe(value)
  }
)

test("clearing the composer preserves its draft for undo", () => {
  const app = {
    config: { state: { $: {} } },
    renderer: { terminal: { rows: 24 } },
  } as unknown as App
  const composer = new Composer(app)
  const input = composer.ui
  expect(input.controller).toBe(defaultInputController)
  expect(input.cursorStyle).toBe("bar")
  composer.value = "draft"
  composer.value = ""
  input.undo()
  expect(composer.value).toBe("draft")
  input.redo()
  expect(composer.value).toBe("")
})
