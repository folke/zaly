import type { Node } from "../../src/core/node.ts"

import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import {
  createContext,
  memo,
  onCleanup,
  provideContext,
  signal,
  useContext,
} from "../../src/core/reactive.ts"
import { box } from "../../src/widgets/box.ts"
import { show } from "../../src/widgets/show.ts"
import { text } from "../../src/widgets/text.ts"
import { widget } from "../../src/widgets/widget.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const ctx = (width: number) => createCtx({ width })
const dot = () => text("·")

describe("Box — shared separator", () => {
  test("rows include separator widths and both gaps in intrinsic and fit sizing", async () => {
    const node = box(
      { flexDirection: "row", width: "fit", gap: 1, sep: dot() },
      text("a"),
      text("b")
    )
    expect(await node.getLayout(ctx(20))).toEqual({ minWidth: 5, width: 5 })
    expect(await node.render(ctx(20))).toEqual(["a · b"])
  })

  test("wrapping omits separators on line boundaries and never strands them", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1, rowGap: 0, sep: dot() },
      text("aaa"),
      text("bbb"),
      text("ccc")
    )
    expect(await node.render(ctx(9))).toEqual(["aaa · bbb", "ccc      "])
    expect(await node.render(ctx(8))).toEqual(["aaa     ", "bbb     ", "ccc     "])
    expect(await node.render(ctx(19))).toEqual(["aaa · bbb · ccc    "])
  })

  test("columns separate only visible children and respect rowGap", async () => {
    const [visible, setVisible] = signal(true)
    const node = box({ sep: text("---"), rowGap: 1 }, text("a"), text("b", { visible }))
    const renderCtx = ctx(3)
    expect(await node.render(renderCtx)).toEqual(["a  ", "   ", "---", "   ", "b  "])
    setVisible(false)
    expect(await node.render(renderCtx)).toEqual(["a  "])
  })

  test("empty and single-content-child boxes do not paint separators", async () => {
    const separator = dot()
    const paint = vi.spyOn(separator, "render")
    const node = box({ flexDirection: "row", sep: separator }, text("hidden", { visible: false }))
    expect(await node.render(ctx(5))).toEqual([])
    node.add(text("a"))
    expect(await node.render(ctx(5))).toEqual(["a    "])
    expect(paint).not.toHaveBeenCalled()
  })

  test("one mounted node supplies every separator and survives paints and resizes", async () => {
    const mounted = vi.fn()
    const unmounted = vi.fn()
    const separator = dot().on("mount", mounted).on("unmount", unmounted)
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", sep: separator },
      text("a"),
      text("b"),
      text("c")
    )
    const mountCtx = mockMountCtx("ui")
    node.mount(mountCtx)
    try {
      await node.getLayout(ctx(10))
      expect(await node.render(ctx(10))).toEqual(["a·b·c     "])
      node.invalidate()
      await node.render(ctx(2))
      await node.render(ctx(10))
      expect(node.children.slice(3)).toEqual([separator])
      expect(separator.parent).toBe(node)
      expect(separator.ctx).toBe(mountCtx)
      expect(mounted).toHaveBeenCalledOnce()
      expect(unmounted).not.toHaveBeenCalled()
    } finally {
      node.unmount()
    }
    expect(unmounted).toHaveBeenCalledOnce()
  })

  test("content replacement and removing boundaries retain the shared separator", async () => {
    const separator = dot()
    const first = text("a")
    const second = text("b")
    const last = text("c")
    const node = box({ flexDirection: "row", sep: separator }, first, second, last)
    node.mount(mockMountCtx("ui"))
    try {
      await node.render(ctx(7))
      node.splice(0, 2, text("x"), text("y"))
      expect(await node.render(ctx(7))).toEqual(["x·y·c  "])
      node.remove(last)
      expect(await node.render(ctx(7))).toEqual(["x·y    "])
      expect(node.children.filter((child) => child === separator)).toHaveLength(1)
      expect(separator.mounted).toBe(true)
    } finally {
      node.unmount()
    }
  })

  test("reactive separator content invalidates its parent and reflows line breaks", async () => {
    const [content, setContent] = signal("·")
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", sep: text(content) },
      text("aa"),
      text("bb")
    )
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(5)
      expect(await node.render(renderCtx)).toEqual(["aa·bb"])
      const invalidated = vi.fn()
      node.on("invalidate", invalidated)
      setContent("---")
      expect(invalidated).toHaveBeenCalled()
      expect(await node.render(renderCtx)).toEqual(["aa   ", "bb   "])
    } finally {
      node.unmount()
    }
  })

  test("hidden separator nodes contribute neither width nor extra gaps", async () => {
    const [visible, setVisible] = signal(false)
    const node = box(
      { flexDirection: "row", gap: 1, sep: text("·", { visible }) },
      text("a"),
      text("b")
    )
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(5)
      expect(await node.render(renderCtx)).toEqual(["a b  "])
      setVisible(true)
      expect(await node.render(renderCtx)).toEqual(["a · b"])
    } finally {
      node.unmount()
    }
  })

  test("conditional separator fragments disappear without leaving gaps", async () => {
    const [visible, setVisible] = signal(false)
    const node = box(
      { flexDirection: "row", gap: 1, sep: show({ children: () => dot(), when: visible }) },
      text("a"),
      text("b")
    )
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(5)
      expect(await node.render(renderCtx)).toEqual(["a b  "])
      setVisible(true)
      expect(await node.render(renderCtx)).toEqual(["a · b"])
      setVisible(false)
      expect(await node.render(renderCtx)).toEqual(["a b  "])
    } finally {
      node.unmount()
    }
  })

  test("a reactive node can be replaced, cleared, and introduced again", async () => {
    const cleanup = vi.fn()
    const createSeparator = widget(() => {
      onCleanup(cleanup)
      return dot()
    })
    const original = createSeparator()
    const replacement = text("|")
    const [separator, setSeparator] = signal<Node | undefined>(original)
    const node = box({ flexDirection: "row", sep: separator }, text("a"), text("b"))
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(5)
      expect(await node.render(renderCtx)).toEqual(["a·b  "])
      setSeparator(replacement)
      expect(await node.render(renderCtx)).toEqual(["a|b  "])
      expect(original.parent).toBeUndefined()
      expect(original.mounted).toBe(false)
      expect(cleanup).toHaveBeenCalledOnce()
      expect(replacement.parent).toBe(node)
      expect(replacement.mounted).toBe(true)
      setSeparator(undefined)
      expect(await node.render(renderCtx)).toEqual(["ab   "])
      expect(replacement.parent).toBeUndefined()
      expect(replacement.mounted).toBe(false)
      expect(node.children).toHaveLength(2)
      setSeparator(dot())
      expect(await node.render(renderCtx)).toEqual(["a·b  "])
    } finally {
      node.unmount()
    }
  })

  test("memo-created separator nodes use the memo's construction context", async () => {
    const label = createContext("default")
    const [suffix, setSuffix] = signal("one")
    const factory = widget(() => {
      provideContext(label, "owned")
      const separator = memo(() => text(`${useContext(label)}:${suffix()}`))
      return box({ flexDirection: "row", sep: separator }, text("a"), text("b"))
    })
    const node = factory()
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(11)
      expect(await node.render(renderCtx)).toEqual(["aowned:oneb"])
      setSuffix("two")
      expect(await node.render(renderCtx)).toEqual(["aowned:twob"])
    } finally {
      node.unmount()
    }
  })

  test("clear and explicit separator removal reattach the current source node", async () => {
    const separator = dot()
    const a = text("a")
    const b = text("b")
    const node = box({ flexDirection: "row", sep: separator }, a, b)
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(5)
      await node.render(renderCtx)
      node.clear().add(a).add(b)
      expect(await node.render(renderCtx)).toEqual(["a·b  "])
      expect(separator.parent).toBe(node)
      expect(separator.mounted).toBe(true)
      node.remove(separator)
      expect(separator.parent).toBeUndefined()
      expect(await node.render(renderCtx)).toEqual(["a·b  "])
      expect(separator.parent).toBe(node)
      expect(separator.mounted).toBe(true)
    } finally {
      node.unmount()
    }
  })

  test("ordinary unmount and remount retain the separator child", async () => {
    const separator = dot()
    const mounted = vi.fn()
    separator.on("mount", mounted)
    const node = box({ flexDirection: "row", sep: separator }, text("a"), text("b"))
    node.mount(mockMountCtx("ui"))
    try {
      await node.render(ctx(5))
      node.unmount()
      node.mount(mockMountCtx("ui"))
      expect(await node.render(ctx(5))).toEqual(["a·b  "])
      expect(node.children.filter((child) => child === separator)).toHaveLength(1)
      expect(separator.mounted).toBe(true)
      expect(mounted).toHaveBeenCalledTimes(2)
    } finally {
      node.unmount()
    }
  })
})
