import type { RenderCtx } from "../../src/core/ctx.ts"
import type { ScoredItem } from "../../src/search/index.ts"
import type { Option } from "../../src/widgets/select.ts"

import { describe, expect, test, vi } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { defaultTheme as theme } from "../../src/themes/registry.ts"
import { autocomplete } from "../../src/widgets/autocomplete.ts"
import { input } from "../../src/widgets/input.ts"

const ctx: RenderCtx = createCtx({ theme, width: 40 })
const scored = <T extends Option>(option: T): ScoredItem<T> => ({ ...option, score: 1 })
const yieldMain = () => new Promise((resolve) => setImmediate(resolve))

describe("autocomplete", () => {
  test("renders nothing when no trigger matches", async () => {
    const i = input({ value: "hello" })
    await i.render(ctx)
    const ac = autocomplete({
      input: i,
      sources: {
        slash: {
          complete: () => [scored({ text: "/help" })],
          triggers: [/^\s*\//],
        },
      },
    })
    const rows = await ac.render(ctx)
    expect(rows).toEqual([])
  })

  test("detects trigger and calls complete with query", async () => {
    const i = input({})
    await i.render(ctx)
    const complete = vi.fn(() => [
      scored({ name: "help", text: "/help" }),
      scored({ name: "hello", text: "/hello" }),
    ])
    const ac = autocomplete({
      input: i,
      sources: {
        slash: { complete, triggers: [/^\s*\//] },
      },
    })
    i.buffer.load("/he", 3)
    await yieldMain()
    expect(complete).toHaveBeenCalledWith("he", expect.any(Function))
    const rows = await ac.render(ctx)
    expect(rows.length).toBeGreaterThan(0)
  })

  test("select replaces trigger + query in input with item.text", async () => {
    const i = input({})
    await i.render(ctx)
    const ac = autocomplete({
      input: i,
      sources: {
        slash: {
          complete: () => [scored({ name: "/help", text: "/help" })],
          triggers: [/^\s*\//],
        },
      },
    })
    i.buffer.load("/he", 3)
    await yieldMain()
    ac.select.actions["select.accept"]()
    expect(i.text).toBe("/help ")
    expect(i.buffer.cursor).toBe("/help ".length)
    i.undo()
    expect({ cursor: i.buffer.cursor, text: i.buffer.text }).toEqual({ cursor: 3, text: "/he" })
    i.redo()
    expect({ cursor: i.buffer.cursor, text: i.buffer.text }).toEqual({ cursor: 6, text: "/help " })
  })

  test("tab inserts the source's insertText after the trigger", async () => {
    const i = input({})
    await i.render(ctx)
    const ac = autocomplete({
      input: i,
      sources: {
        file: {
          complete: () => [scored({ text: "40 questions.md" })],
          insertText: (item) => item.text.replaceAll(" ", String.raw`\ `),
          triggers: [/@/],
        },
      },
    })
    i.buffer.load("@40", 3)
    await yieldMain()
    ac.select.actions["select.complete"]()
    expect(i.text).toBe(String.raw`@40\ questions.md `)
  })

  test("completion range edits retain inline objects before the trigger", async () => {
    const i = input()
    const image = {
      data: new Uint8Array([1]),
      format: "png",
      path: "/tmp/image.png",
      type: "image",
    } as const
    i.attach(image)
    i.insert(" ")
    const ac = autocomplete({
      input: i,
      sources: { slash: { complete: () => [scored({ text: "/help" })], triggers: [/\//] } },
    })
    i.insert("/he")
    await yieldMain()
    await ac.render(ctx)
    ac.select.actions["select.accept"]()
    expect(i.text).toBe("[Image #1] /help ")
    expect(i.buffer.objects).toHaveLength(1)
    expect(i.buffer.objects[0].object.data).toBe(image)
    i.undo()
    expect(i.text).toBe("[Image #1] /he")
  })

  test("complete event fires with source name + item", async () => {
    const i = input({})
    await i.render(ctx)
    const cb = vi.fn()
    const picked = scored({ name: "quit", text: "/quit" })
    const ac = autocomplete({
      input: i,
      sources: {
        slash: { complete: () => [picked], triggers: [/^\s*\//] },
      },
    })
    ac.on("complete", cb)
    i.buffer.load("/", 1)
    await yieldMain()
    ac.select.actions["select.accept"]()
    expect(cb).toHaveBeenCalledWith(
      { item: picked, source: "slash", type: "complete" },
      ac,
      expect.anything()
    )
  })

  test("cancel hides the menu until a new trigger reopens it", async () => {
    const i = input({})
    await i.render(ctx)
    const ac = autocomplete({
      input: i,
      sources: {
        slash: {
          complete: () => [scored({ text: "/help" })],
          triggers: [/^\s*\//],
        },
      },
    })
    i.buffer.load("/he", 3)
    await yieldMain()
    expect(ac.visible).toBe(true)
    ac.select.actions["select.close"]()
    expect(ac.visible).toBe(false)
    const rows = await ac.render(ctx)
    expect(rows).toEqual([])
  })

  test("trigger regex on word-boundary (@mention) works mid-text", async () => {
    const i = input({})
    await i.render(ctx)
    const complete = vi.fn(() => [scored({ text: "@bob" })])
    const ac = autocomplete({
      input: i,
      sources: {
        mention: { complete, triggers: [/\B@/] },
      },
    })
    i.buffer.load("hey @bo", 7)
    await yieldMain()
    expect(complete).toHaveBeenCalledWith("bo", expect.any(Function))
    ac.select.actions["select.accept"]()
    expect(i.text).toBe("hey @bob ")
  })

  test("first matching source wins when multiple could apply", async () => {
    const i = input({})
    await i.render(ctx)
    const slashComplete = vi.fn(() => [scored({ text: "/slash" })])
    const otherComplete = vi.fn(() => [scored({ text: "/other" })])
    autocomplete({
      input: i,
      sources: {
        other: { complete: otherComplete, triggers: [/^\s*\//] },
        slash: { complete: slashComplete, triggers: [/^\s*\//] },
      },
    })
    i.buffer.load("/x", 2)
    await Promise.resolve()
    expect(otherComplete).toHaveBeenCalled()
    expect(slashComplete).not.toHaveBeenCalled()
  })

  test("accept returning undefined clears the trigger+query range (side-effect source)", async () => {
    const i = input({})
    await i.render(ctx)
    const onAccept = vi.fn(() => undefined)
    const picked = scored({ text: "quit" })
    const ac = autocomplete({
      input: i,
      sources: {
        cmd: {
          accept: onAccept,
          complete: () => [picked],
          triggers: [/^\s*\//],
        },
      },
    })
    i.buffer.load("/qu", 3)
    await yieldMain()
    ac.select.actions["select.accept"]()
    expect(onAccept).toHaveBeenCalledWith(picked, "qu")
    expect(i.text).toBe("")
    expect(i.buffer.cursor).toBe(0)
    expect(ac.visible).toBe(false)
  })

  test("accept returning a string replaces the trigger+query range", async () => {
    const i = input({})
    await i.render(ctx)
    const ac = autocomplete({
      input: i,
      sources: {
        files: {
          accept: (option) => option.text,
          complete: () => [scored({ text: "src/index.ts" })],
          triggers: [/(?<=^|\s)@/],
        },
      },
    })
    i.buffer.load("@src", 4)
    await yieldMain()
    ac.select.actions["select.accept"]()
    expect(i.text).toBe("src/index.ts")
    expect(i.buffer.cursor).toBe("src/index.ts".length)
  })

  test("closes when trigger no longer matches", async () => {
    const i = input({})
    await i.render(ctx)
    const ac = autocomplete({
      input: i,
      sources: {
        slash: {
          complete: () => [scored({ text: "/help" })],
          triggers: [/^\s*\//],
        },
      },
    })
    i.buffer.load("/he", 3)
    await yieldMain()
    expect(ac.visible).toBe(true)
    i.buffer.load("hello", 5)
    await Promise.resolve()
    expect(ac.visible).toBe(false)
  })
})
