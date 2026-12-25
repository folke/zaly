import { expect, test } from "vitest"
import { widgetReferences } from "../src/docs-widgets.ts"

test("widget references format normalized conditional bindings without stringifying objects", () => {
  const references = widgetReferences()
  expect(references["select.md"]).toContain("`esc` (normal, none)")
  expect(references["select.md"]).toContain("`down`")
  for (const reference of Object.values(references))
    expect(reference).not.toContain("[object Object]")
})
