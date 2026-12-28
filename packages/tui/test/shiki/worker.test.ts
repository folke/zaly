import type { ShikiWorkerMessage, ShikiWorkerRequest } from "@zaly/tui/shiki"

import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { stripVTControlCharacters } from "node:util"
import { expect, test } from "vitest"
import { createWorker } from "../../src/shiki/worker.ts"
import { defaultTheme } from "../../src/themes/registry.ts"

test("highlights in a native worker started from the test runner", async () => {
  const worker = await createWorker<ShikiWorkerRequest, ShikiWorkerMessage>()
  const code = "const answer = 42"
  try {
    const result = await new Promise<Extract<ShikiWorkerMessage, { type: "result" }>>(
      (resolve, reject) => {
        worker.on("error", reject)
        worker.on("message", (message) => {
          if (message.type === "ready") {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin
            worker.postMessage({ id: 1, code, lang: "typescript" })
          } else resolve(message)
        })
      }
    )
    expect(result).toMatchObject({ type: "result", id: 1 })
    expect(result.error).toBeUndefined()
    expect(result.value).not.toBe(code)
    expect(stripVTControlCharacters(result.value)).toBe(code)
  } finally {
    worker.terminate()
  }
})

test("completes highlighting and exits with an idle worker under Node", () => {
  const clientURL = new URL("../../src/shiki/client.ts", import.meta.url).href
  const apiURL = import.meta.resolve("@zaly/tui/shiki")
  const dir = mkdtempSync(join(tmpdir(), "zaly-shiki-node-"))
  try {
    const script = join(dir, "highlight.mjs")
    writeFileSync(
      script,
      `
        import { stripVTControlCharacters } from "node:util"
        import { ShikiWorkerClient } from ${JSON.stringify(clientURL)}
        import { codeToAnsi } from ${JSON.stringify(apiURL)}

        const client = new ShikiWorkerClient({ timeout: 10_000 })
        const result = await client.highlight("const answer = 42", "typescript")
        const theme = { ...${JSON.stringify(defaultTheme)}, shiki: "auto", syntaxString: "#123456" }
        const generated = await codeToAnsi('"hello"', "typescript", { theme })
        const bundled = await codeToAnsi('"hello"', "typescript", { theme: "github-dark" })
        const overridden = await codeToAnsi('"hello"', "typescript", {
          theme: { ...theme, shiki: "github-dark" },
        })
        console.log(JSON.stringify({
          error: result.error,
          plain: stripVTControlCharacters(result.value),
          colored: result.value.includes("\\x1b["),
          generated: generated.includes("38;2;18;52;86"),
          overridden: overridden === bundled,
        }))
      `
    )
    const result = spawnSync("node", [script], {
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "3", NO_COLOR: undefined, NODE_OPTIONS: undefined },
      timeout: 20_000,
    })

    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({
      plain: "const answer = 42",
      colored: true,
      generated: true,
      overridden: true,
    })
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
}, 30_000)
