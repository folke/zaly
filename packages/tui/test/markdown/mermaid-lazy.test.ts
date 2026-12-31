import { spawnSync } from "node:child_process"
import { expect, test } from "vitest"

for (const [name, source, images] of [
  ["ordinary Markdown", "hello **world**", true],
  ["incomplete Mermaid", "```mermaid\nflowchart LR\nA --> B", true],
  ["Mermaid without terminal graphics", "```mermaid\nflowchart LR\nA --> B\n```", true],
  ["Mermaid with images disabled", "```mermaid\nflowchart LR\nA --> B\n```", false],
] as const) {
  test(`${name} does not import Pele, its SVG adapter, or Sharp`, () => {
    const renderer = new URL("../../src/markdown/renderer.ts", import.meta.url).href
    const context = new URL("../../src/core/ctx.ts", import.meta.url).href
    const script = `
      (async () => {
        const { createRequire, registerHooks } = await import("node:module")
        const seen = new Set()
        if (!process.versions.bun) registerHooks({
          load(url, context, next) { seen.add(url); return next(url, context) }
        })
        const { MarkdownRenderer } = await import(${JSON.stringify(renderer)})
        const { createCtx } = await import(${JSON.stringify(context)})
        const out = await new MarkdownRenderer().render(${JSON.stringify(source)}, {
          ...createCtx({ width: 60 }), images: ${images}
        })
        if (process.versions.bun) {
          for (const path of Object.keys(createRequire(${JSON.stringify(renderer)}).cache)) seen.add(path)
        }
        console.log(JSON.stringify({ out, heavy: [...seen].filter(path =>
          /[/\\\\](?:pele|sharp)(?:@|[/\\\\])|[/\\\\]markdown[/\\\\]mermaid(?:-svg)?\\.(?:ts|mjs)$/.test(path)
        ) }))
      })().catch(error => { console.error(error); process.exitCode = 1 })
    `
    const result = spawnSync(process.execPath, ["-e", script], {
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "3", NO_COLOR: undefined, NODE_OPTIONS: undefined },
      timeout: 10_000,
    })
    expect(result.status, result.stderr).toBe(0)
    const output = JSON.parse(result.stdout)
    expect(output.heavy).toEqual([])
    expect(output.out).not.toContain("<img id=")
  })
}
