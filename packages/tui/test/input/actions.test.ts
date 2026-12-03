import { expect, test } from "vitest"
import { Actions } from "../../src/input/actions.ts"

test("action overrides merge live layers and can unload out of order", () => {
  const actions = new Actions()
  const base = () => "base"
  const first = () => "first"
  actions.register({ example: { desc: "builtin", fn: base, keys: ["a"] } })
  const offA = actions.register({ example: { desc: "plugin A", fn: first } })
  const offB = actions.register({ example: { desc: "plugin B", keys: ["b"] } })
  expect(actions.get("example")).toMatchObject({ desc: "plugin B", fn: first, keys: ["b"] })
  offA()
  expect(actions.get("example")).toMatchObject({ desc: "plugin B", fn: base, keys: ["b"] })
  offB()
  expect(actions.get("example")).toMatchObject({ desc: "builtin", fn: base, keys: ["a"] })
  offA()
  offB()
  expect(actions.get("example")?.desc).toBe("builtin")
})

test("default layers survive independent overrides and deletion does not resurrect old entries", () => {
  const actions = new Actions()
  const offA = actions.register({ example: { desc: "plugin" } })
  const offB = actions.register({ example: { desc: "default", keys: ["a"] } }, { default: true })
  expect(actions.get("example")).toMatchObject({ desc: "plugin", keys: ["a"] })
  offA()
  expect(actions.get("example")).toMatchObject({ desc: "default", keys: ["a"] })
  actions.delete(["example"])
  actions.register({ example: { desc: "new" } })
  offB()
  expect(actions.get("example")?.desc).toBe("new")
})
