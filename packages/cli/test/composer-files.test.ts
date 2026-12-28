import type { App } from "../src/app/app.ts"

import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"
import { createCtx } from "../../tui/src/core/ctx.ts"
import { fileUrl, hyperlink } from "../../tui/src/style/ansi.ts"
import { filesSource, renderFileRef } from "../../tui/src/widgets/completion/files.ts"
import { doc } from "../../tui/src/widgets/doc.ts"
import { createComposer } from "../src/app/composer.ts"
import { userMessage } from "../src/app/widgets/user.ts"

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "zaly-file-ref-"))
  const send = vi.fn()
  const update = vi.fn()
  const useTool = vi.fn(async () => ({ messages: [] }))
  const app = {
    agent: { send, useTool, waitIdle: vi.fn(async () => {}), model: { canAttach: () => true } },
    state: { startup: { ready: { replay: true, agent: true } } },
    config: { state: { $: { inputHistory: [] }, dir, update, refresh: vi.fn() } },
    renderer: { terminal: { rows: 24 }, stream: { scrollBottom: vi.fn() } },
  } as unknown as App
  const composer = await createComposer(app)
  const input = composer.ui
  return {
    dir,
    composer,
    input,
    send,
    useTool,
    update,
    dispose: () => rm(dir, { recursive: true, force: true }),
  }
}

for (const name of ["40 questions.md", "comma, semicolon; unicode-é.md", "literal:10-20.md"]) {
  test(`selected file reference reads the exact path: ${name}`, async () => {
    const h = await setup()
    try {
      await writeFile(join(h.dir, name), "content")
      const fragment = filesSource({ cwd: h.dir }).insert!({ file: name, text: name }, "")
      if (!fragment || typeof fragment === "string") throw new Error("Expected a fragment")
      h.input.insert("Read ")
      h.input.buffer.insertFragment(fragment)
      await h.composer.submit(h.input.consume())
      expect(h.useTool).toHaveBeenCalledOnce()
      expect(h.useTool).toHaveBeenCalledWith(
        "read",
        { path: join(h.dir, name), offset: undefined, limit: undefined },
        expect.any(String),
        { visible: false }
      )
      const message = h.send.mock.calls[0][0][0]
      expect(message.content).toBe(`Read @${name} `)
      // oxlint-disable-next-line unicorn/prefer-structured-clone -- Verify the saved-session representation.
      const saved = JSON.parse(JSON.stringify(message))
      const ctx = createCtx({ width: 120 })
      const rendered = await doc({
        doc: saved.meta.document,
        renderObject: renderFileRef,
      }).render(ctx)
      expect(rendered.join("\n")).toContain(
        ctx.style.mdLink(hyperlink(fileUrl(join(h.dir, name)), `@${name}`))
      )
      const messageRows = await userMessage({ message: saved, renderObject: renderFileRef }).render(
        ctx
      )
      expect(messageRows.join("\n")).toContain(fileUrl(join(h.dir, name)))
    } finally {
      await h.dispose()
    }
  })
}

test("typed and pasted refs never auto-read or receive metadata", async () => {
  const h = await setup()
  try {
    const path = join(h.dir, "exists.md")
    await writeFile(path, "content")
    h.input.paste(`Read @${path}`)
    await h.composer.submit(h.input.consume())
    expect(h.useTool).not.toHaveBeenCalled()
    expect(h.send.mock.calls[0][0][0].meta?.document).toBeUndefined()
  } finally {
    await h.dispose()
  }
})

test("structured line ranges do not depend on parsing labels", async () => {
  const h = await setup()
  try {
    const path = join(h.dir, "range file.md")
    await writeFile(path, "content")
    h.input.buffer.insertFragment({
      lines: [
        [
          {
            type: "object",
            id: 0,
            data: {
              type: "custom",
              kind: "file-ref",
              text: "chosen lines",
              data: { path, from: 5, to: 2 },
            },
          },
        ],
      ],
    })
    await h.composer.submit(h.input.consume())
    expect(h.useTool).toHaveBeenCalledWith(
      "read",
      { path, offset: 2, limit: 4 },
      expect.any(String),
      { visible: false }
    )
  } finally {
    await h.dispose()
  }
})

test("plain lookalikes and duplicate refs remain distinct in the saved document", async () => {
  const h = await setup()
  try {
    await writeFile(join(h.dir, "same.md"), "content")
    const fragment = filesSource({ cwd: h.dir }).insert!({ file: "same.md", text: "same.md" }, "")
    if (!fragment || typeof fragment === "string") throw new Error("Expected a fragment")
    h.input.insert("@same.md ")
    h.input.buffer.insertFragment(fragment)
    h.input.buffer.insertFragment(fragment)
    await h.composer.submit(h.input.consume())
    expect(h.useTool).toHaveBeenCalledOnce()
    const saved = h.send.mock.calls[0][0][0].meta.document
    expect(
      saved.lines.flat().filter((part: { type: string }) => part.type === "object")
    ).toHaveLength(2)
    const ctx = createCtx({ width: 200 })
    const link = ctx.style.mdLink(hyperlink(fileUrl(join(h.dir, "same.md")), "@same.md"))
    const rows = await doc({ doc: saved, renderObject: renderFileRef }).render(ctx)
    expect(rows.join("\n")).toBe(`@same.md ${link} ${link} `)
  } finally {
    await h.dispose()
  }
})

test("image-only Enter submits and keeps the marker without duplicating image bytes in metadata", async () => {
  const h = await setup()
  try {
    const data = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0u8AAAAASUVORK5CYII=",
      "base64"
    )
    h.input.attach({ type: "image", path: join(h.dir, "image.png"), format: "png", data })
    const sent = new Promise<void>((resolve) => {
      h.send.mockImplementation(() => resolve())
    })
    const persisted = new Promise<void>((resolve) => h.update.mockImplementation(() => resolve()))
    h.input.actions["input.submit"]()
    await Promise.all([sent, persisted])
    expect(h.send).toHaveBeenCalledOnce()
    const message = h.send.mock.calls[0][0][0]
    expect(message.content[0]).toEqual({ type: "text", text: "[Image #1]" })
    expect(message.content[1].type).toBe("image")
    expect(message.meta.document.lines[0][0].data.text).toBe("[Image #1]")
    expect(JSON.stringify(message.meta)).not.toContain(data.toString("base64"))
  } finally {
    await h.dispose()
  }
})
