import type { ShikiResult } from "@zaly/tui/shiki"

import { afterEach, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { createNode } from "../../src/core/reactive.ts"
import { shikiWorker } from "../../src/shiki/client.ts"
import { terminalTheme } from "../../src/themes/system.ts"
import { markdown } from "../../src/widgets/markdown.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
afterEach(() => vi.restoreAllMocks())

test("Markdown treats empty highlighting as complete and reuses equivalent theme snapshots", async () => {
  const called = Promise.withResolvers<void>()
  const highlight = vi.spyOn(shikiWorker, "highlight").mockImplementation(async () => {
    called.resolve()
    return { id: 1, value: "" }
  })
  const theme = terminalTheme()
  const node = createNode(() => markdown('```typescript\n"hello"\n```'))
  node.mount(mockMountCtx())
  try {
    await node.render(createCtx({ theme, width: 40 }))
    await called.promise
    await tick()
    await node.render(createCtx({ theme, width: 40, version: 1 }))
    await node.render(createCtx({ theme: { ...theme, border: "red" }, width: 40, version: 2 }))
    await tick()
    expect(highlight).toHaveBeenCalledTimes(1)
  } finally {
    node.unmount()
  }
})

test("Markdown reuses streaming prefixes by highlighting identity, not theme object reference", async () => {
  const called = Promise.withResolvers<void>()
  const highlight = vi.spyOn(shikiWorker, "highlight").mockImplementation(async () => {
    called.resolve()
    return { id: 1, value: "HIGHLIGHTED" }
  })
  const theme = terminalTheme()
  const node = createNode(() => markdown('```typescript\n"hello"\n```'))
  node.mount(mockMountCtx())
  try {
    await node.render(createCtx({ theme, width: 40 }))
    await called.promise
    await tick()
    node.state.content = '```typescript\n"hello" + more\n```'
    const rows = await node.render(createCtx({ theme: { ...theme }, width: 40, version: 1 }))
    expect(rows.join("\n")).toContain("HIGHLIGHTED")
    await tick()
    expect(highlight).toHaveBeenCalledTimes(2)
  } finally {
    node.unmount()
  }
})

test("Markdown aborts and drops unused pending blocks before they finish", async () => {
  const called = Promise.withResolvers<void>()
  const result = Promise.withResolvers<ShikiResult>()
  const highlight = vi.spyOn(shikiWorker, "highlight").mockImplementation(async () => {
    called.resolve()
    return result.promise
  })
  const theme = terminalTheme()
  const node = createNode(() => markdown('```typescript\n"hello"\n```'))
  node.mount(mockMountCtx())
  try {
    await node.render(createCtx({ theme, width: 40 }))
    await called.promise
    node.state.content = "No code"
    await node.render(createCtx({ theme, width: 40 }))
    expect(highlight.mock.calls[0]![2]!.signal!.aborted).toBe(true)
    result.resolve({ id: 1, value: "STALE" })
    await tick()
    node.state.content = '```typescript\n"hello"\n```'
    await node.render(createCtx({ theme, width: 40 }))
    await tick()
    expect(highlight).toHaveBeenCalledTimes(2)
  } finally {
    result.resolve({ id: 1, value: "STALE" })
    node.unmount()
  }
})

test("Markdown aborts pending highlighting when unmounted", async () => {
  const called = Promise.withResolvers<void>()
  const result = Promise.withResolvers<ShikiResult>()
  const highlight = vi.spyOn(shikiWorker, "highlight").mockImplementation(async () => {
    called.resolve()
    return result.promise
  })
  const node = createNode(() => markdown('```typescript\n"hello"\n```'))
  node.mount(mockMountCtx())
  try {
    await node.render(createCtx({ theme: terminalTheme(), width: 40 }))
    await called.promise
    node.unmount()
    expect(highlight.mock.calls[0]![2]!.signal!.aborted).toBe(true)
  } finally {
    result.resolve({ id: 1, value: "STALE" })
    node.unmount()
    await tick()
  }
})
