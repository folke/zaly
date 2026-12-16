import type { ToolCallPart } from "@zaly/ai"

import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx, createRoot, memo, signal } from "@zaly/tui"
import { show } from "@zaly/tui/widgets/show"
import { afterEach, expect, test, vi } from "vitest"
import { ToolView } from "../src/app/widgets/tool.ts"
import { genericRenderer } from "../src/app/widgets/tools/default.ts"

const ai = await import("@zaly/ai")
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.restoreAllMocks()
})

const call = (params: unknown): ToolCallPart => ({
  type: "tool-call",
  id: "call",
  name: "write",
  params,
})
function attachedView(params: unknown) {
  return createRoot((dispose) => {
    cleanups.push(dispose)
    const value = new ToolView({ call: call(params), cwd: process.cwd() })
    return { props: value.attach(), tool: value }
  })
}
function view(params: unknown) {
  return attachedView(params).tool
}
async function tick() {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

test("object params and descriptions are memoized and update synchronously", () => {
  const tool = view({ path: "one.py", description: "First" })
  const params = tool.params
  expect(tool.params).toBe(params)
  expect(params).toEqual({ path: "one.py", description: "First" })
  expect(tool.desc).toBe("First")
  tool.call = call({ path: "two.py", description: 123 })
  expect(tool.params).toEqual({ path: "two.py", description: 123 })
  expect(tool.params).not.toBe(params)
  expect(tool.desc).toBe("")
})

test.each([[], 1, true, undefined, "null", '"text"', "[]"].map((params) => ({ params })))(
  "invalid params $params keep the previous preview",
  async ({ params }) => {
    const tool = view({ path: "keep.py" })
    tool.call = call(params)
    await tick()
    expect(tool.params).toEqual({ path: "keep.py" })
  }
)

test("pending is caller-controlled presentation state, independent of results and collapse", () => {
  const batch = signal(true)
  const pending = memo(() => batch.get())
  const first = new ToolView({ call: call({ path: "one.py" }), cwd: process.cwd(), pending })
  const second = new ToolView({ call: call({ path: "two.py" }), cwd: process.cwd(), pending })
  expect(first.pending).toBe(true)
  expect(second.pending).toBe(true)
  expect(first.mode).toBe("preview")
  first.result = { content: "done" }
  expect(first.pending).toBe(true)
  expect(first.mode).toBe("preview")
  expect(second.pending).toBe(true)
  batch.set(false)
  expect(first.pending).toBe(false)
  expect(second.pending).toBe(false)
})

test("close freezes params/results and rejects outstanding repairs without clearing the preview", async () => {
  const tool = view({ path: "keep.py" })
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof ai.parseJson>>>()
  vi.spyOn(ai, "parseJson").mockImplementationOnce(() => pending.promise)
  tool.call = call('{"path":"late.py"')
  tool.close()
  tool.close()
  pending.resolve({ success: true, repaired: true, data: { path: "late.py" } })
  tool.call = call({ path: "new.py" })
  tool.result = { content: "late result" }
  await tick()
  expect(tool.params).toEqual({ path: "keep.py" })
  expect(tool.result).toBeUndefined()
  expect(tool.pending).toBe(false)
})

test("a scheduled throttled repair does no work after close", async () => {
  const parse = vi.spyOn(ai, "parseJson")
  const tool = view('{"path":"first.py"')
  tool.call = call('{"path":"later.py"')
  tool.close()
  const count = parse.mock.calls.length
  await new Promise((resolve) => setTimeout(resolve, 120))
  expect(parse.mock.calls).toHaveLength(count)
})

test("widget unmount discards an outstanding argument repair", async () => {
  const { toolCall } = await import("../src/app/widgets/tool.ts")
  const tool = new ToolView({ call: call({ path: "owned.py" }), cwd: process.cwd() })
  const node = toolCall(tool, new WidgetCollection())
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof ai.parseJson>>>()
  const parse = vi.spyOn(ai, "parseJson").mockImplementationOnce(() => pending.promise)
  tool.call = call('{"path":"late.py"')
  expect(parse).toHaveBeenCalledOnce()
  await node.emit("unmount")
  pending.resolve({ success: true, repaired: true, data: { path: "late.py" } })
  await tick()
  expect(tool.params).toEqual({ path: "owned.py" })
})

test("generic results render metadata without exposing Markdown fences", async () => {
  const { tool, props } = attachedView({ path: "file.py" })
  tool.result = {
    content: [
      { data: "ready", tag: "example", type: "meta" },
      { text: "## Heading", type: "text" },
    ],
  }
  const ctx = await createCtx({ width: 80 })
  const plainRows = await show({
    children: () => genericRenderer().result(props),
    when: true,
  }).render(ctx)
  const mdRows = await show({
    children: () => genericRenderer({ lang: "markdown" }).result(props),
    when: true,
  }).render(ctx)
  const plain = stripAnsi(plainRows.join("\n"))
  const md = stripAnsi(mdRows.join("\n"))
  expect(plain).toContain("<example>ready</example>")
  expect(plain).toContain("## Heading")
  expect(plain).not.toContain("```")
  expect(md).toContain("<example>ready</example>")
  expect(md).toContain("Heading")
  expect(md).not.toContain("## Heading")
})

test("call names remain fixed after construction", () => {
  const tool = view({ path: "file.py" })
  expect(() => {
    tool.call = { ...call({}), name: "bash" }
  }).toThrow(/name mismatch/)
})
