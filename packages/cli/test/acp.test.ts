import type { Node } from "@zaly/tui"
import type { ArgsDef } from "citty"
import type { AcpRequestPermissionParams } from "../src/acp/types.ts"
import type { App } from "../src/app/app.ts"
import type { AppState } from "../src/types.ts"

import { defaultSettings } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx, createStore } from "@zaly/tui"
import { parseArgs } from "citty"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test, vi } from "vitest"
import { mockMountCtx } from "../../tui/test/renderer/mock.ts"
import { AcpBackend, acpAgentState, findAcpModel } from "../src/acp/backend.ts"
import { AcpRpcError } from "../src/acp/client.ts"
import { AcpTokenUsage, mapToolCallUpdate, messagesToAcpPrompt } from "../src/acp/mapper.ts"
import {
  AcpMcpServer,
  buildAgyHostPromptHint,
  buildAgyMcpPromptHint,
  buildAgySystemPromptAppend,
  resolveAcpBridgeTools,
} from "../src/acp/mcp-server.ts"
import {
  listAvailableAcpAgents,
  resolveAcpAgent,
  resolveClaudeAcpCommand,
  splitCommand,
} from "../src/acp/presets.ts"
import {
  isQuotaErrorText,
  isQuotaRpcError,
  rexRestoreStatePath,
  supportsQuotaResumeAgent,
} from "../src/acp/state-file.ts"
import { appActions } from "../src/app/actions.ts"
import { allowAcp } from "../src/app/permissions.ts"
import { attachStream } from "../src/app/stream.ts"
import { footer } from "../src/app/widgets/footer.ts"
import { mainCommand } from "../src/cli.ts"
import { CliContext } from "../src/core/ctx.ts"
import { shouldResumeLatest } from "../src/core/session.ts"

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
  vi.restoreAllMocks()
})

test("splitCommand parses quoted and escaped arguments", () => {
  expect(splitCommand("agy acp --stdio")).toEqual(["agy", "acp", "--stdio"])
  expect(splitCommand("npx -y \"@scope/acp agent\" --flag='a b'")).toEqual([
    "npx",
    "-y",
    "@scope/acp agent",
    "--flag=a b",
  ])
  expect(() => splitCommand('agy "unterminated')).toThrow(/Unterminated quote/)
})

test("findAcpModel resolves exact ids/names and family aliases like fable", () => {
  const models = [
    { description: "Opus", id: "default", name: "Default (recommended)" },
    { id: "opus", name: "Opus 5.5" },
    { id: "claude-fable-5-2[1m]", name: "Fable 5.2" },
    { id: "sonnet", name: "Sonnet 5.5" },
  ]
  expect(findAcpModel(models, "opus")?.id).toBe("opus")
  expect(findAcpModel(models, "Fable 5.2")?.id).toBe("claude-fable-5-2[1m]")
  expect(findAcpModel(models, "fable")?.id).toBe("claude-fable-5-2[1m]")
  expect(findAcpModel(models, "Fable")?.id).toBe("claude-fable-5-2[1m]")
  expect(findAcpModel(models, "claude-fable-5-2")?.id).toBe("claude-fable-5-2[1m]")
  expect(findAcpModel(models, "default")?.id).toBe("default")
  expect(findAcpModel(models, "recommended")).toBeUndefined()
  expect(findAcpModel(models, "gpt")).toBeUndefined()
})

test("resolveAcpAgent resolves built-in presets, custom config, and --agent-cmd", () => {
  expect(resolveAcpAgent({ agent: "agy" })).toEqual({
    command: ["agy", "acp", "--stdio"],
    env: undefined,
    id: "agy",
    label: "agy",
  })
  expect(resolveAcpAgent({ agent: "opencode" })?.command).toEqual(["opencode", "acp"])
  expect(
    resolveAcpAgent({
      agent: "claude",
      configured: {
        claude: {
          command: ["npx", "-y", "claude-agent-acp"],
          env: { FOO: "bar" },
          label: "claude-code",
        },
      },
    })
  ).toEqual({
    command: ["npx", "-y", "claude-agent-acp"],
    env: { FOO: "bar" },
    id: "claude",
    label: "claude-code",
  })
  expect(resolveAcpAgent({ agentCmd: "my-acp --stdio" })).toEqual({
    command: ["my-acp", "--stdio"],
    id: "my-acp",
    label: "my-acp",
  })
  expect(() => resolveAcpAgent({ agent: "nonexistent" })).toThrow(/Unknown ACP agent/)
})

test("mapToolCallUpdate maps ACP edit diffs, execute commands, and read calls for Zaly renderers", () => {
  const editStart = mapToolCallUpdate({
    kind: "edit",
    locations: [{ path: "/tmp/app.ts" }],
    name: "edit_file",
    rawInput: { Path: "/tmp/app.ts", Replacement: "world", Target: "hello" },
    sessionUpdate: "tool_call",
    status: "in_progress",
    toolCallId: "t1",
  })
  expect(editStart.tracked.call.name).toBe("edit")
  expect(editStart.tracked.call.params).toEqual({ path: "/tmp/app.ts" })
  expect(editStart.result).toBeUndefined()

  const editDone = mapToolCallUpdate(
    {
      content: [{ newText: "world\n", oldText: "hello\n", path: "/tmp/app.ts", type: "diff" }],
      kind: "edit",
      name: "edit_file",
      sessionUpdate: "tool_call_update",
      status: "completed",
      toolCallId: "t1",
    },
    editStart.tracked
  )
  expect(editDone.tracked.call.name).toBe("edit")
  expect(editDone.result).toEqual({
    content: "Edited",
    meta: { content: "world\n", original: "hello\n", path: "/tmp/app.ts" },
  })

  const execDone = mapToolCallUpdate({
    content: [{ content: { text: "ok\n", type: "text" }, type: "content" }],
    kind: "execute",
    name: "run_command",
    rawInput: { CommandLine: "echo ok", toolSummary: "Say ok" },
    rawOutput: { exit_code: 0, output: "ok\n" },
    sessionUpdate: "tool_call_update",
    status: "completed",
    toolCallId: "t2",
  })
  expect(execDone.tracked.call.name).toBe("bash")
  expect(execDone.tracked.call.params).toEqual({ command: "echo ok", description: "Say ok" })
  expect(execDone.result).toEqual({ content: "ok\n" })

  const execFailed = mapToolCallUpdate({
    kind: "execute",
    name: "run_command",
    rawInput: { CommandLine: "false" },
    rawOutput: { exit_code: 1, output: "boom" },
    sessionUpdate: "tool_call_update",
    status: "failed",
    toolCallId: "t3",
  })
  expect(execFailed.result?.isError).toBe(true)
  expect(execFailed.result?.error?.code).toBe("TOOL_ERROR")
  expect(execFailed.result?.error?.message).toBe("boom")
})

test("AcpTokenUsage tracks live context fill separately from cumulative prompt usage", () => {
  const usage = new AcpTokenUsage()
  usage.setContextUsed(16_789)
  expect(usage.contextSize).toBe(16_789)
  expect(usage.input).toBe(0)

  usage.addPromptUsage({
    cachedReadTokens: 14_021,
    inputTokens: 19_122,
    outputTokens: 337,
    thoughtTokens: 244,
  })
  expect(usage.contextSize).toBe(16_789)
  expect(usage.input).toBe(19_122)
  expect(usage.output).toBe(337)
  expect(usage.cacheRead).toBe(14_021)
  expect(usage.reasoning).toBe(244)
})

test("messagesToAcpPrompt converts text and base64 images", () => {
  const blocks = messagesToAcpPrompt([
    {
      content: [
        { text: "inspect", type: "text" },
        { mime: "image/png", source: { data: "AAAA", type: "base64" }, type: "image" },
      ],
      role: "user",
    },
  ])
  expect(blocks).toEqual([
    { text: "inspect", type: "text" },
    { data: "AAAA", mimeType: "image/png", type: "image" },
  ])
})

test("allowAcp maps ACP permission options into Zaly picker and returns selected or cancelled", async () => {
  const req: AcpRequestPermissionParams = {
    options: [
      { kind: "allow_once", name: "Allow once", optionId: "allow-1" },
      { kind: "reject_once", name: "Deny", optionId: "deny-1" },
    ],
    sessionId: "s1",
    toolCall: {
      kind: "execute",
      rawInput: { CommandLine: "rm -rf /tmp/foo" },
      title: "Run rm -rf /tmp/foo",
      toolCallId: "c1",
    },
  }

  const pickApprove = vi.fn(async (opts: { items: { optionId: string }[] }) => opts.items[0])
  const approved = await allowAcp(req, { pick: pickApprove } as unknown as App)
  expect(approved).toEqual({ outcome: { optionId: "allow-1", outcome: "selected" } })

  const pickCancel = vi.fn(async () => undefined)
  const cancelled = await allowAcp(req, { pick: pickCancel } as unknown as App)
  expect(cancelled).toEqual({ outcome: { outcome: "cancelled" } })
})

test("AcpBackend end-to-end over real stdio subprocess drives AgentStream, diffs, permissions, cancel, config, and session replay", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-test-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const fakeServer = join(dir, "fake-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
let currentModel = "gemini-4-neon"
let currentLevel = "high"
let currentMode = "default"
let pendingPerm = null
let pendingPromptId = null
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
const configOptions = () => [
  { id: "model", name: "Model", category: "model", currentValue: currentModel, options: [
    { value: "gemini-4-neon", name: "Gemini 4 Neon" },
    { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
  ]},
  { id: "thought_level", name: "Thinking", category: "thought_level", currentValue: currentLevel, options: [
    { value: "low", name: "Low" },
    { value: "high", name: "High" },
  ]},
  { id: "mode", name: "Mode", category: "mode", currentValue: currentMode, options: [
    { value: "default", name: "Default" },
    { value: "plan", name: "Plan" },
  ]},
]

rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.id && !msg.method && pendingPerm && msg.id === pendingPerm.id) {
    const res = msg.result
    const chosen = res?.outcome?.outcome === "selected" ? res.outcome.optionId : "cancelled"
    const promptId = pendingPerm.promptId
    pendingPerm = null
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: {
      sessionUpdate: "tool_call_update", toolCallId: "tc-edit", kind: "edit", name: "edit_file", status: "completed",
      content: [{ type: "diff", path: "demo.ts", oldText: "const a = 1\\n", newText: "const a = 2\\n" }]
    }}})
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Updated via " + chosen }
    }}})
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: {
      sessionUpdate: "usage_update", used: 12000, size: 100000
    }}})
    send({ jsonrpc: "2.0", id: promptId, result: {
      stopReason: "end_turn",
      usage: { inputTokens: 12000, outputTokens: 250, cachedReadTokens: 8000 }
    }})
    return
  }

  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: {
      protocolVersion: 1,
      agentInfo: { name: "Fake ACP", version: "1.0.0" },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true },
        sessionCapabilities: { list: {}, load: {}, close: {} }
      }
    }})
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-1", configOptions: configOptions() } })
  } else if (msg.method === "session/set_config_option") {
    if (msg.params.configId === "model") currentModel = msg.params.value
    if (msg.params.configId === "thought_level") currentLevel = msg.params.value
    if (msg.params.configId === "mode") currentMode = msg.params.value
    send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } })
  } else if (msg.method === "session/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessions: [
      { sessionId: "sess-old", title: "Previous chat", updatedAt: "2026-12-08T10:00:00Z" }
    ]}})
  } else if (msg.method === "session/load") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: {
      sessionUpdate: "user_message_chunk", content: { type: "text", text: "old question" }
    }}})
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old answer" }
    }}})
    send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } })
  } else if (msg.method === "session/prompt") {
    const text = msg.params.prompt.map((p) => p.text ?? "").join("")
    if (text === "HANG") {
      pendingPromptId = msg.id
      return
    }
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: {
      sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking carefully" }
    }}})
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: {
      sessionUpdate: "tool_call", toolCallId: "tc-edit", kind: "edit", name: "edit_file",
      status: "in_progress", locations: [{ path: "demo.ts" }], rawInput: { Path: "demo.ts" }
    }}})
    pendingPerm = { id: 9001, promptId: msg.id }
    send({ jsonrpc: "2.0", id: 9001, method: "session/request_permission", params: {
      sessionId: "sess-1",
      toolCall: { toolCallId: "tc-edit", title: "Edit demo.ts", kind: "edit", locations: [{ path: "demo.ts" }] },
      options: [
        { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject_once", name: "Deny", kind: "reject_once" }
      ]
    }})
  } else if (msg.method === "session/cancel") {
    if (pendingPromptId !== null) {
      const id = pendingPromptId
      pendingPromptId = null
      send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } })
    }
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  const permissionSeen: AcpRequestPermissionParams[] = []
  const backend = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "fake", label: "agy" },
    cwd: dir,
    onPermission: async (req) => {
      permissionSeen.push(req)
      return { outcome: { optionId: req.options[0].optionId, outcome: "selected" } }
    },
  })
  cleanups.push(() => backend.dispose())

  const nodes: Node[] = []
  const state = createStore<AppState>(
    {
      busy: false,
      cwd: dir,
      footer: structuredClone(defaultSettings.ui.footer),
      loading: false,
      scroll: { below: 0, offset: 0, total: 0 },
      status: "ready",
    },
    { equals: { usage: false } }
  )
  acpAgentState(backend, state)

  const widgets = new WidgetCollection()
  const line = footer(state, widgets)
  line.mount(mockMountCtx("ui"))
  cleanups.push(() => {
    line.unmount()
  })

  const app = {
    $: { ui: { collapsedTools: [], reasoning: true } },
    acp: backend,
    ctx: { widgets },
    renderer: {
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        reset: () => {
          nodes.length = 0
        },
      },
    },
  } as unknown as App

  const stream = attachStream(app)
  cleanups.push(() => stream.reset())

  await backend.start()
  expect(backend.sessionId).toBe("sess-1")
  expect(backend.supportsImage).toBe(true)
  expect(state.agentName).toBe("agy")
  expect(state.model?.id).toBe("gemini-4-neon")
  expect(state.reasoning).toBe("high")

  // 1. Prompt with thought + tool diff + permission approval + usage update
  backend.send({ content: "edit demo.ts", role: "user" })
  await backend.waitIdle()

  expect(permissionSeen).toHaveLength(1)
  expect(permissionSeen[0].toolCall?.title).toBe("Edit demo.ts")

  const ctx = await createCtx({ width: 120 })
  const streamRows = await Promise.all(nodes.map((node) => node.render(ctx)))
  const renderedStream = stripAnsi(streamRows.flat().join("\n"))
  expect(renderedStream).toContain("edit demo.ts")
  expect(renderedStream).toContain("thinking carefully")
  expect(renderedStream).toContain("const a = 1")
  expect(renderedStream).toContain("const a = 2")
  expect(renderedStream).toContain("Updated via allow_once")

  // 2. Switch model, reasoning, and mode and verify footer reflects all of them
  await backend.setModel("claude-opus-5-5")
  await backend.setReasoning("low")
  await backend.setMode("plan")

  const footerRows = await line.render(ctx)
  const renderedFooter = stripAnsi(footerRows.join("\n"))
  expect(renderedFooter).toContain("zaly/agy (plan)")
  expect(renderedFooter).toContain("ctx 12K (12%)")
  expect(renderedFooter).toContain("↑12K ↓250 ⚡8K")
  expect(renderedFooter).toContain("claude-opus-5-5")
  expect(renderedFooter).toContain("∴ low")

  // 3. Cancellation (Esc -> stop -> session/cancel)
  backend.send({ content: "HANG", role: "user" })
  await new Promise((r) => setTimeout(r, 30))
  backend.stop()
  await backend.waitIdle()
  expect(backend.lastStop?.kind).toBe("aborted")

  // 4. Session list & load replay
  const sessions = await backend.listSessions()
  expect(sessions).toHaveLength(1)
  await backend.loadSession("sess-old")
  const replayRows = await Promise.all(nodes.map((node) => node.render(ctx)))
  const replayed = stripAnsi(replayRows.flat().join("\n"))
  expect(replayed).toContain("old question")
  expect(replayed).toContain("old answer")
})

test("AcpBackend writes live PID state file, marks quotaStuck on RESOURCE_EXHAUSTED, applies initial mode, and cleans up on dispose", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-state-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const statePath = join(dir, "live.json")
  const fakeServer = join(dir, "quota-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
let currentMode = "default"
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
const configOptions = () => [
  { id: "model", name: "Model", category: "model", currentValue: "gemini-4-neon", options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }] },
  { id: "thought_level", name: "Thinking", category: "thought_level", currentValue: "high", options: [{ value: "high", name: "High" }] },
  { id: "mode", name: "Mode", category: "mode", currentValue: currentMode, options: [{ value: "default", name: "Default" }, { value: "auto", name: "Auto" }] },
]
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-quota-1", configOptions: configOptions() } })
  } else if (msg.method === "session/set_config_option") {
    if (msg.params.configId === "mode") currentMode = msg.params.value
    send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } })
  } else if (msg.method === "session/prompt") {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "RESOURCE_EXHAUSTED (code 429): Individual quota reached." } })
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  const backend = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    env: { ...process.env, REX_BLOCK: "block:test-123" },
    mode: "auto",
    stateFile: statePath,
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend.dispose())

  await backend.start()
  expect(backend.currentModeId).toBe("auto")
  expect(existsSync(statePath)).toBe(true)

  const initial = JSON.parse(readFileSync(statePath, "utf8"))
  expect(initial.agent).toBe("agy")
  expect(initial.sessionId).toBe("sess-quota-1")
  expect(initial.mode).toBe("auto")
  expect(initial.rexBlock).toBe("block:test-123")
  expect(initial.quotaStuck).toBe(false)

  backend.send({ content: "trigger quota", role: "user" })
  await backend.waitIdle()
  expect(backend.quotaStuck).toBe(true)
  expect(isQuotaErrorText(backend.quotaError)).toBe(true)

  const stuck = JSON.parse(readFileSync(statePath, "utf8"))
  expect(stuck.quotaStuck).toBe(true)
  expect(stuck.quotaError).toContain("Individual quota reached")

  await backend.dispose()
  expect(existsSync(statePath)).toBe(false)
})

test("AcpBackend does not mark quotaStuck when a normal reply merely mentions quota error text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-no-false-quota-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const fakeServer = join(dir, "reply-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-normal-1" } })
  } else if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "sess-normal-1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Explaining RESOURCE_EXHAUSTED and Individual quota reached." },
        },
      },
    })
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } })
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  for (const agentId of ["agy", "claude"] as const) {
    const statePath = join(dir, `${agentId}.json`)
    const backend = new AcpBackend({
      agent: { command: [process.execPath, fakeServer], id: agentId, label: agentId },
      cwd: dir,
      env: { ...process.env, REX_BLOCK: "block:test-normal" },
      stateFile: statePath,
      triggerQuotaResume: false,
    })
    cleanups.push(() => backend.dispose())

    await backend.start()
    backend.send({ content: "explain quota errors", role: "user" })
    await backend.waitIdle()

    expect(backend.quotaStuck).toBe(false)
    expect(backend.quotaError).toBeUndefined()
    const live = JSON.parse(readFileSync(statePath, "utf8"))
    expect(live.quotaStuck).toBe(false)
    expect(live.quotaError).toBeUndefined()
  }
})

test("AcpBackend marks quotaStuck on claude structured rate_limit RPC error and preserves error.data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-claude-quota-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const statePath = join(dir, "claude-live.json")
  const fakeServer = join(dir, "claude-quota-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
let count = 0
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-claude-1" } })
  } else if (msg.method === "session/prompt") {
    count += 1
    if (count === 1) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32603,
          message: "Internal error",
          data: { errorKind: "rate_limit", rateLimit: { status: "rejected", resetsAt: 1800000000 } },
        },
      })
    } else {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: "network timeout", data: { errorKind: "server_error" } },
      })
    }
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  const backend = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "claude", label: "claude" },
    cwd: dir,
    env: { ...process.env, REX_BLOCK: "block:test-claude" },
    stateFile: statePath,
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend.dispose())

  await backend.start()
  backend.send({ content: "first prompt", role: "user" })
  await backend.waitIdle()

  expect(backend.quotaStuck).toBe(true)
  const rpcError = backend.lastStop?.error
  expect(rpcError).toBeInstanceOf(AcpRpcError)
  expect((rpcError as AcpRpcError).data).toEqual({
    errorKind: "rate_limit",
    rateLimit: { resetsAt: 1_800_000_000, status: "rejected" },
  })
  const stuck = JSON.parse(readFileSync(statePath, "utf8"))
  expect(stuck.agent).toBe("claude")
  expect(stuck.quotaStuck).toBe(true)

  backend.send({ content: "second prompt (non-quota error)", role: "user" })
  await backend.waitIdle()
  expect(backend.quotaStuck).toBe(false)
  expect(isQuotaRpcError(backend.lastStop?.error)).toBe(false)
  expect(isQuotaRpcError(new Error("You've hit your limit · resets 3pm"))).toBe(true)
  expect(supportsQuotaResumeAgent("agy")).toBe(true)
  expect(supportsQuotaResumeAgent("claude")).toBe(true)
  expect(supportsQuotaResumeAgent("opencode")).toBe(false)
})

test("CliContext respects config.agent default and allows --agent local override", async () => {
  const ctxDefault = new CliContext({})
  cleanups.push(() => ctxDefault.cleanup())
  await ctxDefault.loadConfig()
  // Inject a config-level default agent without touching user's real config file
  const prev = ctxDefault.config.$.agent
  ctxDefault.config.$.agent = "agy"
  try {
    expect(ctxDefault.isAcp).toBe(true)
    expect(ctxDefault.effectiveAgent).toBe("agy")
  } finally {
    ctxDefault.config.$.agent = prev
  }

  const ctxLocal = new CliContext({ agent: "local" })
  cleanups.push(() => ctxLocal.cleanup())
  await ctxLocal.loadConfig()
  ctxLocal.config.$.agent = "agy"
  expect(ctxLocal.isAcp).toBe(false)
  expect(ctxLocal.effectiveAgent).toBeUndefined()

  const ctxLocalFlag = new CliContext({ local: true })
  cleanups.push(() => ctxLocalFlag.cleanup())
  await ctxLocalFlag.loadConfig()
  ctxLocalFlag.config.$.agent = "agy"
  expect(ctxLocalFlag.isAcp).toBe(false)
  expect(ctxLocalFlag.effectiveAgent).toBeUndefined()

  const ctxToolsOff = new CliContext({ agentTools: false })
  cleanups.push(() => ctxToolsOff.cleanup())
  await ctxToolsOff.loadConfig()
  ctxToolsOff.config.$.agentTools = true
  expect(ctxToolsOff.effectiveAgentTools).toEqual([])

  const ctxToolsOn = new CliContext({ agentTools: true })
  cleanups.push(() => ctxToolsOn.cleanup())
  await ctxToolsOn.loadConfig()
  ctxToolsOn.config.$.agentTools = false
  expect(ctxToolsOn.effectiveAgentTools).toEqual(["grep", "find", "fetch"])
})

test("resolveAcpBridgeTools and buildAgyMcpPromptHint keep deterministic canonical ordering", () => {
  expect(resolveAcpBridgeTools(undefined)).toEqual([])
  expect(resolveAcpBridgeTools(false)).toEqual([])
  expect(resolveAcpBridgeTools(true)).toEqual(["grep", "find", "fetch"])
  expect(resolveAcpBridgeTools(["fetch", "unknown", "grep", "fetch"])).toEqual(["grep", "fetch"])

  expect(buildAgyMcpPromptHint([])).toBeUndefined()
  const hint = buildAgyMcpPromptHint(["grep", "find", "fetch"])
  expect(hint).toContain('ServerName="zaly"')
  expect(hint).toContain("`grep`")
  expect(hint).toContain("`find`")
  expect(hint).toContain("`fetch`")
  expect(buildAgyMcpPromptHint(["fetch"])).not.toContain("`grep`")
})

test("AcpMcpServer enforces auth and executes real grep, find, and fetch tools over HTTP", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-mcp-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  writeFileSync(join(dir, "alpha.ts"), "export const magicToken = 'ZALY_GREP_HIT_42'\n")
  writeFileSync(join(dir, "notes.md"), "# Notes\n")

  // Local test target server for fetch (HTML->Markdown and JSON jsonpath)
  const target = createServer((req, res) => {
    if (req.url === "/page") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(
        "<html><head><title>Demo</title></head><body><h1>Hello Zaly</h1><p>Static doc</p></body></html>"
      )
      return
    }
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ items: [{ name: "first" }, { name: "second" }] }))
  })
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", () => resolve()))
  cleanups.push(() => new Promise<void>((resolve) => target.close(() => resolve())))
  const targetAddr = target.address()
  const targetPort = typeof targetAddr === "object" && targetAddr ? targetAddr.port : 0

  const mcp = new AcpMcpServer({
    cwd: dir,
    sessionDir: join(dir, "mcp-logs"),
    tools: ["grep", "find", "fetch"],
  })
  await mcp.start()
  cleanups.push(() => mcp.close())

  const cfg = mcp.acpConfig()
  expect(cfg.name).toBe("zaly")
  expect(cfg.type).toBe("http")
  expect(cfg.headers).toHaveLength(1)

  // Unauthenticated request is rejected
  const unauth = await fetch(cfg.url, {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  })
  expect(unauth.status).toBe(401)

  const authHeaders = {
    [cfg.headers[0].name]: cfg.headers[0].value,
    "Content-Type": "application/json",
  }
  const rpc = async (id: number, method: string, params?: unknown) => {
    const res = await fetch(cfg.url, {
      body: JSON.stringify({ id, jsonrpc: "2.0", method, params }),
      headers: authHeaders,
      method: "POST",
    })
    expect(res.status).toBe(200)
    return (await res.json()) as { result: Record<string, unknown> }
  }

  const discoverRes = await rpc(1, "server/discover")
  expect(discoverRes.result).toEqual({})
  const initRes = await rpc(2, "initialize", { protocolVersion: "2025-03-26" })
  expect(initRes.result.serverInfo).toMatchObject({ name: "zaly" })

  const listRes = await rpc(3, "tools/list")
  const toolNames = (listRes.result.tools as { name: string }[]).map((t) => t.name)
  expect(toolNames).toEqual(["grep", "find", "fetch"])

  const grepRes = await rpc(4, "tools/call", {
    arguments: { pattern: "ZALY_GREP_HIT_42" },
    name: "grep",
  })
  expect(grepRes.result.isError).toBeUndefined()
  expect(JSON.stringify(grepRes.result.content)).toContain("alpha.ts")
  expect(JSON.stringify(grepRes.result.content)).toContain("ZALY_GREP_HIT_42")

  const findRes = await rpc(5, "tools/call", {
    arguments: { glob: "*.md" },
    name: "find",
  })
  expect(JSON.stringify(findRes.result.content)).toContain("notes.md")

  const htmlRes = await rpc(6, "tools/call", {
    arguments: { url: `http://127.0.0.1:${targetPort}/page` },
    name: "fetch",
  })
  const htmlText = (htmlRes.result.content as { text?: string }[])
    .map((c) => c.text ?? "")
    .join("\n")
  expect(htmlText).toContain("Hello Zaly")
  expect(htmlText).toContain("Static doc")

  const jsonRes = await rpc(7, "tools/call", {
    arguments: { jsonpath: "$.items[*].name", url: `http://127.0.0.1:${targetPort}/api` },
    name: "fetch",
  })
  const jsonText = (jsonRes.result.content as { text?: string }[])
    .map((c) => c.text ?? "")
    .join("\n")
  expect(jsonText).toContain('"first"')
  expect(jsonText).toContain('"second"')

  const badRes = await rpc(8, "tools/call", { arguments: {}, name: "bash" })
  expect(badRes.result.isError).toBe(true)
})

test("AcpBackend toggles Zaly MCP tools live without replaying duplicate history and keeps host hint only when off", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-toggle-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const statePath = join(dir, "live.json")
  const logPath = join(dir, "rpc-log.jsonl")
  const fakeServer = join(dir, "toggle-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { appendFileSync } from "node:fs"
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "session/new" || msg.method === "session/load") {
    appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ method: msg.method, params: msg.params }) + "\\n")
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-toggle-1" } })
  } else if (msg.method === "session/load") {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "REPLAYED_CHUNK" }
    }}})
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  const backend = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    stateFile: statePath,
    tools: ["grep", "find", "fetch"],
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend.dispose())

  const state = createStore<AppState>(
    {
      busy: false,
      cwd: dir,
      footer: structuredClone(defaultSettings.ui.footer),
      loading: false,
      scroll: { below: 0, offset: 0, total: 0 },
      status: "ready",
    },
    { equals: { usage: false } }
  )
  acpAgentState(backend, state)

  const streamEvents: unknown[] = []
  backend.on("stream-event", (e) => streamEvents.push(e))

  const widgets = new WidgetCollection()
  const line = footer(state, widgets)
  line.mount(mockMountCtx("ui"))
  cleanups.push(() => {
    line.unmount()
  })

  await backend.start()
  const ctx = await createCtx({ width: 120 })
  const rowsOn = await line.render(ctx)
  expect(stripAnsi(rowsOn.join("\n"))).toContain("zaly/agy+tools")
  expect(JSON.parse(readFileSync(statePath, "utf8")).agentTools).toEqual(["grep", "find", "fetch"])

  // Toggle OFF live -> pure standard agy, no duplicate replay
  const changedOff = await backend.setBridgeTools(false)
  expect(changedOff).toBe(true)
  expect(streamEvents).toHaveLength(0)
  expect(backend.bridgeTools).toEqual([])
  const rowsOff = await line.render(ctx)
  const renderedOff = stripAnsi(rowsOff.join("\n"))
  expect(renderedOff).toContain("zaly/agy")
  expect(renderedOff).not.toContain("+tools")
  expect(JSON.parse(readFileSync(statePath, "utf8")).agentTools).toEqual([])

  // Toggle back ON live
  const changedOn = await backend.setBridgeTools(["fetch"])
  expect(changedOn).toBe(true)
  expect(backend.bridgeTools).toEqual(["fetch"])

  const records = readFileSync(logPath, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> })
  expect(records).toHaveLength(3)
  expect(records[0].method).toBe("session/new")
  expect((records[0].params.mcpServers as unknown[]).length).toBe(1)
  expect(records[0].params._meta).toBeDefined()

  expect(records[1].method).toBe("session/load")
  expect(records[1].params.mcpServers).toEqual([])
  expect(records[1].params._meta).toEqual({
    antigravity: { systemPrompt: { append: buildAgySystemPromptAppend() } },
  })
  expect(JSON.stringify(records[1].params._meta)).not.toContain('ServerName="zaly"')

  expect(records[2].method).toBe("session/load")
  expect((records[2].params.mcpServers as unknown[]).length).toBe(1)
  expect(JSON.stringify(records[2].params._meta)).toContain("`fetch`")
  expect(JSON.stringify(records[2].params._meta)).not.toContain("`grep`")
})

test("AcpBackend dispatches follow-up prompts immediately for agy while background tasks hold the previous prompt open", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-concurrent-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const fakeServer = join(dir, "concurrent-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
let firstPromptId = null
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "agy" } } })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-concurrent-1" } })
  } else if (msg.method === "session/prompt") {
    const text = msg.params.prompt.map((p) => p.text ?? "").join("")
    if (text === "start timer") {
      firstPromptId = msg.id
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-concurrent-1", update: {
        sessionUpdate: "tool_call", toolCallId: "tc-bg", kind: "execute", name: "run_command",
        status: "in_progress", rawInput: { CommandLine: "sleep 10", toolSummary: "Background timer" }
      }}})
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-concurrent-1", update: {
        sessionUpdate: "agent_message_chunk", content: { type: "text", text: "FIRST_REPLY" }
      }}})
      // Keep firstPromptId open until a follow-up prompt arrives (mirrors agy acp background task behavior)
      return
    }
    if (text === "follow up") {
      // Handoff: close first prompt immediately, keep background tool alive, then answer follow-up
      if (firstPromptId !== null) {
        send({ jsonrpc: "2.0", id: firstPromptId, result: {
          stopReason: "end_turn",
          usage: { inputTokens: 100, outputTokens: 20 }
        }})
        firstPromptId = null
      }
      setTimeout(() => {
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-concurrent-1", update: {
          sessionUpdate: "tool_call_update", toolCallId: "tc-bg", kind: "execute", name: "run_command",
          status: "completed", rawOutput: { exit_code: 0, output: "BG_DONE" }
        }}})
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-concurrent-1", update: {
          sessionUpdate: "agent_message_chunk", content: { type: "text", text: "SECOND_REPLY" }
        }}})
        send({ jsonrpc: "2.0", id: msg.id, result: {
          stopReason: "end_turn",
          usage: { inputTokens: 50, outputTokens: 15 }
        }})
      }, 25)
    }
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  const backend = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend.dispose())

  const nodes: Node[] = []
  const widgets = new WidgetCollection()
  const app = {
    $: { ui: { collapsedTools: [], reasoning: true } },
    acp: backend,
    ctx: { widgets },
    renderer: {
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        reset: () => {
          nodes.length = 0
        },
      },
    },
  } as unknown as App

  const stream = attachStream(app)
  cleanups.push(() => stream.reset())

  const statusHistory: string[] = []
  backend.on("status", ({ status }) => statusHistory.push(status))

  await backend.start()
  expect(backend.supportsConcurrentPrompt).toBe(true)

  backend.send({ content: "start timer", role: "user" })
  const ctx = await createCtx({ width: 120 })
  // Wait for first reply chunk to arrive while first prompt is still open
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    const rows = await Promise.all(nodes.map((n) => n.render(ctx)))
    if (stripAnsi(rows.flat().join("\n")).includes("FIRST_REPLY")) break
    await new Promise((r) => setTimeout(r, 10))
  }
  expect(backend.status).toBe("streaming")

  // Send follow-up while first prompt has not resolved yet
  backend.send({ content: "follow up", role: "user" })
  await backend.waitIdle()

  expect(backend.status).toBe("idle")
  // Must stay busy across the first prompt handoff and only go idle once at the end
  expect(statusHistory.filter((s) => s === "idle")).toHaveLength(1)
  expect(backend.usage.input).toBe(50)
  expect(backend.usage.output).toBe(15)
  expect(backend.usage.total.input).toBe(150)
  expect(backend.usage.total.output).toBe(35)

  const finalRows = await Promise.all(nodes.map((n) => n.render(ctx)))
  const rendered = stripAnsi(finalRows.flat().join("\n"))
  expect(rendered).toContain("FIRST_REPLY")
  expect(rendered).toContain("follow up")
  expect(rendered).toContain("BG_DONE")
  expect(rendered).toContain("SECOND_REPLY")
  // First assistant reply must stay before the follow-up user message (no sticky inversion)
  expect(rendered.indexOf("FIRST_REPLY")).toBeLessThan(rendered.indexOf("follow up"))
  expect(rendered.indexOf("follow up")).toBeLessThan(rendered.indexOf("SECOND_REPLY"))
  // No lingering sticky/pending widgets after completion
  for (const node of nodes) {
    expect(node.state.sticky).toBe(false)
  }
})

test("AcpBackend stop clears queued pending messages so sticky spinners never linger in AgentStream", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-cancel-queue-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const sentPrompts: string[] = []
  const fakeServer = join(dir, "serial-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
let pendingPromptId = null
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "Serial Agent" } } })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-serial-1" } })
  } else if (msg.method === "session/prompt") {
    pendingPromptId = msg.id
  } else if (msg.method === "session/cancel") {
    if (pendingPromptId !== null) {
      const id = pendingPromptId
      pendingPromptId = null
      send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } })
    }
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  const backend = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "serial", label: "serial" },
    cwd: dir,
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend.dispose())
  backend.on("message", ({ message }) => {
    if (typeof message.content === "string") sentPrompts.push(message.content)
  })

  const nodes: Node[] = []
  const widgets = new WidgetCollection()
  const app = {
    $: { ui: { collapsedTools: [], reasoning: true } },
    acp: backend,
    ctx: { widgets },
    renderer: {
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        reset: () => {
          nodes.length = 0
        },
      },
    },
  } as unknown as App

  const stream = attachStream(app)
  cleanups.push(() => stream.reset())

  await backend.start()
  expect(backend.supportsConcurrentPrompt).toBe(false)

  backend.send({ content: "first hanging", role: "user" })
  backend.send({ content: "queued second", role: "user" })
  backend.send({ content: "queued third", role: "user" })

  const ctx = await createCtx({ width: 120 })
  await Promise.all(nodes.map((n) => n.render(ctx)))
  // Queued messages start sticky/pending before cancellation
  expect(nodes).toHaveLength(3)
  expect(nodes[1].state.sticky).toBe(true)
  expect(nodes[2].state.sticky).toBe(true)

  backend.stop()
  await backend.waitIdle()

  expect(sentPrompts).toEqual(["first hanging"])
  const rows = await Promise.all(nodes.map((n) => n.render(ctx)))
  const rendered = stripAnsi(rows.flat().join("\n"))
  expect(rendered).toContain("queued second [cancelled]")
  expect(rendered).toContain("queued third [cancelled]")
  for (const node of nodes) {
    expect(node.state.sticky).toBe(false)
  }
})

test("AcpBackend resumeLatest filters session/list by cwd, sorts by updatedAt, restores title, and falls back cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-autoresume-"))
  const otherDir = mkdtempSync(join(tmpdir(), "zaly-acp-other-"))
  const emptyDir = mkdtempSync(join(tmpdir(), "zaly-acp-empty-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  cleanups.push(() => rmSync(otherDir, { force: true, recursive: true }))
  cleanups.push(() => rmSync(emptyDir, { force: true, recursive: true }))

  const fakeServer = join(dir, "resume-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
let nextNew = 1
const targetDir = ${JSON.stringify(dir)}
const otherDir = ${JSON.stringify(otherDir)}
rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "Resume ACP", version: "1.0.0" },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { list: {}, load: {}, close: {} },
        },
      },
    })
  } else if (msg.method === "session/list") {
    // Deliberately mimic agy: ignore params.cwd and return unsorted cross-workspace sessions
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessions: [
          { sessionId: "sess-other-newest", cwd: otherDir, title: "Other Workspace", updatedAt: "2026-12-09T12:00:00Z" },
          { sessionId: "sess-dir-older", cwd: targetDir, title: "Older Thread", updatedAt: "2026-12-08T10:00:00Z" },
          { sessionId: "sess-dir-newest", cwd: targetDir + "/", title: "Latest Thread", updatedAt: "2026-12-09T09:30:00Z" },
        ],
      },
    })
  } else if (msg.method === "session/load") {
    if (process.env.FAIL_LOAD === "1") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "partial garbage" } },
        },
      })
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "corrupted session" } })
      return
    }
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "hello again" } },
      },
    })
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "welcome back" } },
      },
    })
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-new-" + (nextNew++) } })
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  // 1. resumeLatest picks newest matching cwd, replays history, emits step-end, and keeps title
  const resumed = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    resumeLatest: true,
    triggerQuotaResume: false,
  })
  cleanups.push(() => resumed.dispose())

  const nodes: Node[] = []
  let stepEnds = 0
  resumed.on("step-end", () => {
    stepEnds += 1
  })
  const widgets = new WidgetCollection()
  const app = {
    $: { ui: { collapsedTools: [], reasoning: true } },
    acp: resumed,
    ctx: { widgets },
    renderer: {
      stream: {
        append: (create: () => Node) => {
          const node = create()
          nodes.push(node)
          return node
        },
        reset: () => {
          nodes.length = 0
        },
      },
    },
  } as unknown as App
  const stream = attachStream(app)
  cleanups.push(() => stream.reset())

  await resumed.start()
  expect(resumed.sessionId).toBe("sess-dir-newest")
  expect(resumed.sessionTitle).toBe("Latest Thread")
  expect(stepEnds).toBe(1)

  const list = await resumed.listSessions()
  expect(list.map((s) => s.sessionId)).toEqual(["sess-dir-newest", "sess-dir-older"])

  const ctx = await createCtx({ width: 120 })
  const rows = await Promise.all(nodes.map((n) => n.render(ctx)))
  const rendered = stripAnsi(rows.flat().join("\n"))
  expect(rendered).toContain("hello again")
  expect(rendered).toContain("welcome back")

  // 2. resumeLatest=false (default) starts a fresh session even when workspace sessions exist
  const fresh = await AcpBackend.connect({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    resumeLatest: false,
    triggerQuotaResume: false,
  })
  cleanups.push(() => fresh.dispose())
  expect(fresh.sessionId).toBe("sess-new-1")

  // 3. Workspace with no matching sessions creates a new session instead of picking another cwd
  const emptyWs = await AcpBackend.connect({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: emptyDir,
    resumeLatest: true,
    triggerQuotaResume: false,
  })
  cleanups.push(() => emptyWs.dispose())
  expect(emptyWs.sessionId).toBe("sess-new-1")

  // 4. Auto-resume failure resets any partial replay and falls back to session/new
  const fallback = new AcpBackend({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    env: { ...process.env, FAIL_LOAD: "1" },
    resumeLatest: true,
    triggerQuotaResume: false,
  })
  cleanups.push(() => fallback.dispose())
  let resets = 0
  fallback.on("session-reset", () => {
    resets += 1
  })
  await fallback.start()
  expect(fallback.sessionId).toBe("sess-new-1")
  expect(fallback.sessionTitle).toBeUndefined()
  expect(resets).toBe(1)
})

test("startup session defaults to fresh and only resumes latest with --resume/-r", () => {
  const cmd = mainCommand()
  const argsDef = cmd.args as ArgsDef

  expect(shouldResumeLatest(parseArgs([], argsDef))).toBe(false)
  expect(shouldResumeLatest(parseArgs(["--resume"], argsDef))).toBe(true)
  expect(shouldResumeLatest(parseArgs(["-r"], argsDef))).toBe(true)
  expect(shouldResumeLatest(parseArgs(["--resume", "--new"], argsDef))).toBe(false)
  expect(shouldResumeLatest(parseArgs(["--resume", "--session", "sess-1"], argsDef))).toBe(false)
})

test("resolveAcpAgent includes built-in claude preset backed by bundled claude-agent-acp", () => {
  const claudeCmd = resolveClaudeAcpCommand()
  expect(claudeCmd.length).toBeGreaterThanOrEqual(2)
  expect(claudeCmd.at(-1)).toMatch(/claude-agent-acp[/\\]dist[/\\]index\.js$/)

  const resolved = resolveAcpAgent({ agent: "claude", env: { CLAUDE_CONFIG_DIR: "/tmp/c" } })
  expect(resolved?.id).toBe("claude")
  expect(resolved?.label).toBe("claude")
  expect(resolved?.command.at(-1)).toMatch(/claude-agent-acp[/\\]dist[/\\]index\.js$/)

  const agents = listAvailableAcpAgents({
    codex: { command: ["codex-acp"], label: "codex" },
  })
  expect(agents.map((a) => a.id)).toEqual(["agy", "claude", "opencode", "codex"])
})

test("mapToolCallUpdate preserves incremental params, caches prior diffs, and strips single fences for claude-agent-acp", () => {
  // 1) Bash: incremental args followed by empty completion update + console fence
  const bash1 = mapToolCallUpdate({
    kind: "execute",
    name: "Bash",
    rawInput: {},
    sessionUpdate: "tool_call",
    status: "pending",
    title: "Terminal",
    toolCallId: "b1",
  })
  const bash2 = mapToolCallUpdate(
    {
      rawInput: { command: "echo hi", description: "Say hi" },
      sessionUpdate: "tool_call_update",
      title: "echo hi",
      toolCallId: "b1",
    },
    bash1.tracked
  )
  const bash3 = mapToolCallUpdate(
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "b1",
    },
    bash2.tracked
  )
  const bashDone = mapToolCallUpdate(
    {
      content: [{ content: { text: "```console\nhi\n```", type: "text" }, type: "content" }],
      rawOutput: "hi",
      sessionUpdate: "tool_call_update",
      status: "completed",
      toolCallId: "b1",
    },
    bash3.tracked
  )
  expect(bashDone.tracked.call.params).toEqual({ command: "echo hi", description: "Say hi" })
  expect(bashDone.result).toEqual({ content: "hi" })

  // 2) Write/Edit: diff arrives before completion; completion omits content & rawInput
  const write1 = mapToolCallUpdate({
    kind: "edit",
    name: "Write",
    rawInput: {},
    sessionUpdate: "tool_call",
    status: "pending",
    title: "Preparing file…",
    toolCallId: "w1",
  })
  const write2 = mapToolCallUpdate(
    {
      // oxlint-disable-next-line unicorn/no-null -- claude-agent-acp emits null oldText for new files
      content: [{ newText: "hello", oldText: null, path: "/tmp/demo.txt", type: "diff" }],
      locations: [{ path: "/tmp/demo.txt" }],
      rawInput: { content: "hello", file_path: "/tmp/demo.txt" },
      sessionUpdate: "tool_call_update",
      toolCallId: "w1",
    },
    write1.tracked
  )
  const writeDone = mapToolCallUpdate(
    {
      rawOutput: "File created",
      sessionUpdate: "tool_call_update",
      status: "completed",
      toolCallId: "w1",
    },
    write2.tracked
  )
  expect(writeDone.tracked.call.params).toEqual({ path: "/tmp/demo.txt" })
  expect(writeDone.result).toEqual({
    content: "File created",
    meta: { content: "hello", original: "", path: "/tmp/demo.txt" },
  })

  // 3) Read: path preserved across empty completion update & code fence unwrapped
  const read1 = mapToolCallUpdate({
    kind: "read",
    name: "Read",
    rawInput: { file_path: "/tmp/a.ts", limit: 5 },
    sessionUpdate: "tool_call",
    status: "pending",
    toolCallId: "r1",
  })
  const readDone = mapToolCallUpdate(
    {
      content: [{ content: { text: "```\n1\tconst x = 1\n```", type: "text" }, type: "content" }],
      sessionUpdate: "tool_call_update",
      status: "completed",
      toolCallId: "r1",
    },
    read1.tracked
  )
  expect(readDone.tracked.call.params).toEqual({ limit: 5, path: "/tmp/a.ts" })
  expect(readDone.result).toEqual({
    content: "1\tconst x = 1",
    meta: { full: false, kind: "read", limit: 5, path: "/tmp/a.ts" },
  })
})

test("/agent live-switches ACP backends (e.g. agy -> claude) and preserves config on failure", async () => {
  const update = vi.fn(async () => {})
  const notify = vi.fn()
  const switchAcpAgent = vi.fn(async () => ({ currentModelId: "fable" }))
  const app = {
    acp: {
      agent: { command: ["agy", "acp", "--stdio"], id: "agy", label: "agy" },
      bridgeTools: ["grep", "find", "fetch"],
      setBridgeTools: vi.fn(async () => true),
    },
    ctx: {
      $: { agentTools: true, agents: undefined },
      config: { update },
    },
    notify,
    pick: vi.fn(),
    renderer: { terminal: { mouse: false } },
    state: { busy: false },
    switchAcpAgent,
    withLoading: async <T>(fn: () => Promise<T>) => fn(),
  } as unknown as App

  const actions = appActions({ app })
  const switchAction = actions["agent.switch"]
  if (typeof switchAction === "function" || !switchAction.fn) {
    throw new Error("expected agent.switch action")
  }

  await switchAction.fn({ args: { target: "claude" } } as never)
  expect(switchAcpAgent).toHaveBeenCalledWith("claude", { agentTools: undefined })
  expect(update).toHaveBeenCalledWith({ agent: "claude" }, "user")
  expect(notify).toHaveBeenCalledWith(
    expect.stringContaining("claude (Claude Code)"),
    expect.objectContaining({ level: "info" })
  )

  // Failure must not overwrite user config
  update.mockClear()
  notify.mockClear()
  switchAcpAgent.mockRejectedValueOnce(new Error("spawn failed"))
  await switchAction.fn({ args: { target: "opencode" } } as never)
  expect(update).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledWith(
    expect.stringContaining("spawn failed"),
    expect.objectContaining({ level: "error" })
  )
})

test("/agent switches between local and ACP only when idle, and persists successful changes", async () => {
  const update = vi.fn(async () => {})
  const switchToLocal = vi.fn(async () => {})
  const switchAcpAgent = vi.fn(async () => ({}))
  const state = { busy: false, tasks: [] as string[] }
  const target = {
    acp: undefined as undefined | { agent: { id: string }; bridgeTools: string[] },
    ctx: { $: {}, config: { update } },
    notify: vi.fn(),
    renderer: { terminal: { mouse: false } },
    state,
    switchAcpAgent,
    switchToLocal,
    withLoading: async <T>(fn: () => Promise<T>) => fn(),
  }
  const action = appActions({ app: target as unknown as App })["agent.switch"]
  if (typeof action === "function" || !action.fn) throw new Error("missing action")
  const run = (id: string) => action.fn!({ args: { target: id } } as never)
  state.tasks.push("running")
  await run("claude")
  expect(switchAcpAgent).not.toHaveBeenCalled()
  state.tasks = []
  await run("claude")
  expect(switchAcpAgent).toHaveBeenCalledWith("claude", { agentTools: undefined })
  expect(update).toHaveBeenCalledWith({ agent: "claude" }, "user")
  update.mockClear()
  target.acp = { agent: { id: "claude" }, bridgeTools: [] }
  state.busy = true
  await run("local")
  expect(switchToLocal).not.toHaveBeenCalled()
  state.busy = false
  switchToLocal.mockRejectedValueOnce(new Error("init failed"))
  await run("local")
  expect(update).not.toHaveBeenCalled()
  await run("local")
  expect(switchToLocal).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenCalledWith({ agent: "local" }, "user")
})

test("AcpBackend advertises form elicitation when handled, routes ask_question roundtrips, populates answer summary, and aborts on stop", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-elicit-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))

  const fakeServer = join(dir, "fake-elicit-acp.mjs")
  writeFileSync(
    fakeServer,
    `
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
let initCaps = null
let pendingPrompt = null

rl.on("line", (line) => {
  const msg = JSON.parse(line)
  if (msg.id && !msg.method && pendingPrompt && msg.id === pendingPrompt.elicitId) {
    const { promptId, toolCallId } = pendingPrompt
    pendingPrompt = null
    if (msg.error) {
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-e", update: {
        sessionUpdate: "agent_message_chunk", content: { type: "text", text: "FALLBACK_ERROR:" + msg.error.code }
      }}})
      send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } })
      return
    }
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-e", update: {
      sessionUpdate: "tool_call_update", toolCallId, name: "ask_question", status: "completed", kind: "other",
      rawInput: { questions: [{ question: "色", options: ["赤", "青"], is_multi_select: false }] }
    }}})
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-e", update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ANSWER=" + JSON.stringify(msg.result) + " CAPS=" + JSON.stringify(initCaps?.elicitation ?? null) }
    }}})
    send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } })
    return
  }

  if (msg.method === "initialize") {
    initCaps = msg.params?.clientCapabilities
    send({ jsonrpc: "2.0", id: msg.id, result: {
      protocolVersion: 1,
      agentInfo: { name: "Fake Elicit ACP", version: "1.0.0" },
      agentCapabilities: {}
    }})
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-e" } })
  } else if (msg.method === "session/cancel") {
    if (pendingPrompt) {
      const promptId = pendingPrompt.promptId
      pendingPrompt = null
      send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "cancelled" } })
    }
  } else if (msg.method === "session/prompt") {
    const text = msg.params?.prompt?.[0]?.text ?? ""
    const toolCallId = text.includes("abort") ? "tc-abort" : "tc-ask"
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-e", update: {
      sessionUpdate: "tool_call", toolCallId, name: "ask_question", status: "in_progress", kind: "other",
      rawInput: { questions: [{ question: "色", options: ["赤", "青"], is_multi_select: false }] }
    }}})
    const elicitId = "elicit-" + msg.id
    pendingPrompt = { elicitId, promptId: msg.id, toolCallId }
    send({ jsonrpc: "2.0", id: elicitId, method: "elicitation/create", params: {
      sessionId: "sess-e",
      toolCallId,
      mode: "form",
      message: "The agent has a question.",
      requestedSchema: {
        type: "object",
        properties: {
          q1: { type: "string", title: "色", oneOf: [{ const: "1", title: "赤" }, { const: "2", title: "青" }] },
          q1_other: { type: "string", title: "Other" }
        }
      }
    }})
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`,
    "utf8"
  )

  // 1) With onElicitation: advertises elicitation.form, roundtrips answer, enriches empty tool result
  const toolCalls: { name: string; params: unknown }[] = []
  const toolResults: { content: unknown }[] = []
  let abortSeen = false
  let waitAbortResolve: (() => void) | undefined

  const backend = await AcpBackend.connect({
    agent: { command: [process.execPath, fakeServer], id: "fake-elicit", label: "fake-elicit" },
    cwd: dir,
    onElicitation: async (req, signal) => {
      if (req.toolCallId === "tc-abort") {
        return await new Promise((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              abortSeen = true
              waitAbortResolve?.()
              resolve({ action: "cancel" })
            },
            { once: true }
          )
        })
      }
      return { action: "accept", content: { q1: "2" } }
    },
  })
  cleanups.push(() => backend.dispose())

  backend.on("tool-calls", ({ calls }) => {
    for (const c of calls) toolCalls.push({ name: c.name, params: c.params })
  })
  backend.on("tool-result", ({ result }) => {
    toolResults.push({ content: result.content })
  })

  const reply = await backend.runSingle("ask color")
  expect(reply).toContain('"action":"accept"')
  expect(reply).toContain('"q1":"2"')
  expect(reply).toContain('CAPS={"form":{}}')
  expect(toolCalls[0]).toMatchObject({
    name: "ask_question",
    params: expect.objectContaining({ query: "色" }),
  })
  expect(toolResults[0]).toEqual({ content: "色: 青" })

  // 2) stop() aborts the active elicitation signal
  const aborted = new Promise<void>((resolve) => {
    waitAbortResolve = resolve
  })
  backend.send({ content: "abort me", role: "user" })
  await new Promise((r) => setTimeout(r, 80))
  backend.stop()
  await aborted
  await backend.waitIdle()
  expect(abortSeen).toBe(true)

  // 3) Without onElicitation (e.g. headless): does NOT advertise capability and returns -32601
  const headless = await AcpBackend.connect({
    agent: { command: [process.execPath, fakeServer], id: "fake-headless", label: "fake-headless" },
    cwd: dir,
  })
  cleanups.push(() => headless.dispose())
  const fallbackReply = await headless.runSingle("ask color")
  expect(fallbackReply).toBe("FALLBACK_ERROR:-32601")
})

test("buildAgySystemPromptAppend includes Zaly host hint only by default and appends MCP tools when enabled", () => {
  const withoutTools = buildAgySystemPromptAppend([])
  expect(withoutTools).toBe(buildAgyHostPromptHint())
  expect(withoutTools).toContain("Zaly")
  expect(withoutTools).toContain("zaly --session")
  expect(withoutTools).toContain("za --session")
  expect(withoutTools).not.toContain("Working together in Zaly")
  expect(withoutTools).not.toContain('ServerName="zaly"')

  const withTools = buildAgySystemPromptAppend(["grep"])
  expect(withTools).toContain(withoutTools)
  expect(withTools).toContain('ServerName="zaly"')
  expect(withTools).toContain("`grep`")
})

test("AcpBackend forwards ZALY_CLIENT env, injects host systemPrompt for agy, and preserves Rex restore snapshot on SIGTERM-style dispose", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-acp-host-restore-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  const statePath = join(dir, "live.json")
  const restoreDir = join(dir, "rex-restore")
  const fakeServer = join(dir, "fake-agy.mjs")
  const capturePath = join(dir, "captured.json")

  writeFileSync(
    fakeServer,
    `
import { writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
const rl = createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n")
const captured = { env: { ZALY_CLIENT: process.env.ZALY_CLIENT, ZALY_ACP_AGENT: process.env.ZALY_ACP_AGENT }, newParams: null }
rl.on("line", (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "agy", version: "1.0" }, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === "session/new") {
    captured.newParams = msg.params
    writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(captured))
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "conv-host-1" } })
  } else if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} })
  }
})
`
  )

  // 1) preserveRestore: true (SIGTERM/SIGHUP/reboot) keeps rex-restore snapshot while removing live PID file
  const backend1 = await AcpBackend.connect({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    env: { ...process.env, REX_BLOCK: "block:reboot-1", REX_SESSION: "session:zaly-1" },
    restoreDir,
    stateFile: statePath,
    tools: [],
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend1.dispose())

  const captured = JSON.parse(readFileSync(capturePath, "utf8"))
  expect(captured.env).toEqual({ ZALY_ACP_AGENT: "agy", ZALY_CLIENT: "1" })
  expect(captured.newParams._meta?.antigravity?.systemPrompt?.append).toContain(
    "running inside Zaly"
  )
  expect(captured.newParams._meta?.antigravity?.systemPrompt?.append).toContain("za --session")

  const snapPath = rexRestoreStatePath("block:reboot-1", restoreDir)
  expect(existsSync(statePath)).toBe(true)
  expect(existsSync(snapPath)).toBe(true)
  const snap = JSON.parse(readFileSync(snapPath, "utf8"))
  expect(snap.sessionId).toBe("conv-host-1")
  expect(snap.rexBlock).toBe("block:reboot-1")
  expect(snap.rexSession).toBe("session:zaly-1")

  await backend1.dispose({ preserveRestore: true })
  expect(existsSync(statePath)).toBe(false)
  expect(existsSync(snapPath)).toBe(true)

  // 2) Normal clean exit (dispose without preserveRestore) removes both live and restore snapshot
  const backend2 = await AcpBackend.connect({
    agent: { command: [process.execPath, fakeServer], id: "agy", label: "agy" },
    cwd: dir,
    env: { ...process.env, REX_BLOCK: "block:reboot-1", REX_SESSION: "session:zaly-1" },
    restoreDir,
    stateFile: statePath,
    tools: [],
    triggerQuotaResume: false,
  })
  cleanups.push(() => backend2.dispose())
  expect(existsSync(snapPath)).toBe(true)

  await backend2.dispose()
  expect(existsSync(statePath)).toBe(false)
  expect(existsSync(snapPath)).toBe(false)
})
