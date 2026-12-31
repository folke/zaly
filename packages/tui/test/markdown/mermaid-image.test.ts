import { readFileSync } from "node:fs"
import { afterEach, expect, test } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { resetKittyGraphics } from "../../src/image/kitty.ts"
import { TerminalQueries } from "../../src/input/queries.ts"
import { InputRouter } from "../../src/input/router.ts"
import { MarkdownRenderer } from "../../src/markdown/renderer.ts"
import { defaultTheme } from "../../src/themes/default.ts"
import { Image } from "../../src/widgets/image.ts"
import { markdown } from "../../src/widgets/markdown.ts"
import { mockMountCtx } from "../renderer/mock.ts"

const source = "```mermaid\nflowchart LR\nA[Start] --> B[End]\n```"
afterEach(() => resetKittyGraphics())

function queries() {
  const router = new InputRouter()
  return new TerminalQueries(router, {
    write(sequence) {
      if (sequence.includes("[>q"))
        router.dispatch({
          type: "term-response",
          kind: "dcs",
          payload: ">|Ghostty 1.0",
          sequence: "\x1bP>|Ghostty 1.0\x1b\\",
        })
      else if (sequence.includes("\x1b_G"))
        router.dispatch({
          type: "term-response",
          kind: "apc",
          payload: "Gi=4294967290;EINVAL: expected",
          sequence: "\x1b_Gi=4294967290;EINVAL: expected\x1b\\",
        })
    },
  })
}

test("renders a Mermaid SVG through the actual image pipeline with stable placements", async () => {
  const node = markdown(source)
  const q = queries()
  const mount = mockMountCtx()
  node.mount({ ...mount, input: { ...mount.input, queries: q } })
  const writes: string[] = []
  const ctx = createCtx({
    theme: defaultTheme,
    width: 60,
    transmit: (sequence) => writes.push(sequence),
  })
  try {
    await node.render(ctx)
    expect(node.children.filter((candidate) => candidate instanceof Image)).toHaveLength(1)
    const child = node.children.find((candidate): candidate is Image => candidate instanceof Image)!
    const svg = readFileSync(child.state.src, "utf8")
    expect(svg).toContain("pele-flowchart")
    expect(writes.some((value) => value.includes("\x1b_G"))).toBe(true)
    await node.render({ ...ctx, version: 1 })
    expect(node.children.find((candidate) => candidate instanceof Image)).toBe(child)
    node.state.content = "plain text"
    await node.render({ ...ctx, version: 2 })
    expect(node.children.filter((candidate) => candidate instanceof Image)).toHaveLength(0)
  } finally {
    node.unmount()
  }
})

test("unsupported terminals and disabled images keep ordinary code formatting", async () => {
  const renderer = new MarkdownRenderer()
  const ctx = createCtx({ theme: defaultTheme, width: 60 })
  const out = await renderer.render(source, { ...ctx, images: false })
  expect(out).toContain("Start")
  expect(out).toContain("End")
  expect(out).toContain("\x1b[")
  expect(out).not.toContain("<img id=")
  expect(await renderer.render(source, ctx)).toBe(out)
})

test("invalid Mermaid on a graphics terminal falls back to the code block", async () => {
  const node = markdown("```mermaid\nflowchart LR\nA[Unclosed\n```")
  const mount = mockMountCtx()
  node.mount({ ...mount, input: { ...mount.input, queries: queries() } })
  try {
    const rows = await node.render(createCtx({ theme: defaultTheme, width: 60 }))
    expect(rows.join("\n")).toContain("A[Unclosed")
    expect(node.children.filter((candidate) => candidate instanceof Image)).toHaveLength(0)
  } finally {
    node.unmount()
  }
})
