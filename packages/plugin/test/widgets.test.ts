import type { CustomWidget } from "../src/types.ts"

import { describe, expect, test, vi } from "vitest"
import { WidgetCollection } from "../src/widgets.ts"

const footer = (kind: string, value = kind, priority?: number): CustomWidget<"footer"> => ({
  kind,
  type: "footer",
  priority,
  render: () => value,
})

describe("WidgetCollection", () => {
  test("latest registrations win and removing them restores previous registrations", () => {
    const widgets = new WidgetCollection()
    const original = footer("probe", "original")
    const replacement = footer("probe", "replacement")
    const removeOriginal = widgets.register(original)
    const removeReplacement = widgets.register(replacement)
    expect(widgets.get("footer", { kind: "probe" })).toBe(replacement)
    expect(widgets.list("footer")).toEqual([replacement, original])
    removeReplacement()
    expect(widgets.get("footer", { kind: "probe" })).toBe(original)
    expect(widgets.list("footer")).toEqual([original])
    removeOriginal()
    expect(widgets.get("footer", { kind: "probe" })).toBeUndefined()
    expect(widgets.list("footer")).toEqual([])
  })

  test("lists order registrations by priority and recency within a widget type", () => {
    const widgets = new WidgetCollection()
    const first = footer("shared", "shared", 20)
    const second = footer("other")
    const replacement = footer("shared", "replacement")
    const message = {
      type: "message",
      kind: "shared",
      render: () => "message",
    } satisfies CustomWidget
    widgets.register(first)
    widgets.register(second)
    widgets.register(message)
    widgets.register(replacement)
    expect(widgets.list("footer")).toEqual([first, replacement, second])
    expect(widgets.list("message")).toEqual([message])
    expect(widgets.get("footer", { kind: "shared" })).toBe(first)
    const copy = widgets.list("footer")
    copy.pop()
    expect(widgets.list("footer")).toHaveLength(3)
  })

  test("disposers are idempotent even when the same object is registered twice", () => {
    const widgets = new WidgetCollection()
    const value = footer("probe")
    const removeFirst = widgets.register(value)
    const removeSecond = widgets.register(value)
    removeFirst()
    removeFirst()
    expect(widgets.get("footer", { kind: "probe" })).toBe(value)
    removeSecond()
    expect(widgets.get("footer", { kind: "probe" })).toBeUndefined()
  })

  test("emits changed after registration mutations and supports subscription cancellation", () => {
    const widgets = new WidgetCollection()
    const ac = new AbortController()
    const changed = vi.fn()
    widgets.on("changed", changed, { signal: ac.signal })
    const value = footer("probe")
    const remove = widgets.register(value)
    expect(changed).toHaveBeenCalledWith(
      expect.objectContaining({ widget: value }),
      widgets,
      expect.anything()
    )
    expect(widgets.get("footer", { kind: "probe" })).toBe(value)
    remove()
    remove()
    widgets.unregister(value)
    expect(changed).toHaveBeenCalledTimes(2)
    ac.abort()
    widgets.register(value)
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
