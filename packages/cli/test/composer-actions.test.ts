import type { ComposerFormatCtx } from "../src/app/composer.ts"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { expect, test } from "vitest"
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
