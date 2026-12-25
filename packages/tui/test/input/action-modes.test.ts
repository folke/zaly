import type { Node } from "../../src/core/node.ts"
import type { RoutedKey } from "../../src/input/router.ts"

import { afterEach, expect, test, vi } from "vitest"
import { Actions } from "../../src/input/actions.ts"
import { defaultInputController } from "../../src/input/controller.ts"
import { Vim } from "../../src/vim/index.ts"
import { input } from "../../src/widgets/input.ts"
import { select } from "../../src/widgets/select.ts"
import { text } from "../../src/widgets/text.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup()
})
function setup() {
  const actions = new Actions()
  let focused: Node | undefined
  actions.setTargetResolver(() => focused)
  const mount = <N extends Node>(node: N) => {
    node.mount(mockMountCtx("ui", { actions }))
    cleanups.push(() => node.unmount())
    return node
  }
  return {
    actions,
    mount,
    focus(node?: Node) {
      focused = node
    },
  }
}
function key(pattern: string): RoutedKey {
  return {
    alt: false,
    ctrl: false,
    meta: false,
    name: pattern,
    pattern,
    shift: false,
    stopped: false,
    stop() {
      this.stopped = true
    },
  }
}

test("action mode follows the target Input's own controller rather than global Vim focus", () => {
  const h = setup()
  const vim = new Vim()
  const first = h.mount(input({ controller: vim.controller() }))
  const second = h.mount(input({ controller: vim.controller() }))
  cleanups.push(() => {
    first.buffer.remove()
    second.buffer.remove()
  })
  vim.api.setMode(first.view, "insert")
  second.controller.focus?.(second.view)
  expect(vim.mode).toBe("normal")
  expect(first.mode).toBe("insert")
  expect(second.mode).toBe("normal")
  const normal = vi.fn()
  const ordinary = vi.fn()
  h.actions.bind({ id: "normal", keys: [{ keys: "j", mode: "normal" }], fn: normal })
  h.actions.bind({ id: "ordinary", keys: [{ keys: "j", mode: "none" }], fn: ordinary })
  h.focus(first)
  expect(h.actions.dispatchKey(key("j"))).toBe(false)
  h.focus(second)
  expect(h.actions.dispatchKey(key("j"))).toBe(true)
  expect(normal).toHaveBeenCalledOnce()
  first.controller = defaultInputController
  h.focus(first)
  expect(first.mode).toBe("none")
  expect(h.actions.dispatchKey(key("j"))).toBe(true)
  expect(ordinary).toHaveBeenCalledOnce()
})

test("unrestricted keys work in every mode; mode filtering never restricts programmatic dispatch", () => {
  const h = setup()
  const vim = new Vim()
  const field = h.mount(input({ controller: vim.controller() }))
  cleanups.push(() => field.buffer.remove())
  h.focus(field)
  const next = vi.fn()
  h.actions.bind({ id: "next", keys: ["down", { keys: "j", mode: "normal" }], fn: next })
  expect(h.actions.dispatchKey(key("j"))).toBe(true)
  vim.api.setMode(field.view, "insert")
  expect(h.actions.dispatchKey(key("j"))).toBe(false)
  expect(h.actions.dispatchKey(key("down"))).toBe(true)
  expect(h.actions.dispatch("next")).toBe(true)
  expect(next).toHaveBeenCalledTimes(3)
  h.focus(h.mount(text("not an editor")))
  expect(h.actions.dispatchKey(key("j"))).toBe(false)
  expect(h.actions.dispatchKey(key("down"))).toBe(true)
})

test("which-key enumerates a bound widget but filters by the focused input's live mode", () => {
  const h = setup()
  const vim = new Vim()
  const field = h.mount(input({ controller: vim.controller() }))
  cleanups.push(() => field.buffer.remove())
  const list = h.mount(select({ items: [{ text: "one" }] }).bind(field))
  h.actions.register({ "select.next": { keys: ["down", { keys: "j", mode: "normal" }] } })
  h.focus(field)
  const next = () =>
    h.actions.whichKey({ node: list }).find((action) => action.id === "select.next")
  expect(next()?.keys).toEqual([
    { keys: "down", mode: [] },
    { keys: "j", mode: ["normal"] },
  ])
  vim.api.setMode(field.view, "insert")
  expect(next()?.keys).toEqual([{ keys: "down", mode: [] }])
  expect(
    h.actions.whichKey({ mode: "normal", node: list }).find((action) => action.id === "select.next")
      ?.keys
  ).toHaveLength(2)
})

test("which-key suppresses claimed keys across and within actions without hiding other modes", () => {
  const h = setup()
  h.actions.register({
    low: { keys: ["j", "j", "k"], priority: 0 },
    high: { keys: [{ keys: "j", mode: "normal" }], priority: 1 },
  })
  expect(
    h.actions
      .whichKey({ mode: "normal" })
      .map((action) => [action.id, action.keys?.map((binding) => binding.keys)])
  ).toEqual([
    ["high", ["j"]],
    ["low", ["k"]],
  ])
  expect(
    h.actions
      .whichKey({ mode: "none" })
      .map((action) => [action.id, action.keys?.map((binding) => binding.keys)])
  ).toEqual([["low", ["j", "k"]]])
})
