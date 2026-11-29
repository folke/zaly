import { expect, test } from "vitest"
import { createRegistry } from "../src/registry.ts"

test("keys preserves registration order even when a loader is replaced", () => {
  // Deliberately non-alphabetical to catch accidental sorting.
  const registry = createRegistry<() => number>("test").from({ zulu: () => 1, alpha: () => 2 })
  expect(registry.keys()).toEqual(["zulu", "alpha"])

  registry.register("bravo", () => 3)
  const restore = registry.register("zulu", () => 4)
  expect(registry.keys()).toEqual(["zulu", "alpha", "bravo"])
  restore()
  expect(registry.keys()).toEqual(["zulu", "alpha", "bravo"])
})
