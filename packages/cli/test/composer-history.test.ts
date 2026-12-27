import type { State } from "@zaly/config"
import type { InputHistoryEntry } from "@zaly/tui/widgets/input"
import type { App } from "../src/app/app.ts"

import { JsonFile } from "@zaly/shared/json"
import { input } from "@zaly/tui/widgets/input"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test, vi } from "vitest"
import { validateState } from "../../config/src/schemas/state.ts"
import { createComposer } from "../src/app/composer.ts"
import { persistHistory } from "../src/app/composer/history.ts"
import { attachmentParts } from "../src/app/composer/message.ts"

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0u8AAAAASUVORK5CYII=",
  "base64"
)

for (const prefix of ["", "See "]) {
  test(`persisted ${prefix ? "mixed" : "image-only"} history restores a real image without inline bytes`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "zaly-history-"))
    dirs.push(dir)
    const original = join(dir, "clipboard.png")
    const field = input({ value: prefix })
    field.attach({
      type: "image",
      format: "png",
      path: original,
      data: png,
      base64: png.toString("base64"),
      url: `data:image/png;base64,${png.toString("base64")}`,
    })
    field.actions["input.submit"]()
    expect(field.history).toHaveLength(1)
    const entry = await persistHistory(field.history[0], dir)
    expect(typeof entry).toBe("object")
    if (typeof entry === "string") throw new Error("Missing document history")
    const object = entry.fragment.lines.flat().find((part) => part.type === "object")!
    expect(object.type).toBe("object")
    if (object.data.type === "custom") throw new Error("Missing attachment")
    expect(object.data.path).not.toBe(original)
    expect(await readFile(object.data.path)).toEqual(png)
    expect(object.data).not.toHaveProperty("data")
    expect(object.data).not.toHaveProperty("base64")
    expect(object.data).not.toHaveProperty("url")
    const serialized = JSON.stringify(entry)
    expect(serialized).not.toContain(png.toString("base64"))
    const saved = JSON.parse(serialized) as InputHistoryEntry
    const restored = input({ history: [saved] })
    restored.actions["input.cursorUp"]()
    const value = restored.consume()
    expect(value.value).toBe(`${prefix}[Image #1]`)
    expect(value.attachments).toHaveLength(1)
    expect(value.attachments[0].data).toBeUndefined()
    const parts = await attachmentParts(value.attachments)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ type: "image", source: { type: "base64" } })
    // Re-submitting a restored image reuses its durable file.
    const again = await persistHistory(entry, dir)
    expect(again).toEqual(entry)
    await rm(object.data.path)
    await expect(attachmentParts(value.attachments)).rejects.toThrow("Could not read attachment")
    field.buffer.remove()
    restored.buffer.remove()
  })
}

test("composer saves image-only history and another chat can restore and resend it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-history-chat-"))
  dirs.push(dir)
  const path = join(dir, "state.json")
  const state = await new JsonFile<State, State>(path, {
    default: {},
    validate: validateState,
  }).refresh()
  const update = vi.spyOn(state, "update")
  const app = {
    agent: { model: { canAttach: () => true }, send: vi.fn(), waitIdle: vi.fn() },
    state: { startup: { ready: { replay: true, agent: true } } },
    config: { state },
    renderer: { terminal: { rows: 24 }, stream: { scrollBottom: vi.fn() } },
  }
  const first = await createComposer(app as unknown as App)
  const field = first.ui
  field.attach({ type: "image", format: "png", path: join(dir, "clipboard.png"), data: png })
  field.actions["input.submit"]()
  expect(update).toHaveBeenCalledOnce()
  await update.mock.results[0].value
  const text = await readFile(path, "utf8")
  expect(text).not.toContain(png.toString("base64"))
  const reloaded = await new JsonFile<State, State>(path, {
    default: {},
    validate: validateState,
  }).refresh()
  const send = vi.fn()
  const second = await createComposer({
    ...app,
    config: { ...app.config, state: reloaded },
    agent: { ...app.agent, send },
  } as unknown as App)
  const next = second.ui
  next.actions["input.cursorUp"]()
  expect(next.text).toBe("[Image #1]")
  await second.submit(next.consume())
  expect(send).toHaveBeenCalledOnce()
  const messages = send.mock.calls[0][0]
  expect(messages[0].content).toContainEqual(expect.objectContaining({ type: "image" }))
  field.unmount()
  next.unmount()
})
