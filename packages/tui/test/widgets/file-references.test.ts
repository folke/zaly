import type { InputValue } from "../../src/widgets/input.ts"

import { join } from "node:path"
import { expect, test } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { fileUrl, hyperlink } from "../../src/style/ansi.ts"
import { Vim } from "../../src/vim/index.ts"
import { autocomplete } from "../../src/widgets/autocomplete.ts"
import { filesSource, renderFileRef } from "../../src/widgets/completion/files.ts"
import { doc } from "../../src/widgets/doc.ts"
import { input } from "../../src/widgets/input.ts"

const cwd = process.cwd()
const file = "folder with spaces/40 questions, answers; final:10-20.md"
const source = filesSource({ cwd })
const item = { file, text: file }
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
const objects = (value: InputValue) =>
  value.document?.lines.flatMap((line) =>
    line.flatMap((part) => (part.type === "object" ? [part.data] : []))
  ) ?? []
function fragment() {
  const value = source.insert!(item, "")
  if (!value || typeof value === "string") throw new Error("Expected a fragment")
  return value
}

for (const action of ["select.accept", "select.complete"] as const) {
  test(`${action} inserts a custom file reference atomically`, async () => {
    const field = input({ value: "Read @40", renderObject: renderFileRef })
    const completion = autocomplete({
      input: field,
      sources: {
        files: {
          allowSpaces: true,
          complete: () => [{ ...item, score: 1 }],
          insert: source.insert,
          triggers: source.triggers,
        },
      },
    })
    await tick()
    await completion.render(createCtx({ width: 100 }))
    completion.select.actions[action]()
    expect(field.text).toBe(`Read @${file} `)
    expect(field.buffer.text).toBe("Read \uFFFC ")
    field.undo()
    expect(field.text).toBe("Read @40")
    field.redo()
    const value = field.consume()
    expect(value.value).toBe(`Read @${file} `)
    expect(value.attachments).toEqual([])
    expect(objects(value)).toEqual([
      { type: "custom", kind: "file-ref", text: `@${file}`, data: { path: join(cwd, file) } },
    ])
  })
}

test("spaced directories remain editable and can be completed further", async () => {
  const field = input({ value: "@folder" })
  const completion = autocomplete({
    input: field,
    sources: {
      files: {
        allowSpaces: true,
        complete: () =>
          field.buffer.text.endsWith("/")
            ? [{ ...item, score: 1 }]
            : [{ file: "folder with spaces/", text: "folder with spaces/", score: 1 }],
        insert: source.insert,
        triggers: source.triggers,
      },
    },
  })
  await tick()
  await completion.render(createCtx({ width: 100 }))
  completion.select.actions["select.accept"]()
  expect(field.text).toBe("@folder with spaces/")
  expect(field.buffer.objects).toHaveLength(0)
  await tick()
  await completion.render(createCtx({ width: 100 }))
  expect(completion.state.visible).toBe(true)
  completion.select.actions["select.accept"]()
  expect(field.buffer.objects).toHaveLength(1)
})

test("typed and pasted reference text stays plain", () => {
  const field = input({ value: `@${file}` })
  field.paste(" @typed.md")
  expect(field.consume()).toEqual({ value: `@${file} @typed.md`, attachments: [] })
})

test("custom refs survive persisted history while plain strings remain inert", () => {
  const field = input({ value: "Read " })
  field.buffer.insertFragment(fragment())
  field.actions["input.submit"]()
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- Verify JSON persistence.
  const restored = input({ history: JSON.parse(JSON.stringify(field.history)) })
  restored.actions["input.cursorUp"]()
  expect(objects(restored.consume())).toHaveLength(1)
  const plain = input({ history: [`Read @${file}`] })
  plain.actions["input.cursorUp"]()
  expect(plain.consume().document).toBeUndefined()
})

test("external edits preserve only known retained custom objects", async () => {
  const field = input()
  field.buffer.insertFragment(fragment())
  await field.edit((text) => `Edited ${text}`)
  expect(objects(field.consume())).toHaveLength(1)
  field.replace(`@${file}`)
  await field.edit((text) => text)
  expect(field.consume().document).toBeUndefined()
  field.buffer.insertFragment(fragment())
  await field.edit(() => "removed")
  expect(field.consume()).toEqual({ value: "removed", attachments: [] })
})

test("Vim named registers retain custom objects", () => {
  const field = input()
  field.buffer.insertFragment(fragment())
  const controller = new Vim().controller()
  controller.focus?.(field.view)
  for (const name of '0"ayy"ap') {
    const key = {
      name,
      pattern: name,
      text: name,
      alt: false,
      ctrl: false,
      meta: false,
      shift: false,
      stopped: false,
      stop() {
        this.stopped = true
      },
    }
    controller.capture?.(key, field.view)
    if (!key.stopped) controller.key(key, field.view)
  }
  expect(objects(field.consume())).toHaveLength(2)
})

test("image-only submissions and history restore actual attachment objects", () => {
  const field = input()
  const image = {
    type: "image" as const,
    format: "png" as const,
    path: "/clipboard/image.png",
    data: new Uint8Array([1, 2, 3]),
  }
  field.attach(image)
  field.actions["input.submit"]()
  expect(field.history).toHaveLength(1)
  expect(field.history[0]).toMatchObject({ value: "[Image #1]" })
  field.actions["input.cursorUp"]()
  const restored = field.consume()
  expect(restored.attachments).toEqual([image])
  expect(restored.value).toBe("[Image #1]")
  field.buffer.remove()
})

test("history keeps attachment positions while expanding paste objects", () => {
  const field = input({ value: "See " })
  const image = {
    type: "image" as const,
    format: "png" as const,
    path: "/clipboard/image.png",
    data: new Uint8Array([1]),
  }
  field.attach(image)
  field.insert(" and ")
  field.attach({ type: "paste", text: "expanded text" })
  field.insert(".")
  field.actions["input.submit"]()
  field.actions["input.cursorUp"]()
  expect(field.text).toBe("See [Image #1] and expanded text.")
  const restored = field.consume()
  expect(restored.attachments).toEqual([image])
  expect(restored.value).toBe("See [Image #1] and expanded text.")
  field.buffer.remove()
})

test("Input and read-only documents share custom rendering and fallback", async () => {
  const field = input({ value: "@plain.md ", renderObject: renderFileRef })
  field.buffer.insertFragment(fragment())
  field.buffer.insertFragment({
    lines: [[{ type: "object", id: 0, data: { type: "custom", kind: "github", text: "#148" } }]],
  })
  const ctx = createCtx({ width: 200 })
  const expected = ctx.style.mdLink(hyperlink(fileUrl(join(cwd, file)), `@${file}`))
  const inputRows = await field.render(ctx)
  expect(inputRows.join("\n")).toContain(expected)
  const value = field.consume()
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- Simulate a saved session.
  const saved = JSON.parse(JSON.stringify(value.document))
  const rows = await doc({ doc: saved, renderObject: renderFileRef }).render(ctx)
  const rendered = rows.join("\n")
  expect(rendered).toContain(expected)
  expect(rendered).toContain(ctx.style.accent("#148"))
  expect(rendered).not.toContain(ctx.style.mdLink("@plain.md"))
})

test("image markers retain position and paste markers expand in submitted documents", () => {
  const field = input({ value: "See " })
  field.attach({ type: "image", path: "/tmp/image.png", format: "png", data: new Uint8Array([1]) })
  field.insert(" here.")
  field.attach({ type: "paste", text: "one\ntwo" })
  const value = field.consume()
  expect(value.value).toBe("See [Image #1] here.one\ntwo")
  expect(value.attachments).toHaveLength(1)
  expect(objects(value)).toEqual([
    { type: "custom", kind: "attachment", text: "[Image #1]", data: { attachment: 0 } },
  ])
  expect(JSON.stringify(value.document)).not.toContain("image.png")
})
