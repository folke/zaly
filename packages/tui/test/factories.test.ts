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
  test("node factories return reactive Text nodes without rebuilding", async () => {
    const [status, setStatus] = signal("idle")
    const constructed = vi.fn()
    const rendered = vi.fn()
    const factory = widget((prefix: string) => {
      constructed()
      return text(({ style }) => {
        rendered()
        return style.dim(`${prefix}: ${status()}`)
      })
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

  test("render factories retain Text inference with visibility and disposal", async () => {
    const [visible, setVisible] = signal(false)
    const dispose = vi.fn((_props: Readonly<{ value: string }>) => {})
    const render = vi.fn()
    const factory = widget({
      dispose,
      render: (props: { value: string }, textCtx) => {
        render()
        return textCtx.style.bold(props.value)
      },
      visible: (props) => visible() && props.value.length > 0,
    })
    const node: Text = factory({ value: "ready" })
    const renderCtx = ctx(20)
    expect(await node.render(renderCtx)).toEqual([])
    expect(render).not.toHaveBeenCalled()
    setVisible(true)
    const rows = await node.render(renderCtx)
    expect(rows[0]).toContain("ready")
    expect(render).toHaveBeenCalledOnce()
    await node.emit("unmount")
    expect(dispose).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledWith({ value: "ready" })
  })

  test("render factory disposal runs once per instance with its own props", async () => {
    const dispose = vi.fn((_props: Readonly<{ value: string }>) => {})
    const factory = widget({
      dispose,
      render: (props: { value: string }) => props.value,
    })
    const first = factory({ value: "first" })
    const second = factory({ value: "second" })
    expect(dispose).not.toHaveBeenCalled()
    await first.emit("unmount")
    await first.emit("unmount")
    expect(dispose).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenLastCalledWith({ value: "first" })
    await second.emit("unmount")
    expect(dispose).toHaveBeenCalledTimes(2)
    expect(dispose).toHaveBeenLastCalledWith({ value: "second" })
  })

  test("heterogeneous factory maps accept node and render forms", () => {
    const factories = {
      plain: (props) => text(props.value),
      composite: { widget: (props) => box({}, text(props.value)) },
      shorthand: {
        render: (props, textCtx) => textCtx.style.bold(props.value),
        visible: (props) => props.value.length > 0,
      },
    } satisfies Record<string, WidgetFactory<{ value: string }>>
    const create = (kind: keyof typeof factories) => widget(factories[kind])({ value: "hello" })
    expect(create("plain")).toBeInstanceOf(Text)
    expect(create("composite")).toBeInstanceOf(Box)
    expect(create("shorthand")).toBeInstanceOf(Text)
  })

  test("node factories preserve concrete and generic return types", () => {
    const factory = widget(<T>(value: T) => Object.assign(text("value"), { value }))
    const stringNode: Text & { value: string } = factory("hello")
    const numberNode: Text & { value: number } = factory(42)
    expect(stringNode.value).toBe("hello")
    expect(numberNode.value).toBe(42)
  })

  test("node factories support different node types", () => {
    const factory = widget((rich: boolean) => (rich ? box({}, text("rich")) : text("simple")))
    const rich: Node = factory(true)
    const simple: Node = factory(false)
    expect(rich).toBeInstanceOf(Box)
    expect(simple).toBeInstanceOf(Text)
  })

  test.each([false, true])("%s node result has independently owned cleanup", async (rich) => {
    const cleanup = vi.fn()
    const factory = widget(() => {
      onCleanup(cleanup)
      return rich ? box({}) : text("simple")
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
