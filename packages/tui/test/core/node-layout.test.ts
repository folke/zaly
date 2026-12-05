import type { MaybePromise } from "@zaly/shared"
import type { RenderCtx } from "../../src/core/ctx.ts"
import type { Layout } from "../../src/core/state.ts"

import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { Node } from "../../src/core/node.ts"
import { signal } from "../../src/core/reactive.ts"
import { box } from "../../src/widgets/box.ts"
import { text } from "../../src/widgets/text.ts"

const ctx = createCtx({ width: 40 })

class MeasuredNode extends Node {
  constructor(readonly measure: (ctx: RenderCtx) => MaybePromise<Layout | undefined>) {
    super({})
  }

  override layout(rctx: RenderCtx) {
    return this.measure(rctx)
  }

  protected _render() {
    return ["paint"]
  }
}

describe("Node layout caching", () => {
  test("retains measurement and allocation widths and invalidates on context version changes", async () => {
    const measure = vi.fn((rctx: RenderCtx) => ({ minWidth: 1, width: rctx.width }))
    const node = new MeasuredNode(measure)
    const narrow = { ...ctx, width: 10 }
    await node.getLayout(ctx)
    await node.getLayout(narrow)
    await node.getLayout(ctx)
    await node.getLayout(narrow)
    expect(measure).toHaveBeenCalledTimes(2)
    await node.getLayout({ ...ctx, width: 30 })
    await node.getLayout(narrow)
    expect(measure).toHaveBeenCalledTimes(3)
    await node.getLayout({ ...narrow, version: ctx.version + 1 })
    expect(measure).toHaveBeenCalledTimes(4)
    await node.getLayout(narrow)
    expect(measure).toHaveBeenCalledTimes(5)
  })

  test("bounds the width cache", async () => {
    const measure = vi.fn(() => ({ minWidth: 1, width: 1 }))
    const node = new MeasuredNode(measure)
    for (const width of [10, 20, 30, 10]) await node.getLayout({ ...ctx, width })
    expect(measure).toHaveBeenCalledTimes(4)
  })

  test("caches undefined measurements", async () => {
    const measure = vi.fn(() => undefined)
    const node = new MeasuredNode(measure)
    expect(await node.getLayout(ctx)).toBeUndefined()
    expect(await node.getLayout(ctx)).toBeUndefined()
    expect(measure).toHaveBeenCalledOnce()
  })

  test("tracks layout-only dependencies on the measured node, not its caller", async () => {
    const [width, setWidth] = signal(3)
    const node = new MeasuredNode(() => ({ minWidth: 1, width: width() }))
    const parent = box({}, node)
    await parent.with(() => node.getLayout(ctx))
    await node.render(ctx)
    const childInvalidated = vi.fn()
    const parentInvalidated = vi.fn()
    node.on("invalidate", childInvalidated)
    parent.on("invalidate", parentInvalidated)
    setWidth(8)
    expect(childInvalidated).toHaveBeenCalledOnce()
    expect(parentInvalidated).toHaveBeenCalledOnce()
    expect(await node.getLayout(ctx)).toEqual({ minWidth: 1, width: 8 })
  })

  test("explicit invalidation clears both layout and render caches", async () => {
    const content = vi.fn(() => "hello")
    const node = text(content)
    await node.getLayout(ctx)
    await node.render(ctx)
    await node.getLayout(ctx)
    await node.render(ctx)
    expect(content).toHaveBeenCalledTimes(2)
    node.invalidate()
    await node.getLayout(ctx)
    await node.render(ctx)
    expect(content).toHaveBeenCalledTimes(4)
  })

  test("sibling updates do not reevaluate unchanged text during layout or paint", async () => {
    const [value, setValue] = signal("one")
    const [label, setLabel] = signal("stable")
    const stable = vi.fn(() => label())
    const node = box({ flexDirection: "row", gap: 1 }, text(stable), text(value))
    await node.render(ctx)
    const initialCalls = stable.mock.calls.length
    expect(initialCalls).toBeGreaterThan(0)
    for (const next of ["two", "three", "four"]) {
      setValue(next)
      const rows = await node.render(ctx)
      expect(rows.join("\n")).toContain(next)
      expect(stable).toHaveBeenCalledTimes(initialCalls)
    }
    setLabel("changed label")
    const rows = await node.render(ctx)
    expect(rows.join("\n")).toContain("changed label")
    expect(stable.mock.calls.length).toBeGreaterThan(initialCalls)
  })

  test("does not cache async measurements invalidated while pending", async () => {
    const [width, setWidth] = signal(3)
    const ready = Promise.withResolvers<void>()
    const measure = vi.fn(async () => {
      const value = width()
      await ready.promise
      return { minWidth: 1, width: value }
    })
    const node = new MeasuredNode(measure)
    const first = node.getLayout(ctx)
    setWidth(8)
    ready.resolve()
    expect(await first).toEqual({ minWidth: 1, width: 3 })
    expect(await node.getLayout(ctx)).toEqual({ minWidth: 1, width: 8 })
    expect(measure).toHaveBeenCalledTimes(2)
  })

  test("failed measurements are not cached", async () => {
    const measure = vi
      .fn<() => Layout>()
      .mockImplementationOnce(() => {
        throw new Error("measurement failed")
      })
      .mockReturnValue({ minWidth: 1, width: 3 })
    const node = new MeasuredNode(measure)
    await expect(node.getLayout(ctx)).rejects.toThrow("measurement failed")
    expect(await node.getLayout(ctx)).toEqual({ minWidth: 1, width: 3 })
    expect(measure).toHaveBeenCalledTimes(2)
  })
})
