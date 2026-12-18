import type { Content, MetaOf, ParamsOf, ResultOf, ReturnOf, ToolReturn } from "../src/types.ts"

import { Type } from "typebox"
import { describe, expect, test } from "vitest"
import { stringifyContent } from "../src/content/format.ts"
import { AiError } from "../src/error.ts"
import { defineTool, runTool, toToolResult } from "../src/tools.ts"

function typed<T>(value: T): T {
  return value
}

describe("tool returns", () => {
  test.each<{ content: Content }>([
    { content: "done" },
    { content: [] },
    { content: [{ text: "done", type: "text" }] },
  ])("preserves shorthand content %j", async ({ content }) => {
    const tool = defineTool({ call: () => content, name: "content", params: () => Type.Object({}) })
    const result = await runTool(tool, {}, {})
    expect(result.content).toEqual(content)
    expect(result.result).toBeUndefined()
    expect(result.isError).toBe(false)
  })

  test("retains structured results and metadata without exposing metadata as content", async () => {
    const tool = defineTool({
      call: async ({ query }) => ({
        result: { items: [query], total: 1 },
        meta: { path: "secret" },
      }),
      name: "search",
      params: () => Type.Object({ query: Type.String() }),
    })
    const params: ParamsOf<typeof tool> = { query: "needle" }
    const returned: ReturnOf<typeof tool> = {
      result: { items: [], total: 0 },
      meta: { path: "file" },
    }
    const meta: MetaOf<typeof tool> = { path: "file" }
    expect(returned.meta).toEqual(meta)
    expect(tool).not.toHaveProperty("_types")
    const result: ResultOf<typeof tool> = await runTool(tool, params, {})
    expect(result.error).toBeUndefined()
    if (result.error) throw new Error("Unexpected tool error")
    expect(typed<number>(result.result.total)).toBe(1)
    expect(typed<string[]>(result.result.items)).toEqual(["needle"])
    expect(typed<string>(result.meta.path)).toBe("secret")
    expect(JSON.parse(stringifyContent(result.content))).toEqual({ items: ["needle"], total: 1 })
    expect(stringifyContent(result.content)).not.toContain("secret")
    // @ts-expect-error Metadata is inferred, not widened to arbitrary properties.
    expect(result.meta.missing).toBeUndefined()
    // @ts-expect-error Structured fields retain their value types.
    typed<string>(result.result.total)
  })

  test.each([
    { result: [] },
    { result: [{ text: "data, not a content part", type: "text" }] },
    { result: { text: "data, not a content part", type: "text" } },
  ])("always serializes a structured result as JSON: %j", ({ result }) => {
    const normalized = toToolResult({ result })
    expect(normalized.result).toEqual(result)
    expect(normalized.content).toEqual([
      { format: "json", text: JSON.stringify(result), type: "text" },
    ])
  })

  test("supports explicit content with inferred metadata", async () => {
    const tool = defineTool({
      call: () => ({ content: "done", meta: { count: 2 } }),
      name: "content",
      params: () => Type.Object({}),
    })
    const result = await runTool(tool, {}, {})
    if (result.error) throw new Error("Unexpected tool error")
    expect(typed<number>(result.meta.count)).toBe(2)
    expect(result.content).toBe("done")
    expect(result.result).toBeUndefined()
  })

  test("appends an error after content from an unsuccessful tool call", () => {
    const result = toToolResult({
      content: "Completed the first step",
      error: { code: "ERROR", message: "Second step failed" },
    })
    expect(result).toMatchObject({
      content: [
        { text: "Completed the first step", type: "text" },
        { code: "ERROR", message: "Second step failed", type: "error" },
      ],
      error: { code: "ERROR", message: "Second step failed" },
      isError: true,
    })
  })

  test("normalizes returned errors and preserves their metadata", async () => {
    const tool = defineTool({
      call: () => ({
        error: new AiError({ code: "NOT_FOUND", message: "missing" }),
        meta: { path: "file" },
      }),
      name: "error",
      params: () => Type.Object({}),
    })
    const result = await runTool(tool, {}, {})
    expect(result.isError).toBe(true)
    expect(result.error.code).toBe("NOT_FOUND")
    expect(result.meta?.path).toBe("file")
    expect(stringifyContent(result.content)).toContain("missing")
    expect(result.result).toBeUndefined()
  })

  test("caught errors allow missing metadata and discriminate the success result", async () => {
    const tool = defineTool({
      call: ({ fail }) => {
        if (fail) throw new Error("boom")
        return { result: { count: 1 }, meta: { path: "file" } }
      },
      name: "maybe",
      params: () => Type.Object({ fail: Type.Boolean() }),
    })
    const result = await runTool(tool, { fail: true }, {})
    expect(result.error).toBeDefined()
    if (!result.error) throw new Error("Expected tool error")
    expect(result.error.message).toBe("boom")
    expect(result.result).toBeUndefined()
    expect(result.meta).toBeUndefined()
    // @ts-expect-error An exception can occur before metadata is returned.
    typed<{ path: string }>(result.meta)
    // @ts-expect-error Error outcomes have no structured success result.
    typed<{ count: number }>(result.result)
  })

  test("preserves union return shapes", async () => {
    const tool = defineTool({
      call: ({ json }) =>
        json
          ? { result: { count: 1 }, meta: { kind: "json" as const } }
          : { content: "done", meta: { kind: "text" as const } },
      name: "union",
      params: () => Type.Object({ json: Type.Boolean() }),
    })
    const result = await runTool(tool, { json: true }, {})
    if (result.error) throw new Error("Unexpected tool error")
    expect(typed<"json" | "text">(result.meta.kind)).toBe("json")
    if (result.result) expect(typed<number>(result.result.count)).toBe(1)
  })

  test("metadata is returned without creating a mutable context slot", async () => {
    const tool = defineTool({
      call: (_args, ctx) => {
        expect(ctx).not.toHaveProperty("meta")
        // @ts-expect-error Metadata belongs to the return envelope, not the context.
        expect(ctx.meta).toBeUndefined()
        return { content: "done", meta: { path: "file" } }
      },
      name: "meta",
      params: () => Type.Object({}),
    })
    const result = await runTool(tool, {}, {})
    expect(result.meta?.path).toBe("file")
  })

  test("metadata from one call does not leak into another through a shared context", async () => {
    const tool = defineTool({
      call: ({ path }) => ({ content: "done", meta: { path } }),
      name: "meta",
      params: () => Type.Object({ path: Type.String() }),
    })
    const ctx = {}
    const first = await runTool(tool, { path: "first" }, ctx)
    const second = await runTool(tool, { path: "second" }, ctx)
    expect(first.meta).toEqual({ path: "first" })
    expect(second.meta).toEqual({ path: "second" })
    expect(ctx).toEqual({})
  })

  test("has no output schema or result validator", () => {
    const tool = defineTool({ call: () => "done", name: "plain", params: () => Type.Object({}) })
    expect(tool).not.toHaveProperty("result")
    expect(tool.validator).not.toHaveProperty("validateResult")
  })

  test("copies only normalized envelope fields", () => {
    const raw = { content: "done", meta: { path: "file" }, extra: "ignored" }
    expect(toToolResult(raw)).not.toHaveProperty("extra")
  })

  test("rejects mixed envelopes and bare JSON at type-check time", () => {
    // @ts-expect-error Content and structured result are mutually exclusive.
    const mixed: ToolReturn = { content: "done", result: { count: 1 } }
    // @ts-expect-error A result envelope cannot simultaneously report an error.
    const errored: ToolReturn = { result: { count: 1 }, error: { code: "ERROR", message: "bad" } }
    // @ts-expect-error Bare JSON must be wrapped in result.
    const bare: ToolReturn = { count: 1 }
    expect([mixed, errored, bare]).toHaveLength(3)
  })
})
