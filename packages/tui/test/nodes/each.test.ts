import type { Accessor } from "../../src/core/reactive.ts"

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
import { each } from "../../src/widgets/each.ts"
import { text } from "../../src/widgets/text.ts"
import { widget } from "../../src/widgets/widget.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const ctx = (width = 30) => createCtx({ width })

describe("each()", () => {
  test("renders standalone and grows from an empty source", async () => {
    const [items, setItems] = signal<string[]>([])
    const created = vi.fn()
    const node = widget(() =>
      each({
        items,
        children: (item, idx) => {
          created()
          return text(() => `${idx()}:${item}`)
        },
      })
    )()
    node.mount(mockMountCtx("ui"))
    try {
      expect(await node.render(ctx())).toEqual([])
      expect(created).not.toHaveBeenCalled()
      setItems(["a", "b"])
      expect(await node.render(ctx())).toEqual(["0:a", "1:b"])
      expect(created).toHaveBeenCalledTimes(2)
    } finally {
      node.unmount()
    }
  })

  test("duplicate references have independent nodes and indices and survive reordering", async () => {
    const a = { label: "a" }
    const b = { label: "b" }
    const [items, setItems] = signal([a, a, b])
    const created = vi.fn()
    const unmounted = vi.fn()
    const indices: Accessor<number>[] = []
    const node = widget(() =>
      each({
        items,
        children: (item, idx) => {
          created()
          indices.push(idx)
          return text(() => `${item.label}:${idx()}`).on("unmount", unmounted)
        },
      })
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx()
      expect(await node.render(renderCtx)).toEqual(["a:0", "a:1", "b:2"])
      const [a1, a2, b1] = node.children
      expect(a1).not.toBe(a2)
      setItems([a, b, a])
      expect(node.children).toEqual([a1, b1, a2])
      expect(await node.render(renderCtx)).toEqual(["a:0", "b:1", "a:2"])
      expect(indices.map((index) => index())).toEqual([0, 2, 1])
      expect(created).toHaveBeenCalledTimes(3)
      expect(unmounted).not.toHaveBeenCalled()
    } finally {
      node.unmount()
    }
    expect(unmounted).toHaveBeenCalledTimes(3)
  })

  test("shrinking duplicate buckets disposes only excess occurrences and regrowth creates fresh scopes", async () => {
    const [items, setItems] = signal(["a", "a", "a"])
    let next = 0
    const cleanup = vi.fn()
    const node = widget(() =>
      each({
        items,
        children: () => {
          const id = ++next
          onCleanup(() => cleanup(id))
          return text(String(id))
        },
      })
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const [first, second, third] = node.children
      setItems(["a"])
      expect(node.children).toEqual([first])
      expect(first.mounted).toBe(true)
      expect(second.mounted).toBe(false)
      expect(third.mounted).toBe(false)
      expect(cleanup.mock.calls.map(([id]) => id)).toEqual([2, 3])
      setItems(["a", "a"])
      expect(node.children[0]).toBe(first)
      expect(node.children[1]).not.toBe(second)
      expect(await node.render(ctx())).toEqual(["1", "4"])
      expect(cleanup).toHaveBeenCalledTimes(2)
      setItems([])
      expect(node.children).toEqual([])
      expect(await node.render(ctx())).toEqual([])
      expect(cleanup.mock.calls.map(([id]) => id)).toEqual([2, 3, 1, 4])
      setItems(["a"])
      expect(await node.render(ctx())).toEqual(["5"])
      expect(next).toBe(5)
    } finally {
      node.unmount()
    }
    expect(cleanup).toHaveBeenCalledTimes(5)
  })

  test("duplicate custom keys reuse occurrences rather than captured object identities", async () => {
    const first = { id: 7, label: "first" }
    const second = { id: 7, label: "second" }
    const [items, setItems] = signal([first, second])
    const created = vi.fn()
    const node = widget(() =>
      each({
        items,
        key: (item) => item.id,
        children: (item) => {
          created()
          return text(item.label)
        },
      })
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const original = [...node.children]
      setItems([second, first])
      expect(node.children).toEqual(original)
      expect(await node.render(ctx())).toEqual(["first", "second"])
      setItems([{ id: 7, label: "replacement" }])
      expect(node.children).toEqual([original[0]])
      expect(await node.render(ctx())).toEqual(["first"])
      expect(created).toHaveBeenCalledTimes(2)
    } finally {
      node.unmount()
    }
  })

  // oxlint-disable-next-line unicorn/no-null
  test.each([undefined, null, false, 0, ""])(
    "explicit key %s retains the original item on object replacement",
    async (key) => {
      const [items, setItems] = signal([{ label: "original" }])
      const created = vi.fn()
      const node = widget(() =>
        each({
          items,
          key: () => key,
          children: (item, idx) => {
            created()
            return text(() => `${idx()}:${item.label}`)
          },
        })
      )()
      node.mount(mockMountCtx("ui"))
      try {
        const original = node.children[0]
        const renderCtx = ctx()
        expect(await node.render(renderCtx)).toEqual(["0:original"])
        setItems([{ label: "replacement" }])
        expect(node.children[0]).toBe(original)
        expect(await node.render(renderCtx)).toEqual(["0:original"])
        expect(created).toHaveBeenCalledOnce()
      } finally {
        node.unmount()
      }
    }
  )

  test("a changed key recreates a node even when the item reference is unchanged", async () => {
    const item = { id: "before" }
    const [items, setItems] = signal([item])
    const cleanup = vi.fn()
    const node = widget(() =>
      each({
        items,
        key: (value) => value.id,
        children: (value) => {
          const captured = value.id
          onCleanup(() => cleanup(captured))
          return text(captured)
        },
      })
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const previous = node.children[0]
      item.id = "after"
      setItems([item])
      expect(node.children[0]).not.toBe(previous)
      expect(await node.render(ctx())).toEqual(["after"])
      expect(cleanup).toHaveBeenCalledWith("before")
    } finally {
      node.unmount()
    }
  })

  test("without a key selector a replacement object gets a new node", async () => {
    const [items, setItems] = signal([{ label: "before" }])
    const node = widget(() => each({ items, children: (item) => text(item.label) }))()
    node.mount(mockMountCtx("ui"))
    try {
      const original = node.children[0]
      setItems([{ label: "after" }])
      expect(node.children[0]).not.toBe(original)
      expect(original.mounted).toBe(false)
      expect(await node.render(ctx())).toEqual(["after"])
    } finally {
      node.unmount()
    }
  })

  test("a box sees reordered fragment children even when they ignore their indices", async () => {
    const [items, setItems] = signal(["a", "b", "c"])
    const created = vi.fn()
    const node = widget(() =>
      box(
        { flexDirection: "row", gap: 1, sep: text("·") },
        each({
          items,
          children: (item) => {
            created()
            return text(item)
          },
        })
      )
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const renderCtx = ctx(9)
      expect(await node.render(renderCtx)).toEqual(["a · b · c"])
      setItems(["c", "a", "b"])
      expect(await node.render(renderCtx)).toEqual(["c · a · b"])
      expect(created).toHaveBeenCalledTimes(3)
    } finally {
      node.unmount()
    }
  })

  test("new items restore the original provider context on updates", async () => {
    const label = createContext("default")
    const [items, setItems] = signal([1])
    const node = widget(() => {
      provideContext(label, "owned")
      return each({ items, children: (item) => text(`${useContext(label)}:${item}`) })
    })()
    node.mount(mockMountCtx("ui"))
    try {
      setItems([1, 2])
      expect(await node.render(ctx())).toEqual(["owned:1", "owned:2"])
    } finally {
      node.unmount()
    }
  })

  test("factory reads do not subscribe the list to unrelated signals", async () => {
    const [items] = signal([1])
    const [label, setLabel] = signal("before")
    const created = vi.fn()
    const node = widget(() =>
      each({
        items,
        children: () => {
          created()
          return text(label())
        },
      })
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const added = vi.fn()
      node.on("childadded", added)
      setLabel("after")
      expect(await node.render(ctx())).toEqual(["before"])
      expect(created).toHaveBeenCalledOnce()
      expect(added).not.toHaveBeenCalled()
    } finally {
      node.unmount()
    }
  })

  test("removing each stops its updates while the enclosing owner remains alive", async () => {
    const [items, setItems] = signal([1])
    const created = vi.fn()
    const cleanup = vi.fn()
    const node = widget(() =>
      box(
        {},
        each({
          items,
          children: () => {
            created()
            onCleanup(cleanup)
            return text("item")
          },
        })
      )
    )()
    node.mount(mockMountCtx("ui"))
    try {
      const list = node.children[0]
      expect(created).toHaveBeenCalledOnce()
      node.remove(list)
      expect(node.mounted).toBe(true)
      expect(list.mounted).toBe(false)
      expect(cleanup).toHaveBeenCalledOnce()
      setItems([1, 2, 3])
      expect(created).toHaveBeenCalledOnce()
      expect(list.children).toHaveLength(1)
      expect(list.children[0].mounted).toBe(false)
      expect(await node.render(ctx())).toEqual([])
    } finally {
      node.unmount()
    }
  })
})
