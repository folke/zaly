import type { SkillTool } from "@zaly/agent"
import type { Content, ResultOf } from "@zaly/ai"

import { createCtx, signal } from "@zaly/tui"
import { fileUrl } from "@zaly/tui/ansi"
import { show } from "@zaly/tui/widgets/show"
import { widget } from "@zaly/tui/widgets/widget"
import { resolve } from "pathe"
import { expect, test } from "vitest"
import { annotations } from "../src/app/widgets/annotations.ts"
import { assistantMessage } from "../src/app/widgets/assistant.ts"
import { attachments } from "../src/app/widgets/attachments.ts"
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

test("composer file references use the supplied cwd and encode literal filenames", async () => {
  const node = annotations({
    cwd: project,
    message: {
      role: "user",
      content: "",
      meta: { fileRefs: [{ path: "notes #1.md", ref: "@notes" }] },
    },
  })
  const rows = await node.render(await createCtx({ width: 100 }))
  expect(rows.join("\n")).toContain(fileUrl("notes #1.md", project))
})

test("shared attachments follow tool content updates", async () => {
  const [content, setContent] = signal<Content>([
    { type: "pdf", mime: "application/pdf", source: { type: "file", path: "before.pdf" } },
  ])
  const node = attachments({ content, cwd: project })
  const ctx = await createCtx({ width: 100 })
  const before = await node.render(ctx)
  expect(before.join("\n")).toContain(fileUrl("before.pdf", project))
  setContent([
    { type: "pdf", mime: "application/pdf", source: { type: "file", path: "after.pdf" } },
  ])
  const after = await node.render(ctx)
  expect(after.join("\n")).toContain(fileUrl("after.pdf", project))
  expect(after.join("\n")).not.toContain(fileUrl("before.pdf", project))
})

test("local attachment links use file URIs while remote attachment URLs are preserved", async () => {
  const node = attachments({
    cwd: project,
    content: [
      { type: "pdf", mime: "application/pdf", source: { type: "file", path: "notes #1.pdf" } },
      {
        type: "pdf",
        mime: "application/pdf",
        source: { type: "url", url: "https://example.com/file.pdf" },
      },
    ],
  })
  const ctx = await createCtx({ width: 100 })
  const rows = await node.render(ctx)
  expect(rows.join("\n")).toContain(fileUrl("notes #1.pdf", project))
  expect(rows.join("\n")).toContain("\x1b]8;;https://example.com/file.pdf\x1b\\")
})
