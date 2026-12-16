import type { Message } from "@zaly/ai"
import type { Node } from "@zaly/tui"
import type { App } from "../src/app/app.ts"
import type { CliContext } from "../src/core/ctx.ts"

import { MemoryStore, Session } from "@zaly/agent/session"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx } from "@zaly/tui"
import { fileUrl } from "@zaly/tui/ansi"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "pathe"
import { expect, test, vi } from "vitest"
import { replay } from "../src/app/replay.ts"
import { switchSession } from "../src/core/session.ts"

test("a cancelled session switch neither resets nor replays the stream and closes the candidate", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zaly-cancel-session-"))
  const reset = vi.fn()
  const append = vi.fn()
  let candidate: Session | undefined
  const selectSession = vi.fn(async (session: Session) => {
    candidate = session
    return false
  })
  const app = {
    agent: { ctx: { switchSession: selectSession } },
    renderer: { stream: { reset, append } },
  } as unknown as CliContext
  try {
    await switchSession(
      {
        dir,
        id: "00000000-0000-7000-8000-000000000001",
        path: join(dir, "session.jsonl"),
        workspace: dir,
      },
      app
    )
    expect(selectSession).toHaveBeenCalledOnce()
    expect(reset).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    await expect(candidate!.add({ role: "user", content: "closed" })).rejects.toThrow(/closed/)
  } finally {
    await candidate?.close()
    await rm(dir, { force: true, recursive: true })
  }
})

test("cancelling checkout never closes the borrowed active session", async () => {
  const session = await Session.load()
  const reset = vi.fn()
  try {
    const first = await session.add({ role: "user", content: "first" })
    const head = await session.add({ role: "user", content: "second" })
    const select = vi.fn(async () => false)
    const app = {
      agent: { session, ctx: { switchSession: select } },
      renderer: { stream: { reset } },
    } as unknown as CliContext
    expect(await switchSession(session, app, { head: first })).toBe(false)
    expect(select).toHaveBeenCalledWith(session, { head: first })
    expect(reset).not.toHaveBeenCalled()
    expect(session.head).toBe(head)
    await expect(session.add({ role: "user", content: "still open" })).resolves.toBeTypeOf("string")
  } finally {
    await session.close()
  }
})

test("host switching cleans up an unadopted candidate when activation fails", async () => {
  const candidate = await Session.load()
  const current = await Session.load()
  const reset = vi.fn()
  const app = {
    agent: {
      session: current,
      ctx: {
        switchSession: vi.fn(async () => {
          throw new Error("activation failed")
        }),
      },
    },
    renderer: { stream: { reset } },
  } as unknown as CliContext
  try {
    await expect(switchSession(candidate, app)).rejects.toThrow("activation failed")
    expect(reset).not.toHaveBeenCalled()
    await expect(candidate.add({ role: "user", content: "closed" })).rejects.toThrow("closed")
  } finally {
    await candidate.close()
    await current.close()
  }
})

test("core switching closes a redirected candidate without touching the renderer", async () => {
  const candidate = await Session.load()
  const adopted = await Session.load()
  await candidate.add({ role: "user", content: "must not replay" })
  const reset = vi.fn()
  const append = vi.fn()
  const agent = {
    session: candidate,
    ctx: {
      switchSession: vi.fn(async () => {
        agent.session = adopted
        return true
      }),
    },
  }
  const app = { agent, renderer: { stream: { reset, append } } } as unknown as CliContext
  try {
    expect(await switchSession(candidate, app)).toBe(true)
    expect(reset).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
    await expect(candidate.add({ role: "user", content: "closed" })).rejects.toThrow("closed")
    await expect(adopted.add({ role: "user", content: "still open" })).resolves.toBeTypeOf("string")
  } finally {
    await candidate.close()
    await adopted.close()
  }
})

test.each([18, 19, 20])("replay preserves edit results with %i later messages", async (later) => {
  const messages: Message[] = [
    {
      id: "edit-call",
      role: "assistant",
      content: [
        { type: "tool-call", id: "edit", name: "edit", params: { path: "file.txt", edits: [] } },
      ],
    },
    {
      id: "edit-result",
      role: "tool",
      content: [
        {
          type: "tool-result",
          id: "edit",
          name: "edit",
          content: [{ type: "text", text: "ok" }],
          isError: false,
          meta: { path: "file.txt", original: "before edit\n", content: "after edit\n" },
        },
      ],
    },
    ...Array.from({ length: later }, (_, i): Message => ({
      id: `user-${i}`,
      role: "user",
      content: i === 0 ? "and comments if needed" : `Later message ${i}`,
    })),
  ]
  const nodes: Node[] = []
  const app = {
    $: { ui: { reasoning: false, collapsedTools: [] } },
    state: { mode: "preview" },
    ctx: { widgets: new WidgetCollection() },
    config: { paths: { cwd: process.cwd() } },
    renderer: {
      running: true,
      terminal: { altScreen: false },
      render: async () => {},
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        waitIdle: async () => {},
      },
    },
  } as unknown as App

  const session = await Session.load({ store: new MemoryStore() })
  for (const message of messages) await session.add(message)
  await replay({ app, session })
  const ctx = await createCtx({ width: 100 })
  const rows = await Promise.all(
    nodes.map(async (node) => {
      const rendered = await node.render(ctx)
      return rendered.join("\n")
    })
  )
  const output = stripAnsi(rows.join("\n"))
  expect(output).toContain("before edit")
  expect(output).toContain("after edit")
  expect(nodes.every((node) => !node.state.sticky)).toBe(true)
})

test("replay renders user-only Bash commands and output outside model context", async () => {
  const session = await Session.load()
  const nodes: Node[] = []
  const app = {
    $: { ui: { reasoning: false, collapsedTools: [] } },
    state: { mode: "preview" },
    ctx: { widgets: new WidgetCollection() },
    config: { paths: { cwd: process.cwd() } },
    renderer: {
      running: true,
      terminal: { altScreen: false },
      render: async () => {},
      stream: {
        append: (create: () => Node) => nodes.push(create()),
        waitIdle: async () => {},
      },
    },
  } as unknown as App

  try {
    const messages: Message[] = [
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            id: "local-bash",
            name: "bash",
            params: { command: "printf local" },
          },
        ],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", id: "local-bash", name: "bash", content: "local output" }],
      },
    ]
    await session.addCustom({ kind: "composer:messages", data: { cwd: process.cwd(), messages } })
    expect(session.messages).toEqual([])

    await replay({ app, session })

    const ctx = await createCtx({ width: 100 })
    const rows = await Promise.all(nodes.map((node) => node.render(ctx)))
    const output = stripAnsi(rows.flat().join("\n"))
    expect(output).toContain("printf local")
    expect(output).toContain("local output")
    expect(session.messages).toEqual([])
  } finally {
    for (const node of nodes) node.unmount()
    await session.close()
  }
})

test("completed tail tools stay sticky and expanded until replay releases them", async () => {
  const session = await Session.load({ store: new MemoryStore() })
  for (let i = 0; i < 25; i++) await session.add({ role: "user", content: `Earlier ${i}` })
  await session.add({
    role: "assistant",
    content: [
      {
        type: "tool-call",
        id: "write",
        name: "write",
        params: { path: "file.txt", content: "finished body\n" },
      },
    ],
  })
  await session.add({
    role: "tool",
    content: [
      {
        type: "tool-result",
        id: "write",
        name: "write",
        content: "ok",
        meta: { path: "file.txt", original: "" },
      },
    ],
  })
  const nodes: Node[] = []
  const frames: { sticky: boolean; output: string }[] = []
  const ctx = await createCtx({ width: 100 })
  const app = {
    $: { ui: { reasoning: false, collapsedTools: [] } },
    state: { mode: "preview" },
    ctx: { widgets: new WidgetCollection() },
    config: { paths: { cwd: process.cwd() } },
    renderer: {
      running: true,
      terminal: { altScreen: false },
      render: async () => {
        for (const node of nodes) {
          const rows = await node.render(ctx)
          const output = stripAnsi(rows.join("\n"))
          if (output.includes('write("file.txt")'))
            frames.push({ sticky: !!node.state.sticky, output })
        }
      },
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        waitIdle: async () => {},
      },
    },
  } as unknown as App
  await replay({ app, session })
  expect(frames.map(({ sticky }) => sticky)).toEqual([true, true, false])
  for (const { output } of frames) expect(output).toContain("finished body")
})

test("replay renders retained state records, not state carried by a compaction checkpoint", async () => {
  const session = await Session.load()
  const rendered = vi.fn()
  const widgets = new WidgetCollection()
  widgets.register({
    type: "session:state",
    kind: "review",
    render: ({ node }) => {
      rendered(node.data.label)
      return String(node.data.label)
    },
  })
  try {
    await session.setState("review", { label: "checkpoint only" })
    const cut = await session.add({ role: "user", content: "old" })
    await session.add({ role: "user", content: "kept" })
    await session.setState("review", { label: "retained state" })
    await session.compact({ to: cut, summary: { role: "system", content: "summary" } })
    const nodes: Node[] = []
    const ctx = await createCtx({ width: 100 })
    const app = {
      $: { ui: { reasoning: false, collapsedTools: [] } },
      state: { mode: "preview" },
      ctx: { widgets },
      config: { paths: { cwd: process.cwd() } },
      renderer: {
        running: true,
        terminal: { altScreen: false },
        render: async () => {
          await Promise.all(nodes.map((node) => node.render(ctx)))
        },
        stream: {
          append: (create: () => Node) => nodes.push(create()),
          waitIdle: async () => {},
        },
      },
    } as unknown as App
    await replay({ app, session })
    expect(rendered).toHaveBeenCalledWith("retained state")
    expect(rendered).not.toHaveBeenCalledWith("checkpoint only")
  } finally {
    await session.close()
  }
})

test.each([false, true])(
  "replay uses historical cwd without synthetic summary nodes (compacted: %s)",
  async (compacted) => {
    const first = resolve("first-project")
    const second = resolve("second-project")
    const session = await Session.load({ store: new MemoryStore() })
    await session.start({ cwd: first })
    if (compacted) await session.add({ role: "user", content: "old" })
    await session.add({ role: "assistant", content: "[first](README.md)" })
    if (compacted) {
      const compact = await session.compact({
        tail: 1,
        summary: { role: "system", content: "summary" },
      })
      expect(session.node(compact)).toBeUndefined()
    }
    await session.update({ cwd: second })
    await session.add({ role: "assistant", content: "[second](README.md)" })
    const nodes: Node[] = []
    const app = {
      $: { ui: { reasoning: false, collapsedTools: [] } },
      state: { mode: "preview" },
      ctx: { widgets: new WidgetCollection() },
      config: { paths: { cwd: resolve("unrelated-project") } },
      renderer: {
        running: true,
        terminal: { altScreen: false },
        render: async () => {},
        stream: {
          append: (create: () => Node) => {
            const node = create()
            nodes.push(node)
            return node
          },
          waitIdle: async () => {},
        },
      },
    } as unknown as App
    await replay({ app, session })
    const ctx = await createCtx({ width: 100 })
    const firstRows = await nodes[0].render(ctx)
    const secondRows = await nodes[1].render(ctx)
    expect(firstRows.join("\n")).toContain(fileUrl("README.md", first))
    expect(secondRows.join("\n")).toContain(fileUrl("README.md", second))
    await session.close()
  }
)
