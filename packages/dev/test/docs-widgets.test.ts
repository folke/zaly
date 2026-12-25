import { expect, test } from "vitest"
import { widgetReferences } from "../src/docs-widgets.ts"

test("widget references format resolved ordinary and Vim bindings", () => {
  const references = widgetReferences()
  expect(references["select.md"]).toContain("`esc` (non-Vim)")
  expect(references["select.md"]).toContain("`<Esc>` (normal)")
  expect(references["select.md"]).toContain("`down`")
  for (const reference of Object.values(references))
    expect(reference).not.toContain("[object Object]")
})
