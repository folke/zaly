import type { Message } from "@zaly/ai"
import type { App } from "../src/app/app.ts"

import { shellQuote } from "@zaly/shared/shell"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { editDraft } from "../src/app/composer/editor.ts"

function setup(editor: string | undefined, env: NodeJS.ProcessEnv = {}, messages: Message[] = []) {
  const notify = vi.fn()
  const withTerminal = vi.fn(async (fn: () => Promise<void>) => fn())
  const app = {
    agent: { messages },
    config: { $: { editor: "project-editor" }, user: { $: { editor } } },
    ctx: { systemEnv: env },
    notify,
    renderer: { withTerminal },
  } as unknown as App
  return { app, notify, withTerminal }
}

test("warns without touching the terminal when no user editor is configured", async () => {
  const { app, notify, withTerminal } = setup(undefined)
  await expect(editDraft(app, "draft")).resolves.toBeUndefined()
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("No editor configured"), {
    level: "warn",
  })
  expect(withTerminal).not.toHaveBeenCalled()
})

test("shows recent visible conversation and imports the full buffer if the marker is removed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-editor-test-"))
  try {
    const path = join(dir, "fake-editor.mjs")
    const saved = join(dir, "original.md")
    const marker =
      "# ------------------------ Anything below this line is for reference only ------------------------"
    await writeFile(
      path,
      `import { readFileSync, writeFileSync } from "node:fs";
const [saved, mode, path] = process.argv.slice(2);
const file = readFileSync(path, "utf8");
writeFileSync(saved, file);
if (mode === "remove") writeFileSync(path, file.replace(${JSON.stringify(marker)}, ""));
else if (mode === "replace") writeFileSync(path, "replacement text\\n");
else writeFileSync(path, file.replace(/^draft/, "edited"));`
    )
    const messages: Message[] = [
      { content: "seventh visible message", role: "user" },
      ...Array.from({ length: 5 }, (_, i): Message => ({
        content:
          i === 4 ? `prior message ${i}\n${marker}\nAfter the quoted marker` : `prior message ${i}`,
        role: "user",
      })),
      { content: "do not show hidden", meta: { visible: false }, role: "user" },
      { content: "do not show system", role: "system" },
      {
        content: [
          { text: "do not show reasoning", type: "reasoning" },
          { text: "```ts\nconst a = 1\n```", type: "text" },
        ],
        role: "assistant",
      },
    ]
    const command = await shellQuote([process.execPath, path, saved, "keep"])
    const editor = setup(command, process.env, messages)
    await expect(editDraft(editor.app, "draft\n")).resolves.toBe("edited")
    const file = await readFile(saved, "utf8")
    expect(file.startsWith(`draft\n\n${marker}\n\n## Assistant`)).toBe(true)
    expect(file).toContain("## Assistant\n\n```ts\nconst a = 1\n```\n\n## User\n\nprior message 4")
    expect(file).toContain(`prior message 4\n\\${marker}\nAfter the quoted marker`)
    expect(file).toContain("prior message 0")
    expect(file).not.toMatch(/seventh visible message|do not show/)

    const oversized = setup(command, process.env, [
      { content: "x".repeat(20_000), role: "assistant" },
    ])
    await expect(editDraft(oversized.app, "draft")).resolves.toBe("edited")
    const capped = await readFile(saved, "utf8")
    expect(capped.split(`${marker}\n\n`)[1]).toHaveLength(12_001)
    expect(capped.endsWith("…\n")).toBe(true)

    await expect(editDraft(editor.app, `draft\n${marker}`)).resolves.toBe(`edited\n${marker}`)
    expect(await readFile(saved, "utf8")).toBe(`draft\n${marker}`)

    const remove = await shellQuote([process.execPath, path, saved, "remove"])
    const withoutMarker = setup(remove, process.env, messages)
    await expect(editDraft(withoutMarker.app, "draft")).resolves.toBe(
      file.replace(marker, "").trimEnd()
    )
    expect(withoutMarker.notify).not.toHaveBeenCalled()

    const replace = await shellQuote([process.execPath, path, saved, "replace"])
    const replacement = setup(replace, process.env, messages)
    await expect(editDraft(replacement.app, "draft")).resolves.toBe("replacement text")
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})

test("loads edits only after a successful editor exit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-editor-test-"))
  try {
    const path = join(dir, "fake editor.mjs")
    await writeFile(
      path,
      `import { appendFileSync } from "node:fs";
const [status, path] = process.argv.slice(2);
appendFileSync(path, " edited  \\n");
process.exit(Number(status));`
    )
    const ok = await shellQuote([process.execPath, path, "0"])
    const fail = await shellQuote([process.execPath, path, "1"])
    const env = { ...process.env, EDITOR: ok, VISUAL: fail }
    const fallback = setup(undefined, env)
    await expect(editDraft(fallback.app, "draft")).resolves.toBe("draft edited")
    expect(fallback.withTerminal).toHaveBeenCalledTimes(1)
    const configured = setup(fail, env)
    await expect(editDraft(configured.app, "draft")).resolves.toBeUndefined()
    expect(configured.notify).toHaveBeenCalledWith(expect.stringContaining("status 1"), {
      level: "warn",
    })
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})
