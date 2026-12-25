import { expect, test } from "vitest"
import { Actions } from "../../src/input/actions.ts"
import { defineAction } from "../../src/input/index.ts"

test("action overrides merge live layers and can unload out of order", () => {
  const actions = new Actions()
  const base = () => "base"
  const first = () => "first"
  actions.register({ example: { desc: "builtin", fn: base, keys: ["a"] } })
  const offA = actions.register({ example: { desc: "plugin A", fn: first } })
  const offB = actions.register({ example: { desc: "plugin B", keys: ["b"] } })
  expect(actions.get("example")).toMatchObject({
    desc: "plugin B",
    fn: first,
    keys: [{ keys: "b", mode: [] }],
  })
  offA()
  expect(actions.get("example")).toMatchObject({
    desc: "plugin B",
    fn: base,
    keys: [{ keys: "b", mode: [] }],
  })
  offB()
  expect(actions.get("example")).toMatchObject({
    desc: "builtin",
    fn: base,
    keys: [{ keys: "a", mode: [] }],
  })
  offA()
  offB()
  expect(actions.get("example")?.desc).toBe("builtin")
})

test("default layers survive independent overrides and deletion does not resurrect old entries", () => {
  const actions = new Actions()
  const offA = actions.register({ example: { desc: "plugin" } })
  const offB = actions.register({ example: { desc: "default", keys: ["a"] } }, { default: true })
  expect(actions.get("example")).toMatchObject({ desc: "plugin", keys: [{ keys: "a", mode: [] }] })
  offA()
  expect(actions.get("example")).toMatchObject({ desc: "default", keys: [{ keys: "a", mode: [] }] })
  actions.delete(["example"])
  actions.register({ example: { desc: "new" } })
  offB()
  expect(actions.get("example")?.desc).toBe("new")
})

test("bindings normalize once, retain modes, and detach from caller-owned arrays", () => {
  const actions = new Actions()
  const modes: ("normal" | "visual")[] = ["normal"]
  actions.bind({ id: "test", fn: () => {}, keys: ["C-x", { keys: "C-y", mode: modes }] })
  modes.push("visual")
  expect(actions.get("test")?.keys).toEqual([
    { keys: "ctrl-x", mode: [] },
    { keys: "ctrl-y", mode: ["normal"] },
  ])
  const normalized = actions.get("test")!
  const second = new Actions()
  second.register([normalized])
  expect(second.get("test")?.keys).toEqual(normalized.keys)
})

test("authored action helpers keep ids and accept strings or conditional key specifications", () => {
  const spec = defineAction({
    id: "example",
    keys: ["down", { keys: "j", mode: "normal" }],
    fn: () => {},
  })
  const reused = defineAction(spec)
  const actions = new Actions()
  actions.register([reused])
  expect(reused.id).toBe("example")
  expect(actions.get("example")?.keys).toEqual([
    { keys: "down", mode: [] },
    { keys: "j", mode: ["normal"] },
  ])
})
