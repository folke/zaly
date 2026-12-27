import type { SkillTool } from "@zaly/agent"
import type { Message, ResultOf } from "@zaly/ai"
import type {
  ComposerFormatCtx,
  ComposerRenderCtx,
  ComposerSubmitCtx,
} from "../src/app/composer.ts"

import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { fileUrl } from "@zaly/tui/ansi"
import { show } from "@zaly/tui/widgets/show"
import { widget } from "@zaly/tui/widgets/widget"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolve } from "pathe"
import { expect, test, vi } from "vitest"
import { FilesComposer } from "../src/app/composer/files.ts"
import { MessageComposer } from "../src/app/composer/message.ts"
import { assistantMessage } from "../src/app/widgets/assistant.ts"
import { ToolView } from "../src/app/widgets/tool.ts"
import { toolRenderer } from "../src/app/widgets/tools/registry.ts"

const project = resolve("project")

function loadedSkill(path = ""): ResultOf<SkillTool> {
  return {
    content: "loaded",
    meta: { name: "example", path, mtime: 1, desc: "[reference](docs/reference.md)" },
  }
}

test("skill links use the skill file's directory and follow reactive path changes", async () => {
  const first = resolve("skills/first/SKILL.md")
  const second = resolve("skills/second/SKILL.md")
  const view = new ToolView<SkillTool>({
    call: { id: "skill", name: "skill", type: "tool-call", params: { name: "example" } },
    cwd: project,
    result: loadedSkill(first),
  })
  const node = show({
    children: () => widget(toolRenderer<SkillTool>("skill").result)(view.attach()),
    when: true,
  })
  const ctx = await createCtx({ width: 100 })
  const rows = await node.render(ctx)
  expect(rows.join("\n")).toContain(fileUrl("skills/first/docs/reference.md"))
  expect(rows.join("\n")).not.toContain(fileUrl("docs/reference.md", project))
  view.result = loadedSkill(second)
  const updated = await node.render(ctx)
  expect(updated.join("\n")).toContain(fileUrl("skills/second/docs/reference.md"))
  expect(updated.join("\n")).not.toContain(fileUrl("skills/first/docs/reference.md"))
})

test("skill links without a path fall back to the calling project", async () => {
  const view = new ToolView<SkillTool>({
    call: { id: "skill", name: "skill", type: "tool-call", params: { name: "example" } },
    cwd: project,
    result: loadedSkill(),
  })
  const node = show({
    children: () => widget(toolRenderer<SkillTool>("skill").result)(view.attach()),
    when: true,
  })
  const rows = await node.render(await createCtx({ width: 100 }))
  expect(rows.join("\n")).toContain(fileUrl("docs/reference.md", project))
})

test("assistant links use the supplied agent cwd", async () => {
  const node = assistantMessage({ content: "[source](README.md)", cwd: project })
  const rows = await node.render(await createCtx({ width: 100 }))
  expect(rows.join("\n")).toContain(fileUrl("README.md", project))
})

test("formatted file references with spaces stay one link", async () => {
  const { style } = await createCtx()
  const value = String.raw`@40\ questions.md`
  const formatted = await new FilesComposer().format(value, { style } as ComposerFormatCtx)
  expect(stripAnsi(formatted!)).toBe(value)
  expect(formatted).toBe(style.mdLink(value))
})

test("submit resolves escaped file references with spaces and ranges", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-file-ref-"))
  try {
    const path = join(dir, "40 questions.md")
    await writeFile(path, "a\nb\nc\n")
    const useTool = vi.fn(async () => ({ messages: [] }))
    const message: Message<"user"> = { role: "user", content: "" }
    const ctx = {
      agent: { useTool },
      attachments: [],
      cwd: dir,
      extra: [],
      message,
      stop: () => {},
      value: "",
    } as unknown as ComposerSubmitCtx
    await new FilesComposer().submit(`@${path.replaceAll(" ", String.raw`\ `)}:2-3`, ctx)
    expect(useTool).toHaveBeenCalledWith(
      "read",
      { limit: 2, offset: 2, path },
      "File references from the previous user message were read automatically",
      { visible: false }
    )
    expect(message.meta?.fileRefs).toEqual([
      { from: 2, path, ref: `@${path.replaceAll(" ", String.raw`\ `)}:2-3`, to: 3 },
    ])
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})

test("submit keeps backslash path separators", async () => {
  const useTool = vi.fn(async () => ({ messages: [] }))
  const message: Message<"user"> = { role: "user", content: "" }
  const ctx = { agent: { useTool }, extra: [], message } as unknown as ComposerSubmitCtx
  const path = resolve(import.meta.dirname, "file-links.test.ts")
  await new FilesComposer().submit(`@${path.replace("/test/file", String.raw`\test\file`)}`, ctx)
  expect(message.meta?.fileRefs).toMatchObject([{ path }])
})

test("composer file references use the supplied cwd and encode literal filenames", async () => {
  const nodes = await new FilesComposer().render({
    cwd: project,
    message: {
      role: "user",
      content: "",
      meta: { fileRefs: [{ path: "notes #1.md", ref: "@notes" }] },
    },
  } as unknown as ComposerRenderCtx)
  const rows = await nodes[0].render(await createCtx({ width: 100 }))
  expect(rows.join("\n")).toContain(fileUrl("notes #1.md", project))
})

test("local attachment links use file URIs while remote attachment URLs are preserved", async () => {
  const nodes = await new MessageComposer().render({
    cwd: project,
    message: {
      role: "user",
      content: [
        { type: "pdf", mime: "application/pdf", source: { type: "file", path: "notes #1.pdf" } },
        {
          type: "pdf",
          mime: "application/pdf",
          source: { type: "url", url: "https://example.com/file.pdf" },
        },
      ],
    },
  } as ComposerRenderCtx)
  const ctx = await createCtx({ width: 100 })
  const local = await nodes[0].render(ctx)
  const remote = await nodes[1].render(ctx)
  expect(local.join("\n")).toContain(fileUrl("notes #1.pdf", project))
  expect(remote.join("\n")).toContain("\x1b]8;;https://example.com/file.pdf\x1b\\")
})
