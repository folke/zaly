import type { RendererOptions } from "@zaly/tui"
import type { AcpRequestPermissionParams } from "../src/acp/types.ts"
import type { App } from "../src/app/app.ts"
import type { BtwTransport } from "../src/app/btw.ts"
import type { AppState } from "../src/types.ts"

import { defaultSettings } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { stripAnsi } from "@zaly/shared/ansi"
import { createCtx, createRenderer, createStore, signal } from "@zaly/tui"
import { Picker } from "@zaly/tui/services/picker"
import { input } from "@zaly/tui/widgets/input"
import { EventEmitter } from "node:events"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, describe, expect, test, vi } from "vitest"
import { mockMountCtx } from "../../tui/test/renderer/mock.ts"
import { AcpBackend, isMutatingAcpPermissionRequest } from "../src/acp/backend.ts"
import { appActions } from "../src/app/actions.ts"
import { prepareBtwLaunchPayload } from "../src/app/btw-launcher.ts"
import {
  buildMainContextExcerpt,
  capBtwReasoning,
  createAcpBtwTransport,
  formatBranchTitle,
  parseBtwCommandArgs,
} from "../src/app/btw.ts"
import { CopyHistory } from "../src/app/copy-history.ts"
import { BtwController, computeBtwOverlayDimensions } from "../src/app/widgets/btw.ts"
import { footer } from "../src/app/widgets/footer.ts"

class TestReader extends EventEmitter {
  readonly isTTY = true
  pause(): void {}
  resume(): void {}
  setRawMode(): void {}
  send(seq: string): void {
    this.emit("data", Buffer.from(seq))
  }
}

class TestWriter {
  columns: number
  rows: number
  readonly isTTY = true
  chunks: string[] = []
  #resizeListeners = new Set<() => void>()

  constructor(columns = 100, rows = 30) {
    this.columns = columns
    this.rows = rows
  }

  write(s: string): boolean {
    this.chunks.push(s)
    return true
  }

  on(event: string, fn: () => void): this {
    if (event === "resize") this.#resizeListeners.add(fn)
    return this
  }

  off(event: string, fn: () => void): this {
    if (event === "resize") this.#resizeListeners.delete(fn)
    return this
  }
}

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).toReversed()) await fn()
  vi.restoreAllMocks()
})

async function waitFor(check: () => void, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() < deadline) {
    try {
      check()
      return
    } catch (error) {
      lastError = error
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  throw lastError
}

function writeFakeAcpServer(opts: {
  slowParent?: boolean
  supportsFork?: boolean
  thoughtLevels?: string[]
  triggerPermissions?: boolean
}): string {
  const dir = mkdtempSync(join(tmpdir(), "zaly-btw-acp-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  const script = join(dir, "fake-acp.mjs")
  writeFileSync(
    script,
    `
import { createInterface } from "node:readline";

const SUPPORTS_FORK = ${JSON.stringify(opts.supportsFork ?? true)};
const SLOW_PARENT = ${JSON.stringify(opts.slowParent ?? false)};
const TRIGGER_PERMISSIONS = ${JSON.stringify(opts.triggerPermissions ?? false)};
const THOUGHT_LEVELS = ${JSON.stringify(opts.thoughtLevels ?? [])};

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const sessions = new Map();
const closedSessions = [];
const cancelledSessions = [];
const thoughtSetCalls = [];

function sessionConfig(s) {
  if (THOUGHT_LEVELS.length === 0) return {};
  return {
    configOptions: [
      {
        id: "thought_level",
        category: "thought_level",
        name: "Thinking",
        type: "select",
        currentValue: s.thought,
        options: THOUGHT_LEVELS.map((value) => ({ value, name: value })),
      },
    ],
  };
}
let nextSid = 1;
let nextRpcId = 9000;
const pendingServerReqs = new Map();

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

function sendServerReq(method, params) {
  return new Promise((resolve) => {
    const id = nextRpcId++;
    pendingServerReqs.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
}

rl.on("line", async (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if ("id" in msg && !("method" in msg)) {
    const resolver = pendingServerReqs.get(msg.id);
    if (resolver) {
      pendingServerReqs.delete(msg.id);
      resolver(msg.result);
    }
    return;
  }

  const { id, method, params } = msg;
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "fake-acp", version: "1.0.0" },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: {
            close: {},
            list: {},
            load: {},
            ...(SUPPORTS_FORK ? { fork: {} } : {}),
          },
        },
      },
    });
    return;
  }

  if (method === "session/new") {
    const sid = "sess-" + (nextSid++);
    const created = { history: [], forkedFrom: null, thought: THOUGHT_LEVELS.at(-1) };
    sessions.set(sid, created);
    send({
      jsonrpc: "2.0",
      id,
      result: { sessionId: sid, ...sessionConfig(created) },
    });
    return;
  }

  if (method === "session/set_config_option") {
    const target = sessions.get(params.sessionId);
    target.thought = params.value;
    thoughtSetCalls.push(params.sessionId);
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: params.sessionId,
        update: { sessionUpdate: "config_option_update", ...sessionConfig(target) },
      },
    });
    send({ jsonrpc: "2.0", id, result: sessionConfig(target) });
    return;
  }

  if (method === "session/fork") {
    const src = sessions.get(params.sessionId);
    if (!SUPPORTS_FORK || !src) {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: "fork unsupported" } });
      return;
    }
    const sid = "fork-" + (nextSid++);
    const fork = { history: [...src.history], forkedFrom: params.sessionId, thought: src.thought };
    sessions.set(sid, fork);
    send({
      jsonrpc: "2.0",
      id,
      result: { sessionId: sid, ...sessionConfig(fork) },
    });
    return;
  }

  if (method === "session/close") {
    closedSessions.push(params.sessionId);
    sessions.delete(params.sessionId);
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "session/cancel") {
    cancelledSessions.push(params.sessionId);
    return;
  }

  if (method === "session/prompt") {
    const sid = params.sessionId;
    const s = sessions.get(sid);
    const text = (params.prompt || []).map((b) => b.text || "").join("\\n");
    s.history.push(text);

    if (TRIGGER_PERMISSIONS && sid.startsWith("fork-")) {
      const editPerm = await sendServerReq("session/request_permission", {
        sessionId: sid,
        toolCall: { kind: "edit", title: "edit_file src/main.ts", toolCallId: "perm-edit" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      });
      const readPerm = await sendServerReq("session/request_permission", {
        sessionId: sid,
        toolCall: { kind: "read", title: "read_file src/main.ts", toolCallId: "perm-read" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      });
      const summary = JSON.stringify({ edit: editPerm.outcome, read: readPerm.outcome });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: summary },
          },
        },
      });
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      return;
    }

    if (SLOW_PARENT && !sid.startsWith("fork-")) {
      await new Promise((r) => setTimeout(r, 250));
    }

    if (sid.startsWith("fork-")) {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tc-read-1",
            kind: "read",
            name: "read_file",
            title: "read packages/cli/src/app/btw.ts",
            status: "in_progress",
          },
        },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tc-read-1",
            kind: "read",
            name: "read_file",
            title: "read packages/cli/src/app/btw.ts",
            status: "completed",
            rawOutput: "ok",
          },
        },
      });
    }

    const reply = JSON.stringify({
      sid,
      forkedFrom: s.forkedFrom,
      turns: s.history.length,
      history: s.history,
      thought: s.thought,
      thoughtSetCalls,
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: sid,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: reply },
        },
      },
    });
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
  }
});
`
  )
  return script
}

async function createTestAppHarness(opts?: {
  cols?: number
  reasoning?: boolean
  rows?: number
  transportFactory?: () => Promise<BtwTransport>
}) {
  const reader = new TestReader()
  const writer = new TestWriter(opts?.cols ?? 100, opts?.rows ?? 30)
  const renderer = await createRenderer({
    altScreen: false,
    hookSignals: false,
    mouse: true,
    stdin: reader as unknown as RendererOptions["stdin"],
    stdout: writer as unknown as RendererOptions["stdout"],
  })
  renderer.start()
  cleanups.push(() => renderer.stop())

  const state = createStore<AppState>({
    busy: false,
    cwd: "/tmp/repo",
    footer: structuredClone(defaultSettings.ui.footer),
    loading: false,
    scroll: { below: 0, offset: 0, total: 0 },
    status: "ready",
  })

  const composerInput = input({ placeholder: "main" })
  renderer.ui.add(() => composerInput)
  composerInput.focus()
  const picker = new Picker(renderer.overlay, composerInput)
  const copyHistory = new CopyHistory()
  const notifications: string[] = []
  const yanked: { label?: string; text: string }[] = []
  const showReasoning = signal(opts?.reasoning ?? defaultSettings.ui.reasoning)

  const app = {
    $: { ...defaultSettings, ui: { ...defaultSettings.ui, reasoning: showReasoning.get() } },
    actions: renderer.actions,
    composer: { input: composerInput, value: "" },
    config: { paths: { cwd: "/tmp/repo" } },
    copyHistory,
    notify: (msg: string) => notifications.push(msg),
    pick: (options: Parameters<Picker["pick"]>[0]) => picker.pick(options),
    picker,
    ready: true,
    renderer,
    setShowReasoning: (visible: boolean) => {
      showReasoning.set(visible)
    },
    get showReasoning() {
      return showReasoning.get()
    },
    state,
    yank: async (text: string, yankOpts?: { label?: string }) => {
      yanked.push({ label: yankOpts?.label, text })
    },
  } as unknown as App

  const btw = new BtwController(app, { transportFactory: opts?.transportFactory })
  ;(app as unknown as { btw: BtwController }).btw = btw
  cleanups.push(() => btw.dispose())

  renderer.actions.register(appActions({ app }), { default: false })
  await renderer.render()

  return { app, btw, composerInput, notifications, reader, renderer, state, writer, yanked }
}

describe("btw command parsing and helpers", () => {
  test("parses leading flags while preserving free-form questions containing dashes", () => {
    expect(parseBtwCommandArgs(undefined)).toEqual({ mode: "open" })
    expect(parseBtwCommandArgs("   ")).toEqual({ mode: "open" })
    expect(parseBtwCommandArgs("この関数の戻り値は？")).toEqual({
      mode: "open",
      prompt: "この関数の戻り値は？",
    })
    expect(parseBtwCommandArgs("--verbose オプションって必要？")).toEqual({
      mode: "open",
      prompt: "--verbose オプションって必要？",
    })
    expect(parseBtwCommandArgs("--new")).toEqual({ mode: "new" })
    expect(parseBtwCommandArgs("-n 別の観点で確認したい")).toEqual({
      mode: "new",
      prompt: "別の観点で確認したい",
    })
    expect(parseBtwCommandArgs("--list")).toEqual({ mode: "list" })
    expect(parseBtwCommandArgs("-l")).toEqual({ mode: "list" })
    expect(parseBtwCommandArgs("--close")).toEqual({ mode: "close" })
  })

  test("formats concise single-line branch titles", () => {
    expect(formatBranchTitle("  hello\n  world  ")).toBe("hello world")
    expect(formatBranchTitle("a".repeat(50), 10)).toBe("aaaaaaaaa…")
    expect(formatBranchTitle("   ")).toBe("New branch")
  })

  test("builds bounded chronological main context excerpt from CopyHistory", () => {
    const history = new CopyHistory()
    history.record("user", () => "First question")
    history.record("assistant", () => "First answer")
    history.record("user", () => "Second question")
    history.record("assistant", () => "Second answer")

    const excerpt = buildMainContextExcerpt({ copyHistory: history }, 200)
    expect(excerpt).toContain("[User]\nFirst question")
    expect(excerpt).toContain("[Assistant]\nSecond answer")
    expect(excerpt!.indexOf("First question")).toBeLessThan(excerpt!.indexOf("Second answer"))
  })

  test("detects mutating ACP permission requests for read-only branch guard", () => {
    const mkReq = (kind?: string, title?: string): AcpRequestPermissionParams => ({
      options: [],
      sessionId: "fork-1",
      toolCall: { kind, title },
    })
    expect(isMutatingAcpPermissionRequest(mkReq("edit", "update file"))).toBe(true)
    expect(isMutatingAcpPermissionRequest(mkReq("delete", "rm"))).toBe(true)
    expect(isMutatingAcpPermissionRequest(mkReq("other", "write_file foo.ts"))).toBe(true)
    expect(isMutatingAcpPermissionRequest(mkReq("read", "read_file foo.ts"))).toBe(false)
    expect(isMutatingAcpPermissionRequest(mkReq("search", "grep pattern"))).toBe(false)
  })
})

describe("ACP side-branch sessions (session/fork + fallback + isolation)", () => {
  test("forks parent session for multi-turn Q&A without polluting parent and runs concurrently", async () => {
    const script = writeFakeAcpServer({ slowParent: true, supportsFork: true })
    const backend = await AcpBackend.connect({
      agent: { command: [process.execPath, script], id: "fake", label: "fake" },
      cwd: process.cwd(),
      stateFile: false,
    })
    cleanups.push(() => backend.dispose())

    expect(backend.supportsForkSession).toBe(true)

    const parentReply1 = await backend.runSingle("Main secret: ALPHA-1")
    const parentParsed1 = JSON.parse(parentReply1) as { history: string[]; sid: string }
    expect(parentParsed1.history).toEqual(["Main secret: ALPHA-1"])

    // Start a slow parent turn, then fork and run multi-turn Q&A on the branch concurrently.
    const parentTurn2Promise = backend.runSingle("Main slow turn 2")
    const branch = await backend.createBranchSession()
    expect(branch.forked).toBe(true)
    expect(branch.sessionId).not.toBe(backend.sessionId)

    const toolEvents: string[] = []
    branch.on("tool", (ev) => toolEvents.push(`${ev.status}:${ev.title}`))

    const branchReply1 = await branch.prompt("Branch follow-up 1")
    const b1 = JSON.parse(branchReply1) as {
      forkedFrom: string
      history: string[]
      turns: number
    }
    expect(b1.forkedFrom).toBe(backend.sessionId)
    // Inherited parent history + first branch prompt wrapped with read-only side-branch context
    expect(b1.history[0]).toBe("Main secret: ALPHA-1")
    expect(b1.history.at(-1)).toContain("<side_branch_context>")
    expect(b1.history.at(-1)).toContain("Branch follow-up 1")
    expect(toolEvents).toContain("running:read packages/cli/src/app/btw.ts")
    expect(toolEvents).toContain("done:read packages/cli/src/app/btw.ts")

    // Second turn on the same branch sends raw follow-up without duplicating context header.
    const branchReply2 = await branch.prompt("Branch follow-up 2")
    const b2 = JSON.parse(branchReply2) as { history: string[] }
    expect(b2.history.at(-1)).toBe("Branch follow-up 2")

    // Parent finishes cleanly with zero branch messages leaked into its history.
    const parentReply2 = await parentTurn2Promise
    const parentParsed2 = JSON.parse(parentReply2) as { history: string[] }
    expect(parentParsed2.history).toEqual(["Main secret: ALPHA-1", "Main slow turn 2"])

    await branch.close()
    expect(branch.closed).toBe(true)
  })

  test("auto-rejects mutating permission requests on side branches while forwarding read requests", async () => {
    const script = writeFakeAcpServer({ supportsFork: true, triggerPermissions: true })
    const forwarded: string[] = []
    const backend = await AcpBackend.connect({
      agent: { command: [process.execPath, script], id: "fake", label: "fake" },
      cwd: process.cwd(),
      onPermission: async (req) => {
        forwarded.push(req.toolCall?.title ?? "")
        const allow = req.options.find((o) => o.kind === "allow_once")
        return allow
          ? { outcome: { optionId: allow.optionId, outcome: "selected" } }
          : { outcome: { outcome: "cancelled" } }
      },
      stateFile: false,
    })
    cleanups.push(() => backend.dispose())

    const branch = await backend.createBranchSession()
    const reply = await branch.prompt("Check src/main.ts")
    const parsed = JSON.parse(reply) as {
      edit: { optionId?: string; outcome: string }
      read: { optionId?: string; outcome: string }
    }
    expect(parsed.edit).toEqual({ optionId: "deny", outcome: "selected" })
    expect(parsed.read).toEqual({ optionId: "allow", outcome: "selected" })
    expect(forwarded).toEqual(["read_file src/main.ts"])
    await branch.close()
  })

  test("falls back to session/new with context excerpt when agent does not support session/fork", async () => {
    const script = writeFakeAcpServer({ supportsFork: false })
    const backend = await AcpBackend.connect({
      agent: { command: [process.execPath, script], id: "fake", label: "fake" },
      cwd: process.cwd(),
      stateFile: false,
    })
    cleanups.push(() => backend.dispose())

    expect(backend.supportsForkSession).toBe(false)
    const branch = await backend.createBranchSession({
      fallbackContext: "[User]\nExplain retries\n\n[Assistant]\nExponential backoff.",
    })
    expect(branch.forked).toBe(false)

    const reply1 = await branch.prompt("What max delay?")
    const parsed1 = JSON.parse(reply1) as { history: string[] }
    expect(parsed1.history[0]).toContain("Explain retries")
    expect(parsed1.history[0]).toContain("What max delay?")

    const reply2 = await branch.prompt("And jitter?")
    const parsed2 = JSON.parse(reply2) as { history: string[] }
    expect(parsed2.history[1]).toBe("And jitter?")
    await branch.close()
  })
})

describe("/btw reasoning cap", () => {
  test("caps the parent level at medium and lands on a level the agent offers", () => {
    expect(capBtwReasoning("xhigh")).toBe("medium")
    expect(capBtwReasoning("max")).toBe("medium")
    expect(capBtwReasoning("medium")).toBe("medium")
    expect(capBtwReasoning("low")).toBe("low")
    expect(capBtwReasoning("off")).toBe("off")
    expect(capBtwReasoning(undefined)).toBeUndefined()

    expect(capBtwReasoning("xhigh", ["low", "medium", "high", "xhigh"])).toBe("medium")
    // No `medium` on offer: fall to the closest lower level.
    expect(capBtwReasoning("xhigh", ["low", "high", "xhigh"])).toBe("low")
    // Nothing lower on offer (or only `off`): keep the parent level.
    expect(capBtwReasoning("xhigh", ["off", "high", "xhigh"])).toBe("xhigh")
    expect(capBtwReasoning("high", [])).toBe("high")
    // Agent-specific ids outside the known scale are left alone.
    expect(capBtwReasoning("turbo", ["turbo", "medium"])).toBe("turbo")
  })

  test("runs the ACP side branch at medium while the parent keeps its higher level", async () => {
    const script = writeFakeAcpServer({
      supportsFork: true,
      thoughtLevels: ["low", "medium", "high", "xhigh"],
    })
    const backend = await AcpBackend.connect({
      agent: { command: [process.execPath, script], id: "fake", label: "fake" },
      cwd: process.cwd(),
      stateFile: false,
    })
    cleanups.push(() => backend.dispose())
    expect(backend.currentReasoningId).toBe("xhigh")

    const app = {
      acp: backend,
      copyHistory: new CopyHistory(),
      ctx: { flags: {} },
      state: { cwd: process.cwd() },
    } as unknown as App

    // External Ghostty panel: the handoff payload carries the capped level.
    const payload = await prepareBtwLaunchPayload(app)
    expect(payload.reasoning).toBe("medium")

    // Inline overlay: only the forked session is lowered.
    const transport = await createAcpBtwTransport(app)
    cleanups.push(() => transport.close())
    const noop = { onReasoningDelta() {}, onStatus() {}, onTextDelta() {}, onTool() {} }
    const branchReply = JSON.parse(await transport.prompt("side question", noop)) as {
      sid: string
      thought: string
      thoughtSetCalls: string[]
    }
    expect(branchReply.thought).toBe("medium")
    expect(branchReply.thoughtSetCalls).toEqual([branchReply.sid])

    expect(backend.currentReasoningId).toBe("xhigh")
    const parentReply = JSON.parse(await backend.runSingle("main turn")) as { thought: string }
    expect(parentReply.thought).toBe("xhigh")
  })

  test("leaves a parent level at or below medium untouched on the side branch", async () => {
    const script = writeFakeAcpServer({
      supportsFork: true,
      thoughtLevels: ["low", "medium", "high", "xhigh"],
    })
    const backend = await AcpBackend.connect({
      agent: { command: [process.execPath, script], id: "fake", label: "fake" },
      cwd: process.cwd(),
      stateFile: false,
    })
    cleanups.push(() => backend.dispose())
    await backend.setReasoning("low")

    const app = {
      acp: backend,
      copyHistory: new CopyHistory(),
      ctx: { flags: {} },
      state: { cwd: process.cwd() },
    } as unknown as App

    const payload = await prepareBtwLaunchPayload(app)
    expect(payload.reasoning).toBe("low")

    const transport = await createAcpBtwTransport(app)
    cleanups.push(() => transport.close())
    const noop = { onReasoningDelta() {}, onStatus() {}, onTextDelta() {}, onTool() {} }
    const branchReply = JSON.parse(await transport.prompt("side question", noop)) as {
      thought: string
      thoughtSetCalls: string[]
    }
    expect(branchReply.thought).toBe("low")
    // Only the parent's own switch to `low`; the fork already inherited it.
    expect(branchReply.thoughtSetCalls).toEqual([backend.sessionId])
  })
})

describe("BtwBranch and BtwController overlay UX", () => {
  test("supports multi-turn conversation, hide/reopen continuity, multiple branches, copy, and Esc stop-vs-hide", async () => {
    let createdCount = 0
    let closedCount = 0
    let stoppedCount = 0
    let releasePendingTurn: (() => void) | undefined

    const transportFactory = async (): Promise<BtwTransport> => {
      const idx = ++createdCount
      let turns = 0
      return {
        close: async () => {
          closedCount += 1
        },
        forked: true,
        label: "mock-acp",
        prompt: async (text, callbacks) => {
          turns += 1
          if (text === "SLOW_TURN") {
            callbacks.onStatus("streaming")
            callbacks.onTextDelta("working...")
            await new Promise<void>((resolve) => {
              releasePendingTurn = resolve
            })
            return "working..."
          }
          callbacks.onReasoningDelta("thinking briefly")
          callbacks.onTool({
            callId: `c-${turns}`,
            name: "read",
            status: "done",
            title: "read src/foo.ts",
          })
          const out = `branch#${idx} turn#${turns}: ${text}`
          callbacks.onTextDelta(out)
          return out
        },
        stop: () => {
          stoppedCount += 1
          releasePendingTurn?.()
          releasePendingTurn = undefined
        },
      }
    }

    const { app, btw, composerInput, renderer, state, yanked } = await createTestAppHarness({
      transportFactory,
    })

    // 1. Open via `/btw <question>` and verify multi-turn conversation in same branch
    const branch1 = await btw.open({ initialPrompt: "最初の質問" })
    await waitFor(() => expect(branch1.status).toBe("idle"))
    expect(btw.isOpen).toBe(true)
    expect(branch1.turnCount()).toBe(1)
    expect(branch1.lastAssistantText()).toBe("branch#1 turn#1: 最初の質問")
    expect(state.btwBranches).toEqual({ count: 1, running: 0 })

    // Second turn directly via the overlay's native Input submit
    const inp = btw.inputNode!
    expect(renderer.input.focused).toBe(inp)
    inp.state.value = "2回目の深掘り"
    inp.actions["input.submit"]()
    await waitFor(() => expect(branch1.turnCount()).toBe(2))
    await waitFor(() => expect(branch1.status).toBe("idle"))
    expect(branch1.lastAssistantText()).toBe("branch#1 turn#2: 2回目の深掘り")

    // Render overlay: auto-follow shows latest turn at bottom, scroll-top reveals turn 1
    await renderer.render()
    const ov = btw.overlayNode!
    const bottomRows = await ov.render(renderer.ctx)
    const bottomRendered = stripAnsi(bottomRows.join("\n"))
    expect(bottomRendered).toContain("2回目の深掘り")
    expect(bottomRendered).toContain("branch#1 turn#2: 2回目の深掘り")
    expect(bottomRendered).toContain("read src/foo.ts")

    renderer.actions.dispatch("btw.scroll-top", { id: "btw.scroll-top", source: "key" })
    const topRows = await ov.render(renderer.ctx)
    const topRendered = stripAnsi(topRows.join("\n"))
    expect(topRendered).toContain("最初の質問")
    expect(topRendered).toContain("branch#1 turn#1: 最初の質問")

    renderer.actions.dispatch("btw.scroll-bottom", { id: "btw.scroll-bottom", source: "key" })

    // 2. Esc stops an active side-branch turn WITHOUT hiding overlay or stopping main
    const slowPromise = branch1.send("SLOW_TURN")
    await waitFor(() => expect(branch1.status).toBe("streaming"))
    expect(state.btwBranches).toEqual({ count: 1, running: 1 })
    renderer.actions.dispatch("overlay.close", { id: "overlay.close", source: "key" })
    await slowPromise
    expect(stoppedCount).toBe(1)
    expect(btw.isOpen).toBe(true)

    // 3. Preserve unsent draft across hide & reopen (default `/btw` continues previous branch)
    btw.inputNode!.state.value = "書きかけの質問"
    renderer.actions.dispatch("overlay.close", { id: "overlay.close", source: "key" })
    expect(btw.isOpen).toBe(false)
    expect(renderer.input.focused).toBe(composerInput)
    expect(btw.branches.length).toBe(1)

    await btw.open()
    expect(btw.isOpen).toBe(true)
    expect(btw.activeBranch?.id).toBe(branch1.id)
    expect(btw.inputNode?.state.value).toBe("書きかけの質問")

    // 4. Create a second branch and switch between branches
    const branch2 = await btw.newBranch("別枝の質問")
    await waitFor(() => expect(branch2.status).toBe("idle"))
    expect(btw.branches.length).toBe(2)
    expect(btw.activeBranch?.id).toBe(branch2.id)
    expect(state.btwBranches).toEqual({ count: 2, running: 0 })

    btw.switchBranch(-1)
    expect(btw.activeBranch?.id).toBe(branch1.id)
    expect(btw.inputNode?.state.value).toBe("書きかけの質問")

    btw.switchBranch(1)
    expect(btw.activeBranch?.id).toBe(branch2.id)

    // 5. Copy last reply via `btw.copy`
    renderer.actions.dispatch("btw.copy", { id: "btw.copy", source: "key" })
    await waitFor(() => expect(yanked.length).toBe(1))
    expect(yanked[0]).toEqual({
      label: "side-branch reply",
      text: "branch#2 turn#1: 別枝の質問",
    })

    // 6. Close branches and verify cleanup
    await btw.closeBranch(branch2.id)
    expect(closedCount).toBe(1)
    expect(btw.branches.length).toBe(1)
    expect(btw.activeBranch?.id).toBe(branch1.id)

    await btw.closeBranch(branch1.id)
    expect(closedCount).toBe(2)
    expect(btw.branches.length).toBe(0)
    expect(btw.isOpen).toBe(false)
    expect(state.btwBranches).toBeUndefined()
    void app
  })

  test("renders subtle btw branch indicator in footer only when side branches exist", async () => {
    const state = createStore<AppState>({
      agentName: "agy",
      busy: false,
      cwd: "/tmp/repo",
      footer: structuredClone(defaultSettings.ui.footer),
      loading: false,
      scroll: { below: 0, offset: 0, total: 0 },
      status: "ready",
    })
    const widgets = new WidgetCollection()
    const node = footer(state, widgets)
    node.mount(mockMountCtx("ui"))
    cleanups.push(() => {
      node.unmount()
    })
    const ctx = await createCtx({ width: 100 })

    const withoutRows = await node.render(ctx)
    const withoutBtw = stripAnsi(withoutRows.join("\n"))
    expect(withoutBtw).toContain("zaly/agy")
    expect(withoutBtw).not.toContain("btw:")

    state.btwBranches = { count: 2, running: 1 }
    const withRows = await node.render(ctx)
    const withBtw = stripAnsi(withRows.join("\n"))
    expect(withBtw).toContain("btw:2…")

    state.btwBranches = { count: 2, running: 0 }
    const withIdleRows = await node.render(ctx)
    const withIdleBtw = stripAnsi(withIdleRows.join("\n"))
    expect(withIdleBtw).toContain("btw:2")
    expect(withIdleBtw).not.toContain("btw:2…")
  })

  test("dispatches /btw slash action variants (--new, --close, plain prompt) and Alt-b toggle", async () => {
    let created = 0
    const { btw, renderer } = await createTestAppHarness({
      transportFactory: async () => {
        const idx = ++created
        return {
          close: async () => {},
          forked: true,
          label: "mock",
          prompt: async (text, cb) => {
            const out = `reply-${idx}: ${text}`
            cb.onTextDelta(out)
            return out
          },
          stop: () => {},
        }
      },
    })

    // `/btw 初回質問`
    renderer.actions.dispatch("session.btw", {
      id: "session.btw",
      rawArgs: "初回質問",
      source: "input",
    })
    await waitFor(() => expect(btw.activeBranch?.lastAssistantText()).toBe("reply-1: 初回質問"))

    // `Alt-b` hides while keeping the branch
    renderer.actions.dispatch("session.btw", { id: "session.btw", source: "key" })
    expect(btw.isOpen).toBe(false)
    expect(btw.branches.length).toBe(1)

    // `Alt-b` reopens the same branch
    renderer.actions.dispatch("session.btw", { id: "session.btw", source: "key" })
    expect(btw.isOpen).toBe(true)
    expect(btw.activeBranch?.id).toBe(1)

    // `/btw --new 別視点` forks a second branch
    renderer.actions.dispatch("session.btw", {
      id: "session.btw",
      rawArgs: "--new 別視点",
      source: "input",
    })
    await waitFor(() => expect(btw.branches.length).toBe(2))
    await waitFor(() => expect(btw.activeBranch?.lastAssistantText()).toBe("reply-2: 別視点"))

    // `/btw --close` closes branch #2 and switches back to #1
    renderer.actions.dispatch("session.btw", {
      id: "session.btw",
      rawArgs: "--close",
      source: "input",
    })
    await waitFor(() => expect(btw.branches.length).toBe(1))
    expect(btw.activeBranch?.id).toBe(1)
  })

  test("computeBtwOverlayDimensions stays within terminal margins even on small terminals", () => {
    const small = computeBtwOverlayDimensions(60, 16)
    expect(small.width).toBeLessThanOrEqual(58)
    expect(small.maxBodyRows).toBeGreaterThanOrEqual(5)

    const large = computeBtwOverlayDimensions(200, 50)
    expect(large.width).toBe(112)
    expect(large.maxBodyRows).toBeGreaterThan(20)
  })

  test("hides reasoning traces in /btw overlay when ui.reasoning is false and reacts to toggle", async () => {
    let releasePrompt: (() => void) | undefined
    const { app, btw, renderer, writer } = await createTestAppHarness({
      reasoning: false,
      transportFactory: async () => ({
        close: async () => {},
        forked: true,
        label: "mock",
        prompt: async (_text, cb) => {
          cb.onStatus("streaming")
          cb.onReasoningDelta("private side thought")
          await new Promise<void>((resolve) => {
            releasePrompt = resolve
          })
          cb.onTextDelta("clean side reply")
          cb.onStatus("idle")
          return "clean side reply"
        },
        stop: () => {},
      }),
    })

    await btw.open({ initialPrompt: "check" })
    await waitFor(() => expect(releasePrompt).toBeDefined())
    await renderer.render()

    const pendingOutput = stripAnsi(writer.chunks.join(""))
    expect(pendingOutput).toContain("Thinking…")
    expect(pendingOutput).not.toContain("private side thought")

    writer.chunks.length = 0
    releasePrompt?.()
    await waitFor(() => expect(btw.activeBranch?.lastAssistantText()).toBe("clean side reply"))
    await waitFor(() => {
      const hiddenOutput = stripAnsi(writer.chunks.join(""))
      expect(hiddenOutput).toContain("clean side reply")
      expect(hiddenOutput).not.toContain("private side thought")
    })

    // Toggling reasoning on reveals the buffered reasoning trace immediately.
    writer.chunks.length = 0
    app.setShowReasoning(true)
    await renderer.render()
    await waitFor(() => {
      const shownOutput = stripAnsi(writer.chunks.join(""))
      expect(shownOutput).toContain("private side thought")
    })

    // Toggling reasoning off hides it again immediately.
    writer.chunks.length = 0
    app.setShowReasoning(false)
    await renderer.render()
    await waitFor(() => {
      const rehiddenOutput = stripAnsi(writer.chunks.join(""))
      expect(rehiddenOutput).toContain("clean side reply")
      expect(rehiddenOutput).not.toContain("private side thought")
    })
  })
})
