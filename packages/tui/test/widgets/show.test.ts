import type { RenderCtx } from "../../src/core/ctx.ts"

import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import {
  createContext,
  effect,
  onCleanup,
  provideContext,
  signal,
  toAccessor,
  useContext,
} from "../../src/core/reactive.ts"
import { defaultTheme as theme } from "../../src/themes/registry.ts"
import { box } from "../../src/widgets/box.ts"
import { show } from "../../src/widgets/show.ts"
import { text } from "../../src/widgets/text.ts"
import { widget } from "../../src/widgets/widget.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const ctx: RenderCtx = createCtx({ theme, width: 20 })

describe("show", () => {
  test("empty specs and guard-only specs render no rows", async () => {
    expect(await show().render(ctx)).toEqual([])
    expect(await show({ guard: false }).render(ctx)).toEqual([])
    expect(await show({ guard: true }).render(ctx)).toEqual([])
  })

  test("renders all matching branches and local fallbacks in declaration order", async () => {
    const skipped = vi.fn(() => text("skipped"))
    const node = show(
      { children: () => text("first"), when: true },
      { children: skipped, when: false },
      { children: () => text("second"), fallback: skipped, when: true },
      { children: skipped, fallback: () => text("third"), when: false },
      { fallback: () => text("fourth"), when: false },
      { fallback: skipped, when: true }
    )
    expect(await node.render(ctx)).toEqual(["first", "second", "third", "fourth"])
    expect(skipped).not.toHaveBeenCalled()
  })

  test.each([false, 0, "", undefined])(
    "falsy guard %s blocks later factories including local fallbacks",
    async (guard) => {
      const blocked = vi.fn(() => text("blocked"))
      const node = show(
        { guard },
        { children: blocked, when: true },
        { fallback: blocked, when: false }
      )
      expect(await node.render(ctx)).toEqual([])
      expect(blocked).not.toHaveBeenCalled()
    }
  )

  test("truthy non-boolean guards continue evaluation", async () => {
    const node = show(
      { guard: { result: true } },
      { children: () => text("branch"), when: "ready" }
    )
    expect(await node.render(ctx)).toEqual(["branch"])
  })

  test("a false guard preserves prior selections and stops reading later conditions", async () => {
    const [guard, setGuard] = signal(false)
    const [condition, setCondition] = signal(false)
    const read = vi.fn()
    const createPrefix = vi.fn(() => text("prefix"))
    const createSuffix = vi.fn(() => text("suffix"))
    const node = show(
      { children: createPrefix, when: true },
      { guard },
      {
        children: createSuffix,
        when: toAccessor(() => {
          read()
          return condition()
        }),
      }
    )
    node.mount(mockMountCtx("ui"))
    try {
      expect(await node.render(ctx)).toEqual(["prefix"])
      const prefix = node.children[0]
      expect(read).not.toHaveBeenCalled()
      setCondition(true)
      expect(read).not.toHaveBeenCalled()
      setGuard(true)
      expect(await node.render(ctx)).toEqual(["prefix", "suffix"])
      expect(createSuffix).toHaveBeenCalledOnce()
      setGuard(false)
      expect(await node.render(ctx)).toEqual(["prefix"])
      expect(node.children[0]).toBe(prefix)
      expect(createPrefix).toHaveBeenCalledOnce()
    } finally {
      node.unmount()
    }
  })

  test("multiple guards affect only following branches", async () => {
    const node = show(
      { guard: true },
      { children: () => text("first"), when: true },
      { guard: true },
      { fallback: () => text("second"), when: false },
      { guard: false },
      { children: () => text("third"), when: true }
    )
    expect(await node.render(ctx)).toEqual(["first", "second"])
  })

  test("deselected branches dispose and toggling back constructs fresh instances", async () => {
    const [enabled, setEnabled] = signal(false)
    const cleanup = vi.fn()
    const createBranch = vi.fn(() => {
      onCleanup(() => cleanup("branch"))
      return text("branch")
    })
    const createFallback = vi.fn(() => {
      onCleanup(() => cleanup("fallback"))
      return text("fallback")
    })
    const node = show({ children: createBranch, fallback: createFallback, when: enabled })
    node.mount(mockMountCtx("ui"))
    try {
      expect(await node.render(ctx)).toEqual(["fallback"])
      expect(createBranch).not.toHaveBeenCalled()
      const firstFallback = node.children[0]
      setEnabled(true)
      expect(await node.render(ctx)).toEqual(["branch"])
      expect(firstFallback.mounted).toBe(false)
      expect(cleanup).toHaveBeenLastCalledWith("fallback")
      const firstBranch = node.children[0]
      setEnabled(false)
      expect(await node.render(ctx)).toEqual(["fallback"])
      expect(node.children[0]).not.toBe(firstFallback)
      expect(firstBranch.mounted).toBe(false)
      expect(cleanup).toHaveBeenLastCalledWith("branch")
      setEnabled(true)
      expect(node.children[0]).not.toBe(firstBranch)
      expect(createBranch).toHaveBeenCalledTimes(2)
      expect(createFallback).toHaveBeenCalledTimes(2)
      expect(cleanup).toHaveBeenCalledTimes(3)
    } finally {
      node.unmount()
    }
    expect(cleanup).toHaveBeenCalledTimes(4)
  })

  test("truthy-to-truthy updates retain the selected node", async () => {
    const [value, setValue] = signal(1)
    const createBranch = vi.fn(() => text(() => String(value())))
    const node = show({ children: createBranch, when: value })
    node.mount(mockMountCtx("ui"))
    try {
      const original = node.children[0]
      expect(await node.render(ctx)).toEqual(["1"])
      setValue(2)
      expect(await node.render(ctx)).toEqual(["2"])
      expect(node.children[0]).toBe(original)
      expect(createBranch).toHaveBeenCalledOnce()
    } finally {
      node.unmount()
    }
  })

  test("array branches are transparent to parent layout and dispose as an item group", async () => {
    const [enabled, setEnabled] = signal(true)
    const cleanup = vi.fn()
    const node = widget(() =>
      box(
        { flexDirection: "row", gap: 1 },
        text("before"),
        show({
          children: () => {
            onCleanup(cleanup)
            return [text("a"), text("b")]
          },
          when: enabled,
        }),
        text("after")
      )
    )()
    node.mount(mockMountCtx("ui"))
    try {
      expect(await node.render(ctx)).toEqual(["before a b after    "])
      setEnabled(false)
      expect(await node.render(ctx)).toEqual(["before after        "])
      expect(cleanup).toHaveBeenCalledOnce()
    } finally {
      node.unmount()
    }
  })

  test("empty active branches still have disposable ownership scopes", () => {
    const [enabled, setEnabled] = signal(true)
    const cleanup = vi.fn()
    const node = show({
      children: () => {
        onCleanup(cleanup)
        return []
      },
      when: enabled,
    })
    node.mount(mockMountCtx("ui"))
    try {
      expect(node.children).toEqual([])
      setEnabled(false)
      expect(cleanup).toHaveBeenCalledOnce()
      setEnabled(true)
    } finally {
      node.unmount()
    }
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  test("the same factory can supply multiple independent matching branches", async () => {
    let next = 0
    const factory = vi.fn(() => text(String(++next)))
    const node = show({ children: factory, when: true }, { children: factory, when: true })
    node.mount(mockMountCtx("ui"))
    try {
      expect(await node.render(ctx)).toEqual(["1", "2"])
      expect(node.children[0]).not.toBe(node.children[1])
      expect(factory).toHaveBeenCalledTimes(2)
    } finally {
      node.unmount()
    }
  })

  test("later activations restore construction context", async () => {
    const label = createContext("default")
    const [enabled, setEnabled] = signal(false)
    const node = widget(() => {
      provideContext(label, "owned")
      return show({ children: () => text(useContext(label)), when: enabled })
    })()
    node.mount(mockMountCtx("ui"))
    try {
      setEnabled(true)
      expect(await node.render(ctx)).toEqual(["owned"])
    } finally {
      node.unmount()
    }
  })

  test("removing show stops branch selection and owned effects while its parent stays mounted", async () => {
    const [enabled, setEnabled] = signal(true)
    const [value, setValue] = signal(0)
    const read = vi.fn()
    const observed = vi.fn()
    const createBranch = vi.fn(() => {
      effect(() => observed(value()))
      return text("branch")
    })
    const node = widget(() =>
      box(
        {},
        show({
          children: createBranch,
          when: toAccessor(() => {
            read()
            return enabled()
          }),
        })
      )
    )()
    node.mount(mockMountCtx("ui"))
    try {
      node.remove(node.children[0])
      expect(node.mounted).toBe(true)
      const reads = read.mock.calls.length
      setEnabled(false)
      setEnabled(true)
      setValue(1)
      expect(read).toHaveBeenCalledTimes(reads)
      expect(createBranch).toHaveBeenCalledOnce()
      expect(observed).toHaveBeenCalledOnce()
    } finally {
      node.unmount()
    }
  })
})
