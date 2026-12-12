import type { Provider, StreamEvent } from "@zaly/ai"

import { mkdir, writeFile } from "node:fs/promises"
import { join, resolve } from "pathe"
// oxlint-disable-next-line no-restricted-imports -- Recording-only adapter registration has no public export.
import { providerRegistry } from "../../ai/src/providers/registry.ts"

const workspace = ".demo/quickstart"
const root = resolve(process.env.ZALY_ROOT ?? ".demo", "quickstart")
process.env.ZALY_ROOT = root
await mkdir(workspace, { recursive: true })

await writeFile(
  join(workspace, "price.ts"),
  `export function total(price: number, quantity: number) {
  return price + quantity
}
`
)
await writeFile(
  join(workspace, "price.test.ts"),
  `import { expect, test } from "vitest"
import { total } from "./price.ts"

test("total multiplies price by quantity", () => {
  expect(total(12, 3)).toBe(36)
})

test("an empty order costs nothing", () => {
  expect(total(12, 0)).toBe(0)
})
`
)

// Script only the model's choices. The CLI, tools, edits, and tests are real.
const turns: StreamEvent[][] = [
  [
    { delta: "I'll read the implementation and its tests first.", type: "text-delta" },
    {
      id: "read-price",
      name: "read",
      params: { path: ".demo/quickstart/price.ts" },
      type: "tool-call",
    },
    {
      id: "read-tests",
      name: "read",
      params: { path: ".demo/quickstart/price.test.ts" },
      type: "tool-call",
    },
    { finishReason: "tool-calls", type: "finish", usage: { input: 8200, output: 96 } },
  ],
  [
    { delta: "The total adds instead of multiplying. I'll fix that one line.", type: "text-delta" },
    {
      id: "fix-price",
      name: "edit",
      params: {
        edits: [{ newText: "return price * quantity", oldText: "return price + quantity" }],
        path: ".demo/quickstart/price.ts",
      },
      type: "tool-call",
    },
    { finishReason: "tool-calls", type: "finish", usage: { input: 8660, output: 114 } },
  ],
  [
    {
      id: "run-tests",
      name: "bash",
      params: { command: "bun test ./.demo/quickstart/price.test.ts" },
      type: "tool-call",
    },
    { finishReason: "tool-calls", type: "finish", usage: { input: 8940, output: 41 } },
  ],
  [
    {
      delta:
        "Fixed `total()` in **price.ts**: price × quantity.\n\n**Both tests pass**, including the empty-order case.",
      type: "text-delta",
    },
    { finishReason: "stop", type: "finish", usage: { input: 9230, output: 49 } },
  ],
]

let turn = 0
const provider: Provider = {
  id: "demo",
  async *stream({ ctx, opts }) {
    for (const message of ctx.messages) {
      if (message.role !== "tool") continue
      for (const result of message.content) {
        if (result.isError) throw new Error(`Demo tool failed: ${result.name}`)
        if (result.name === "bash") {
          const meta = Array.isArray(result.content)
            ? result.content.find((part) => part.type === "meta" && part.tag === "bash")
            : undefined
          const data = meta?.type === "meta" ? (meta.data as { code?: number }) : undefined
          if (data?.code !== 0) throw new Error("The demo tests did not pass")
        }
      }
    }
    const events = turns.at(turn++)
    if (!events) throw new Error("The quickstart demo has no more scripted responses")
    await new Promise((done) => setTimeout(done, 900))
    for (const event of events) {
      opts.signal?.throwIfAborted()
      if (event.type === "text-delta") {
        for (const word of event.delta.split(/(?<=\s)/)) {
          yield { delta: word, type: "text-delta" }
          await new Promise((done) => setTimeout(done, 45))
        }
      } else {
        if (event.type === "tool-call") await new Promise((done) => setTimeout(done, 300))
        yield event
      }
    }
  },
}
providerRegistry.register("demo", async () => provider)

await mkdir(join(root, "config"), { recursive: true })
await writeFile(
  join(join(root, "config"), "models.json"),
  JSON.stringify({
    openai: {
      api: "demo",
      models: [
        {
          contextSize: 128_000,
          id: "gpt-6",
          maxTokens: 4096,
          name: "Quickstart (scripted)",
          reasoning: true,
          reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }],
        },
      ],
      name: "Scripted demo",
    },
  })
)

const { main } = await import("@zaly/cli/main")
await main(["--new", "--model", "openai/gpt-6", ...process.argv.slice(2)])
