import type { State } from "../../src/core/state.ts"

import { afterEach, expect, test } from "vitest"
import { Node } from "../../src/core/node.ts"
import { signal } from "../../src/core/reactive.ts"
import { Renderer } from "../../src/renderer/renderer.ts"
import { MockReader, MockWriter } from "./mock.ts"

class GroupNode extends Node<{ label: string }> {
  renders = 0

  constructor(label: string, state: State = {}) {
    super({ ...state, label })
  }

  protected _render() {
    this.renders++
    return [`${this.state.label}:${this.groupIdx}`]
  }
}

const renderers: Renderer[] = []
afterEach(() => {
  for (const renderer of renderers.splice(0)) renderer.stop()
})

function mount(rows = 20, altScreen = true) {
  const renderer = new Renderer({
    altScreen,
    hookSignals: false,
    stdin: new MockReader(),
    stdout: new MockWriter(40, rows),
  })
  renderers.push(renderer)
  renderer.start()
  return renderer
}

test("group indexes follow visible consecutive groups and skip hidden nodes", async () => {
  const r = mount()
  const nodes = [
    new GroupNode("first", { group: "activity" }),
    new GroupNode("hidden", { group: "other", visible: false }),
    new GroupNode("second", { group: "activity" }),
    new GroupNode("break"),
    new GroupNode("third", { group: "activity" }),
    new GroupNode("fourth", { group: "activity" }),
  ]
  for (const node of nodes) r.stream.append(() => node)
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("first:0\nsecond:1\nbreak:0\nthird:0\nfourth:1")
  expect(nodes.map((n) => n.groupIdx)).toEqual([0, 0, 1, 0, 0, 1])
})

test("reactive visibility and groups update existing rendered widgets", async () => {
  const r = mount()
  const [visible, setVisible] = signal(false)
  const [group, setGroup] = signal<string | undefined>("activity")
  const nodes = [
    new GroupNode("first", { group: "activity" }),
    new GroupNode("between", { visible }),
    new GroupNode("second", { group }),
    new GroupNode("third", { group: "activity" }),
  ]
  for (const node of nodes) r.stream.append(() => node)
  await r.render()
  expect(nodes[2].groupIdx).toBe(1)
  expect(nodes[3].groupIdx).toBe(2)
  const renders = nodes[2].renders
  setVisible(true)
  await r.render()
  expect(nodes[2].groupIdx).toBe(0)
  expect(nodes[3].groupIdx).toBe(1)
  expect(nodes[2].renders).toBeGreaterThan(renders)
  setVisible(false)
  setGroup("other")
  await r.render()
  expect(nodes[2].groupIdx).toBe(0)
  expect(nodes[3].groupIdx).toBe(0)
  setGroup("activity")
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("first:0\nsecond:1\nthird:2")
})

test("array entries group their visible top-level blocks with adjacent entries", async () => {
  const r = mount()
  const first = new GroupNode("first", { group: "activity" })
  const hidden = new GroupNode("hidden", { visible: false })
  const second = new GroupNode("second", { group: "activity" })
  const third = new GroupNode("third", { group: "activity" })
  r.stream.append(() => [first, hidden, second])
  r.stream.append(() => [])
  r.stream.append(() => third)
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("first:0\nsecond:1\nthird:2")
})

test("suspended nodes retain grouping metadata without retaining their widgets", async () => {
  const r = mount(3)
  let first: GroupNode | undefined
  let creates = 0
  r.stream.append(
    () => {
      creates++
      return (first = new GroupNode("first", { group: "activity" }))
    },
    { revive: true }
  )
  await r.render()
  for (let i = 1; i < 8; i++) {
    r.stream.append(() => new GroupNode(`node${i}`, { group: "activity" }), { revive: true })
    await r.render()
  }
  expect(first?.mounted).toBe(false)
  expect(first?.groupIdx).toBe(0)
  expect(creates).toBe(1)
  expect(r.stream.rows.join("\n")).toContain("node7:7")
  await r.stream.scrollTop()
  await r.render()
  expect(creates).toBe(2)
  expect(r.stream.rows.join("\n")).toContain("first:0")
})

test("grouping does not materialize unseen history", async () => {
  const r = mount(3)
  let creates = 0
  for (let i = 0; i < 100; i++) {
    r.stream.append(
      () => {
        creates++
        return new GroupNode(`node${i}`, { group: "activity" })
      },
      { scrollback: false, revive: true }
    )
  }
  await r.render()
  expect(creates).toBeLessThan(10)
  expect(r.stream.rows).toHaveLength(3)
})

test("native scrollback keeps committed group indexes", async () => {
  const r = mount(3, false)
  for (let i = 0; i < 8; i++) {
    r.stream.append(() => new GroupNode(`node${i}`, { group: "activity" }))
    await r.render()
  }
  await r.stream.waitIdle()
  await r.render()
  expect(r.stream.rows.join("\n")).toContain("node7:7")
})

test("nodes outside a stream have index zero", () => {
  expect(new GroupNode("outside", { group: "activity" }).groupIdx).toBe(0)
})

test("simultaneous changes propagate past an unchanged intermediate group tail", async () => {
  const r = mount()
  const [hiddenGroup, setHiddenGroup] = signal("hidden-a")
  const [lastGroup, setLastGroup] = signal("activity")
  const nodes = [
    new GroupNode("first", { group: "activity" }),
    new GroupNode("hidden", { group: hiddenGroup, visible: false }),
    new GroupNode("second", { group: "activity" }),
    new GroupNode("boundary"),
    new GroupNode("third", { group: "activity" }),
    new GroupNode("last", { group: lastGroup }),
  ]
  for (const node of nodes) r.stream.append(() => node)
  await r.render()
  expect(nodes[5].groupIdx).toBe(1)
  setHiddenGroup("hidden-b")
  setLastGroup("other")
  await r.render()
  expect(nodes[2].groupIdx).toBe(1)
  expect(nodes[5].groupIdx).toBe(0)
})

test("sticky reordering resolves groups in displayed order", async () => {
  const r = mount()
  const sticky = new GroupNode("sticky", { group: "activity", sticky: true })
  const first = new GroupNode("first", { group: "activity" })
  const boundary = new GroupNode("boundary")
  r.stream.append(() => sticky)
  await r.render()
  r.stream.append(() => first)
  r.stream.append(() => boundary)
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("first:0\nboundary:0\nsticky:0")
})

test("new sticky entries retain append order behind an already live sticky entry", async () => {
  const r = mount()
  const assistant = new GroupNode("assistant", { sticky: true })
  const user = new GroupNode("user", { sticky: true })
  r.stream.append(() => assistant)
  await r.render()
  r.stream.append(() => user)
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("assistant:0\nuser:0")
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("assistant:0\nuser:0")
})

test("sticky entries use append order and released entries keep completion order", async () => {
  const r = mount()
  const first = new GroupNode("first", { sticky: true })
  const second = new GroupNode("second")
  const third = new GroupNode("third", { sticky: true })
  r.stream.append(() => first)
  await r.render()
  r.stream.append(() => second)
  r.stream.append(() => third)
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("second:0\nfirst:0\nthird:0")
  second.state.sticky = true
  r.stream.invalidate()
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("first:0\nsecond:0\nthird:0")
  second.state.sticky = false
  r.stream.invalidate()
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("second:0\nfirst:0\nthird:0")
  first.state.sticky = false
  third.state.sticky = false
  r.stream.invalidate()
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("second:0\nfirst:0\nthird:0")
})

test("grouped sticky entries keep append order and move as a unit", async () => {
  const r = mount()
  const assistant = new GroupNode("assistant", { sticky: true })
  const user = new GroupNode("user", { sticky: true })
  r.stream.append(() => assistant)
  await r.render()
  r.stream.append(() => [new GroupNode("header"), user])
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("assistant:0\nheader:0\nuser:0")
  user.state.sticky = false
  r.stream.invalidate()
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("header:0\nuser:0\nassistant:0")
  assistant.state.sticky = false
  r.stream.invalidate()
  await r.render()
  expect(r.stream.rows.join("\n")).toBe("header:0\nuser:0\nassistant:0")
})

test("append order remains monotonic after dropping committed entries on reset", async () => {
  const r = mount(3, false)
  for (let i = 0; i < 3; i++) {
    r.stream.append(() => new GroupNode(`prefix${i}`))
    await r.render()
  }
  r.stream.append(() => new GroupNode("assistant", { sticky: true }))
  await r.render()
  await r.stream.waitIdle()
  r.stream.reset({ keepNodes: true })
  r.stream.append(() => new GroupNode("user", { sticky: true }))
  await r.render()
  expect(r.stream.rows.slice(-2)).toEqual(["assistant:0", "user:0"])
})
