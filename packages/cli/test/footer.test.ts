import type { Agent, AgentContextEvents, AgentEvents, TaskInfo, TasksEvents } from "@zaly/agent"
import type { RoutedKey } from "@zaly/tui"
import type { App, InternalAppState } from "../src/app/app.ts"

import { defaultSettings } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { Emitter } from "@zaly/shared"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx, createStore, onCleanup } from "@zaly/tui"
import { BufferView, TextBuffer } from "@zaly/tui/edit"
import { Vim } from "@zaly/tui/vim"
import { text } from "@zaly/tui/widgets/text"
import { afterEach, expect, test, vi } from "vitest"
import { mockMountCtx } from "../../tui/test/renderer/mock.ts"
import { footer } from "../src/app/widgets/footer.ts"
import { agentState } from "../src/core/agent.ts"

const task = {
  desc: "build",
  durationMs: 1,
  elapsedMs: 1,
  id: "task-1",
  status: "running",
  type: "bash",
} satisfies TaskInfo

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function setup() {
  let running: readonly TaskInfo[] = [task]
  const tasks = Object.assign(new Emitter<TasksEvents>(), { running: () => running })
  const agent = Object.assign(new Emitter<AgentEvents>(), {
    ctx: new Emitter<AgentContextEvents>(),
    tasks,
  })
  const state = createStore<InternalAppState>({
    busy: false,
    view: "preview",
    views: structuredClone(defaultSettings.ui.views),
    footer: structuredClone(defaultSettings.ui.footer),
    cwd: process.cwd(),
    header: structuredClone(defaultSettings.ui.header),
    working: false,
    scroll: { below: 0, offset: 0, total: 0 },
    startup: { ready: {} },
    status: "ready",
  })
  agentState(agent as unknown as Agent, state)
  const widgets = new WidgetCollection()
  const config = new Emitter<{ refresh: { config: typeof defaultSettings } }>()
  const line = footer({ ctx: { $: defaultSettings, config, widgets }, state } as unknown as App)
  line.mount(mockMountCtx("ui"))
  cleanups.push(() => line.unmount())
  const ctx = await createCtx({ width: 120 })
  return {
    agent,
    line,
    widgets,
    output: async () => {
      const rows = await line.render(ctx)
      return stripAnsi(rows.join("\n"))
    },
    setRunning: (value: readonly TaskInfo[]) => (running = value),
    state,
    tasks,
  }
}

test.each([
  ["zaly tasks", "zaly 1 task"],
  ["zaly * tasks", "zaly · 1 task"],
  ["zaly * * tasks", "zaly · 1 task"],
  ["* * zaly * tasks * *", "zaly · 1 task"],
  ["* * *", ""],
])("footer group %j resolves wildcard boundaries without empty groups", async (spec, expected) => {
  const { output, state } = await setup()
  state.footer = { left: [spec], right: [] }
  const rendered = await output()
  expect(rendered.trim()).toBe(expected)
})

test("branch updates are reactive and disappear when unavailable", async () => {
  const { output, state } = await setup()
  state.gitBranch = "feature/one"
  expect(await output()).toContain("feature/one")
  state.gitBranch = "feature/two"
  expect(await output()).toContain("feature/two")
  expect(await output()).not.toContain("feature/one")
  state.gitBranch = undefined
  expect(await output()).not.toContain("feature/two")
})

test("ready shows the task count alone; paused keeps its label without becoming busy", async () => {
  const { agent, output, setRunning, state, tasks } = await setup()
  expect(await output()).toContain("zaly · 1 task ·")
  await agent.emit("status", { status: "paused" })
  expect(await output()).toContain("paused · 1 task")
  expect(state.status).toBe("paused")
  expect(state.busy).toBe(false)

  setRunning([])
  const done = {
    desc: task.desc,
    durationMs: 1,
    elapsedMs: 1,
    id: task.id,
    result: { content: "ok", isError: false },
    status: "done",
    type: task.type,
  } as const
  await tasks.emit("task-done", { result: done.result, task: done })
  expect(await output()).toMatch(/· paused ·/)
  expect(await output()).not.toContain("task")
})

test("task count stays separate from streaming status and clears at the end of a tool round", async () => {
  const { agent, output, setRunning, tasks } = await setup()
  const pending = { ...task, id: "task-2", status: "pending", waitingFor: task.id } as const
  setRunning([task, pending])
  await tasks.emit("task-added", { task: pending })
  await agent.emit("status", { status: "streaming" })
  expect(await output()).toContain("streaming · 2 tasks")

  setRunning([task])
  await tasks.emit("task-removed", { task: pending })
  expect(await output()).toContain("streaming · 1 task")

  setRunning([])
  await agent.emit("step-end", { outcome: "tool-calls", step: 1 })
  expect(await output()).toContain("streaming")
  expect(await output()).not.toContain("task")
})

test("wildcards add plugin widgets in order, excluding explicit names on either side", async () => {
  const { output, state, widgets } = await setup()
  state.footer = { left: ["zaly * *"], right: ["second"] }
  widgets.register({ type: "footer", kind: "first", render: () => "FIRST" })
  widgets.register({ type: "footer", kind: "second", render: () => "SECOND" })
  widgets.register({ type: "footer", kind: "third", render: () => "THIRD" })
  const rendered = await output()
  expect(rendered).toContain("zaly · THIRD · FIRST")
  expect(rendered.match(/SECOND/g)).toHaveLength(1)
  expect(rendered.indexOf("SECOND")).toBeGreaterThan(rendered.indexOf("THIRD"))
})

test("overrides replace only their group and disposal restores the previous factory", async () => {
  const { output, widgets } = await setup()
  const stable = vi.fn(() => text("STABLE"))
  const cleaned = vi.fn()
  const original = vi.fn(() => {
    onCleanup(cleaned)
    return text("ORIGINAL")
  })
  widgets.register({ type: "footer", kind: "stable", widget: stable })
  const removeOriginal = widgets.register({ type: "footer", kind: "probe", widget: original })
  expect(await output()).toContain("ORIGINAL · STABLE")
  const removeOverride = widgets.register({
    type: "footer",
    kind: "probe",
    render: () => "OVERRIDE",
  })
  expect(await output()).toContain("OVERRIDE · STABLE")
  expect(await output()).not.toContain("ORIGINAL")
  expect(cleaned).toHaveBeenCalledOnce()
  expect(stable).toHaveBeenCalledOnce()
  removeOverride()
  expect(await output()).toContain("ORIGINAL · STABLE")
  expect(original).toHaveBeenCalledTimes(2)
  removeOverride()
  expect(original).toHaveBeenCalledTimes(2)
  removeOriginal()
  expect(await output()).not.toContain("ORIGINAL")
  expect(cleaned).toHaveBeenCalledTimes(2)
  expect(stable).toHaveBeenCalledOnce()
})

test("a registered builtin override is not duplicated by the wildcard", async () => {
  const { output, widgets } = await setup()
  const remove = widgets.register({ type: "footer", kind: "zaly", render: () => "CUSTOM-BRAND" })
  const rendered = await output()
  expect(rendered.match(/CUSTOM-BRAND/g)).toHaveLength(1)
  remove()
  expect(await output()).toContain("zaly")
  expect(await output()).not.toContain("CUSTOM-BRAND")
})

test("separator overrides decorate groups without becoming wildcard items", async () => {
  const { output, state, widgets } = await setup()
  state.footer = { left: ["zaly", "*"], right: [] }
  widgets.register({ kind: "probe", type: "footer", render: () => "PLUGIN" })
  const remove = widgets.register({ kind: "sep", type: "footer", render: () => "|" })
  const overridden = await output()
  expect(overridden.trim()).toBe("zaly | PLUGIN")
  remove()
  const restored = await output()
  expect(restored.trim()).toBe("zaly · PLUGIN")
})

test("unrelated registrations do not resolve the footer and unmount removes its subscription", async () => {
  const { line, output, widgets } = await setup()
  const list = vi.spyOn(widgets, "list")
  await output()
  widgets.register({ type: "message", kind: "probe", render: () => "message" })
  expect(list).not.toHaveBeenCalled()
  widgets.register({ type: "footer", kind: "probe", render: () => "footer" })
  expect(list).toHaveBeenCalledWith("footer")
  line.unmount()
  list.mockClear()
  widgets.register({ type: "footer", kind: "after-unmount", render: () => "unused" })
  expect(list).not.toHaveBeenCalled()
})

test("Vim badge uses pending operator descriptions with a fallback", async () => {
  const { output, state } = await setup()
  const vim = new Vim({ opt: { initialmode: "normal" } })
  vim.map("q", () => ({ operator() {} }), { desc: "Uppercase" })
  vim.map("Q", () => ({ operator() {} }))
  const view = new BufferView(new TextBuffer("one two"))
  const controller = vim.controller()
  controller.focus!(view)
  state.vim = vim
  state.footer = { left: ["vim"], right: [] }
  const badge = async () => {
    const rendered = await output()
    return rendered.trim()
  }
  const send = (pattern: string) =>
    controller.capture!(
      {
        pattern,
        text: pattern.length === 1 ? pattern : undefined,
        stop() {},
      } as RoutedKey,
      view
    )
  expect(await badge()).toBe("NORMAL")
  send("d")
  expect(await badge()).toBe("DELETE")
  send("esc")
  send("q")
  expect(await badge()).toBe("UPPERCASE")
  send("esc")
  send("Q")
  expect(await badge()).toBe("OPERATOR")
  view.remove()
})
