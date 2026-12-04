import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import {
  createContext,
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

describe("Box — separators", () => {
  test("rows include separator widths and both gaps in intrinsic and fit sizing", async () => {
    const node = box({ flexDirection: "row", width: "fit", gap: 1, sep: dot }, text("a"), text("b"))
    expect(await node.getLayout(ctx(20))).toEqual({ minWidth: 5, width: 5 })
    expect(await node.render(ctx(20))).toEqual(["a · b"])
  })

  test("wrapping omits separators on line boundaries and never strands them", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1, rowGap: 0, sep: dot },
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
    const node = box({ sep: () => text("---"), rowGap: 1 }, text("a"), text("b", { visible }))
    const renderCtx = ctx(3)
    expect(await node.render(renderCtx)).toEqual(["a  ", "   ", "---", "   ", "b  "])
    setVisible(false)
    expect(await node.render(renderCtx)).toEqual(["a  "])
  })

  test("empty and single-child boxes never create separator nodes", async () => {
    const factory = vi.fn(dot)
    const node = box({ flexDirection: "row", sep: factory }, text("hidden", { visible: false }))
    expect(await node.render(ctx(5))).toEqual([])
    node.add(text("a"))
    expect(await node.render(ctx(5))).toEqual(["a    "])
    expect(factory).not.toHaveBeenCalled()
  })

  test("each separator is a distinct mounted child reused across paints and resizes", async () => {
    const mounted = vi.fn()
    const cleanup = vi.fn()
    const factory = vi.fn(() => {
      onCleanup(cleanup)
      return dot().on("mount", mounted)
    })
    const node = widget(() =>
      box({ flexDirection: "row", flexWrap: "wrap", sep: factory }, text("a"), text("b"), text("c"))
    )()
    const mountCtx = mockMountCtx("ui")
    node.mount(mountCtx)
    try {
      await node.getLayout(ctx(10))
      await node.render(ctx(10))
      const decorations = node.children.slice(3)
      expect(decorations).toHaveLength(2)
      expect(decorations[0]).not.toBe(decorations[1])
      expect(decorations.every((child) => child.parent === node && child.ctx === mountCtx)).toBe(
        true
      )
      expect(mounted).toHaveBeenCalledTimes(2)
      node.invalidate()
      await node.render(ctx(2))
      await node.render(ctx(10))
      expect(factory).toHaveBeenCalledTimes(2)
      expect(node.children.slice(3)).toEqual(decorations)
    } finally {
      node.unmount()
    }
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  test("content replacement with the same boundary count reuses the separator pool", async () => {
    const factory = vi.fn(dot)
    const first = text("a")
    const second = text("b")
    const node = box({ flexDirection: "row", sep: factory }, first, second, text("c"))
    node.mount(mockMountCtx("ui"))
    try {
      await node.render(ctx(7))
      const separators = node.children.slice(3)
      node.splice(0, 2, text("x"), text("y"))
      expect(await node.render(ctx(7))).toEqual(["x·y·c  "])
      expect(factory).toHaveBeenCalledTimes(2)
      expect(node.children.slice(3)).toEqual(separators)
    } finally {
      node.unmount()
    }
  })

  test("reactive separators invalidate their parent and reflow line breaks", async () => {
    const [separator, setSeparator] = signal("·")
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", sep: () => text(separator) },
      text("aa"),
      text("bb")
    )
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(5)
      expect(await node.render(renderCtx)).toEqual(["aa·bb"])
      const invalidated = vi.fn()
      node.on("invalidate", invalidated)
      setSeparator("---")
      expect(invalidated).toHaveBeenCalled()
      expect(await node.render(renderCtx)).toEqual(["aa   ", "bb   "])
    } finally {
      node.unmount()
    }
  })

  test("hidden separator nodes contribute neither width nor extra gaps", async () => {
    const [visible, setVisible] = signal(false)
    const node = box(
      { flexDirection: "row", gap: 1, sep: () => text("·", { visible }) },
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
      { flexDirection: "row", gap: 1, sep: () => show({ when: visible }, () => text("·")) },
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

  test("unused separators stay mounted until the factory changes or is removed", async () => {
    const cleanup = vi.fn()
    const factory = vi.fn(
      widget(() => {
        onCleanup(cleanup)
        return dot()
      })
    )
    const last = text("c")
    const node = box({ flexDirection: "row", sep: factory }, text("a"), text("b"), last)
    node.mount(mockMountCtx("ui"))
    try {
      await node.render(ctx(10))
      const separators = node.children.slice(3)
      node.remove(last)
      expect(await node.render(ctx(10))).toEqual(["a·b       "])
      expect(cleanup).not.toHaveBeenCalled()
      expect(separators.every((separator) => separator.mounted && separator.parent === node)).toBe(
        true
      )
      node.add(last)
      expect(await node.render(ctx(10))).toEqual(["a·b·c     "])
      expect(factory).toHaveBeenCalledTimes(2)
      node.remove(last)
      node.state.sep = () => text("|")
      expect(await node.render(ctx(10))).toEqual(["a|b       "])
      expect(cleanup).toHaveBeenCalledTimes(2)
      node.state.sep = undefined
      expect(await node.render(ctx(10))).toEqual(["ab        "])
      expect(node.children).toHaveLength(2)
    } finally {
      node.unmount()
    }
  })

  test("separator factories retain the box construction context", async () => {
    const label = createContext("default")
    const factory = widget(() => {
      provideContext(label, "owned")
      return box({ flexDirection: "row", sep: () => text(useContext(label)) }, text("a"), text("b"))
    })
    const node = factory()
    node.mount(mockMountCtx("ui"))
    try {
      expect(await node.render(ctx(7))).toEqual(["aownedb"])
    } finally {
      node.unmount()
    }
  })

  test("clear replaces removed separators while unmount and remount retain the pool", async () => {
    const factory = vi.fn(dot)
    const a = text("a")
    const b = text("b")
    const node = box({ flexDirection: "row", sep: factory }, a, b)
    node.mount(mockMountCtx("ui"))
    try {
      await node.render(ctx(5))
      node.clear().add(a).add(b)
      await node.render(ctx(5))
      expect(factory).toHaveBeenCalledTimes(2)
      node.unmount()
      node.mount(mockMountCtx("ui"))
      expect(await node.render(ctx(5))).toEqual(["a·b  "])
      expect(factory).toHaveBeenCalledTimes(2)
      expect(node.children.every((child) => child.mounted)).toBe(true)
    } finally {
      node.unmount()
    }
  })

  test("rejects a separator factory that returns the same node twice", async () => {
    const separator = dot()
    const node = box(
      { flexDirection: "row", sep: () => separator },
      text("a"),
      text("b"),
      text("c")
    )
    node.mount(mockMountCtx("ui"))
    try {
      await expect(node.getLayout(ctx(10))).rejects.toThrow(
        "Box sep factory returned the same node twice"
      )
    } finally {
      node.unmount()
    }
  })

  test("removing a separator child removes its pool membership", async () => {
    const factory = vi.fn(dot)
    const a = text("a")
    const b = text("b")
    const node = box({ flexDirection: "row", sep: factory }, a, b)
    node.mount(mockMountCtx("ui"))
    try {
      await node.render(ctx(5))
      const separator = node.children[2]
      node.remove(separator)
      expect(separator.parent).toBeUndefined()
      expect(separator.mounted).toBe(false)
      expect(await node.render(ctx(5))).toEqual(["a·b  "])
      expect(factory).toHaveBeenCalledTimes(2)
      expect(node.children[2]).not.toBe(separator)
    } finally {
      node.unmount()
    }
  })
})
