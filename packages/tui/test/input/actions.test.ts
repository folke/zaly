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

test("registration separates canonical keys and Vim notation without retaining mode properties", () => {
  const actions = new Actions()
  const normal = ["<leader>h", "gh"]
  actions.bind({ id: "test", fn: () => {}, keys: ["C-x"], normal })
  normal.push("x")
  const action = actions.get("test")!
  expect(action.keys).toEqual(["ctrl-x"])
  expect(action.vim).toEqual({ normal: ["<leader>h", "gh"] })
  expect(action).not.toHaveProperty("normal")
  expect(action).not.toHaveProperty("insert")
})

test("ordinary bindings compile once into single-key Vim fallbacks for every mode", () => {
  const actions = new Actions()
  actions.register({ test: { keys: ["C-x", "A", "<", ">", "space", "😀"] } })
  const action = actions.get("test")!
  expect(action.keys).toEqual(["ctrl-x", "shift-a", "<", ">", "space", "😀"])
  for (const mode of ["normal", "insert", "visual", "operator"] as const)
    expect(action.vim?.[mode]).toEqual(["<ctrl-x>", "<shift-a>", "<lt>", ">", "<space>", "<😀>"])
})

test("any explicit mode replaces all Vim defaults; empty modes suppress fallback", () => {
  const actions = new Actions()
  actions.register({ test: { keys: ["down"], normal: ["j"], insert: ["<Down>"] } })
  const off = actions.register({ test: { normal: [] } })
  expect(actions.get("test")?.keys).toEqual(["down"])
  expect(actions.get("test")?.vim).toEqual({ normal: [] })
  off()
  expect(actions.get("test")?.vim).toEqual({ normal: ["j"], insert: ["<Down>"] })
  actions.register({ test: { keys: [] } })
  expect(actions.get("test")?.vim).toEqual({ normal: [], insert: [], visual: [], operator: [] })
})

test("metadata-only registrations leave both binding properties absent", () => {
  const actions = new Actions()
  actions.register({ test: { desc: "Only metadata" } })
  expect(actions.get("test")).not.toHaveProperty("keys")
  expect(actions.get("test")).not.toHaveProperty("vim")
})

test("invalid Vim notation rejects the complete registration before changing the catalog", () => {
  const actions = new Actions()
  expect(() => actions.register({ valid: { keys: ["a"] }, invalid: { normal: ["<bad"] } })).toThrow(
    /Unclosed/
  )
  expect(actions.list()).toEqual([])
  expect(() => actions.register({ invalid: { insert: [""] } })).toThrow(/empty/)
})

test("modified angle brackets resolve to valid Vim notation", () => {
  const actions = new Actions()
  actions.register({ brackets: { keys: ["ctrl->", "ctrl-<"] } })
  expect(actions.get("brackets")?.vim?.normal).toEqual(["<ctrl-gt>", "<ctrl-lt>"])
})

test("authored action helpers keep ids and accept flat mode fields", () => {
  const spec = defineAction({ id: "example", keys: ["down"], normal: ["j"], fn: () => {} })
  const actions = new Actions()
  actions.register([defineAction(spec)])
  expect(actions.get("example")).toMatchObject({
    id: "example",
    keys: ["down"],
    vim: { normal: ["j"] },
  })
})
