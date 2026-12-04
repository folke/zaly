import type { Node } from "../src/core/node.ts"
import type { WidgetFactory } from "../src/widgets/widget.ts"

import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../src/core/ctx.ts"
import { onCleanup, signal } from "../src/core/reactive.ts"
import { box, Box } from "../src/widgets/box.ts"
import { text, Text } from "../src/widgets/text.ts"
import { widget } from "../src/widgets/widget.ts"

const ctx = (width: number) => createCtx({ width })

describe("text()", () => {
  test("string content → Text", () => {
    const t = text("hello")
    expect(t).toBeInstanceOf(Text)
    expect(t.state.content).toBe("hello")
  })

  test("string + style", () => {
    const t = text("hi", { fg: "primary", width: 5 })
    expect(t.state.content).toBe("hi")
    expect(t.state.fg).toBe("primary")
    expect(t.state.width).toBe(5)
  })

  test("style object form", () => {
    const t = text({ content: "hi", fg: "primary" })
    expect(t.state.content).toBe("hi")
    expect(t.state.fg).toBe("primary")
  })
})

describe("box()", () => {
  test("empty box", () => {
    const b = box({})
    expect(b).toBeInstanceOf(Box)
    expect(b.children).toEqual([])
  })

  test("style + children", () => {
    const t1 = text("a")
    const t2 = text("b")
    const b = box({ gap: 1 }, t1, t2)
    expect(b.state.gap).toBe(1)
    expect(b.children).toEqual([t1, t2])
  })

  test("style-less box (use `{}`)", () => {
    const t1 = text("a")
    const b = box({}, t1)
    expect(b.state).toEqual({})
    expect(b.children).toEqual([t1])
  })

  test("falsy children are filtered out", () => {
    const t = text("kept")
    // oxlint-disable-next-line unicorn/no-null
    const b = box({}, t, false, null, undefined, text("also-kept"))
    expect(b.children).toHaveLength(2)
    expect(b.children[0]).toBe(t)
  })
})

describe("widget()", () => {
  test("render-only factories return reactive Text nodes without rebuilding", async () => {
    const [status, setStatus] = signal("idle")
    const constructed = vi.fn()
    const rendered = vi.fn()
    const factory = widget((prefix: string) => {
      constructed()
      return {
        render: ({ style }) => {
          rendered()
          return style.dim(`${prefix}: ${status()}`)
        },
      }
    })
    const node: Text = factory("status")
    const renderCtx = ctx(30)
    expect(node).toBeInstanceOf(Text)
    expect(rendered).not.toHaveBeenCalled()
    const idle = await node.render(renderCtx)
    expect(idle[0]).toContain("status: idle")
    setStatus("busy")
    const busy = await node.render(renderCtx)
    expect(busy[0]).toContain("status: busy")
    expect(constructed).toHaveBeenCalledOnce()
    expect(rendered).toHaveBeenCalledTimes(2)
  })

  test("node factories preserve concrete and generic return types", () => {
    const factory = widget(<T>(value: T) => Object.assign(text("value"), { value }))
    const stringNode: Text & { value: string } = factory("hello")
    const numberNode: Text & { value: number } = factory(42)
    expect(stringNode.value).toBe("hello")
    expect(numberNode.value).toBe(42)
  })

  test("union factories normalize either result to a Node", () => {
    const factory = widget<WidgetFactory<[boolean]>>((rich) =>
      rich ? box({}, text("rich")) : { render: () => "simple" }
    )
    const rich: Node = factory(true)
    const simple: Node = factory(false)
    expect(rich).toBeInstanceOf(Box)
    expect(simple).toBeInstanceOf(Text)
  })

  test.each([false, true])("%s node result has independently owned cleanup", async (rich) => {
    const cleanup = vi.fn()
    const factory = widget(() => {
      onCleanup(cleanup)
      return rich ? box({}) : { render: () => "simple" }
    })
    const first = factory()
    const second = factory()
    expect(cleanup).not.toHaveBeenCalled()
    await first.emit("unmount")
    expect(cleanup).toHaveBeenCalledOnce()
    await second.emit("unmount")
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  test("calling the widget eagerly returns the inner Node", async () => {
    const greeting = widget((props: { name: string }) => text(`hi ${props.name}`))
    const node = greeting({ name: "ada" })
    expect(node).toBeInstanceOf(Text)
    expect(node.state).toMatchObject({ content: "hi ada" })
    expect(await node.render(ctx(10))).toEqual(["hi ada"])
  })

  test("body runs exactly once per instance at construction", async () => {
    let calls = 0
    const counter = widget((props: { id: number }) => {
      calls++
      return text(`#${props.id}`)
    })
    const c = counter({ id: 1 })
    counter({ id: 2 })
    counter({ id: 3 })
    // Eager construction — three instances → three body runs.
    expect(calls).toBe(3)
    await c.render(ctx(10))
    // Rendering does not re-run the body.
    expect(calls).toBe(3)
  })

  test("composes inside a parent like any other Node factory", async () => {
    const tag = widget((props: { text: string }) => text(`[${props.text}]`, { width: 5 }))
    const root = box({}, tag({ text: "a" }), tag({ text: "b" }))
    expect(await root.render(ctx(10))).toEqual(["[a]       ", "[b]       "])
  })

  test("props are captured in leaf thunks for ctx-driven styling", async () => {
    const status = widget((props: { msg: string }) =>
      text(({ style }) => style.dim(props.msg), { width: 8 })
    )
    const node = status({ msg: "ready" })
    const rows = await node.render(ctx(10))
    expect(rows[0]).toContain("ready")
  })
})
