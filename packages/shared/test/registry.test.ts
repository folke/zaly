import { expect, test } from "vitest"
import { createRegistry } from "../src/registry.ts"

test("unregistering overrides out of order never restores a removed entry", () => {
  const registry = createRegistry<() => string>("test").from({ entry: () => "builtin" })
  const a = registry.register("entry", () => "a")
  const b = registry.register("entry", () => "b")
  expect(registry.load("entry")).toBe("b")
  a()
  expect(registry.load("entry")).toBe("b")
  b()
  expect(registry.load("entry")).toBe("builtin")
  a()
  b()
  expect(registry.load("entry")).toBe("builtin")
})

test("registrations have independent identity even with the same loader", () => {
  const registry = createRegistry<() => number>("test")
  const loader = () => 1
  const first = registry.register("entry", loader)
  const second = registry.register("entry", loader)
  first()
  expect(registry.load("entry")).toBe(1)
  second()
  expect(registry.has("entry")).toBe(false)
  expect(registry.keys()).toEqual([])
})

test("forks fall back to their parent after all local overrides unload", () => {
  const parent = createRegistry<() => number>("test").from({ entry: () => 1 })
  const child = parent.fork()
  const first = child.register("entry", () => 2)
  const second = child.register("entry", () => 3)
  first()
  second()
  expect(child.load("entry")).toBe(1)
  expect(child.keys()).toEqual(["entry"])
})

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
