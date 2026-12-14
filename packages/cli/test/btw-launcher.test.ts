import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, describe, expect, test } from "vitest"
import { AcpBackend, SIDE_BRANCH_SYSTEM_HINT } from "../src/acp/backend.ts"
import { AcpBrokerServer } from "../src/acp/broker.ts"
import {
  BTW_HYPRLAND_CLASS,
  buildCleanGhosttyEnv,
  buildGhosttyLaunchSpec,
  closeExternalBtwPanels,
  computeMacRightPanelGeometry,
  consumeBtwLaunchFile,
  detectBtwLaunchTarget,
  hasHyprlandBtwInSpecialWorkspace,
  parseGhosttyFontHints,
  registerBtwPanelPid,
  resolveZalySpawnCommand,
  spawnDetachedChecked,
  writeBtwLaunchFile,
} from "../src/app/btw-launcher.ts"
import { parseBtwCommandArgs } from "../src/app/btw.ts"
import { loadAgent } from "../src/core/agent.ts"
import { CliContext } from "../src/core/ctx.ts"

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).toReversed()) {
    await fn()
  }
})

function makeTempDir(prefix = "zaly-btw-launcher-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  return dir
}

function writeFakeForkAcpAgent(
  dir: string,
  opts: { failFork?: boolean; supportsFork?: boolean } = {}
): { counterPath: string; logPath: string; scriptPath: string } {
  const scriptPath = join(dir, "fake-fork-acp.mjs")
  const counterPath = join(dir, "spawn-count.txt")
  const logPath = join(dir, "events.jsonl")
  const supportsFork = opts.supportsFork ?? true
  const failFork = opts.failFork ?? false
  const script = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const counterPath = ${JSON.stringify(counterPath)};
const logPath = ${JSON.stringify(logPath)};
const supportsFork = ${JSON.stringify(supportsFork)};
const failFork = ${JSON.stringify(failFork)};
const prev = existsSync(counterPath) ? Number(readFileSync(counterPath, "utf8").trim() || "0") : 0;
writeFileSync(counterPath, String(prev + 1), "utf8");
let nextSession = 1;
let pendingPerm = null;

function record(event) {
  appendFileSync(logPath, JSON.stringify(event) + "\\n", "utf8");
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "fake-fork-acp", version: "1.0.0" },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: {
            ...(supportsFork ? { fork: {} } : {}),
            load: {},
          },
        },
      },
    });
    return;
  }
  if (msg.method === "session/new") {
    const sid = "sess-" + nextSession++;
    record({ method: "session/new", sessionId: sid });
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: sid } });
    return;
  }
  if (msg.method === "session/fork") {
    record({ method: "session/fork", parent: msg.params?.sessionId });
    if (failFork) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "fork denied" } });
      return;
    }
    const sid = "fork-" + nextSession++;
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: sid } });
    return;
  }
  if (msg.method === "session/prompt") {
    const sid = msg.params?.sessionId;
    const text = (msg.params?.prompt ?? []).map((p) => p.text ?? "").join("\\n");
    record({ method: "session/prompt", sessionId: sid, text });
    if (text.includes("request-write-perm") || text.includes("request-read-perm")) {
      const kind = text.includes("request-write-perm") ? "edit" : "read";
      const reqId = 9000 + nextSession++;
      pendingPerm = { id: msg.id, reqId, sid };
      send({
        jsonrpc: "2.0",
        id: reqId,
        method: "session/request_permission",
        params: {
          sessionId: sid,
          toolCall: { kind, title: kind === "edit" ? "edit file" : "read file" },
          options: [
            { kind: "allow_once", name: "Allow", optionId: "allow" },
            { kind: "reject_once", name: "Reject", optionId: "reject" },
          ],
        },
      });
      return;
    }
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: sid,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "echo(" + sid + "): " + text.split("\\n").at(-1) },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    return;
  }
  if (pendingPerm && msg.id === pendingPerm.reqId && ("result" in msg || "error" in msg)) {
    const p = pendingPerm;
    pendingPerm = null;
    const outcome = msg.result?.outcome?.optionId ?? msg.result?.outcome?.outcome ?? "unknown";
    record({ method: "permission_outcome", outcome, sessionId: p.sid });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: p.sid,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "perm:" + outcome },
        },
      },
    });
    send({ jsonrpc: "2.0", id: p.id, result: { stopReason: "end_turn" } });
    return;
  }
  if (msg.method === "session/close") {
    record({ method: "session/close", sessionId: msg.params?.sessionId });
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }
});
`
  writeFileSync(scriptPath, script, "utf8")
  return { counterPath, logPath, scriptPath }
}

describe("btw external Ghostty launcher", () => {
  test("parses --inline / -i flag alongside other /btw subcommands", () => {
    expect(parseBtwCommandArgs("--inline")).toEqual({ inline: true, mode: "open" })
    expect(parseBtwCommandArgs("-i 質問です")).toEqual({
      inline: true,
      mode: "open",
      prompt: "質問です",
    })
    expect(parseBtwCommandArgs("--inline --new 別枝")).toEqual({
      inline: true,
      mode: "new",
      prompt: "別枝",
    })
    expect(parseBtwCommandArgs("--new --inline 別枝")).toEqual({
      inline: true,
      mode: "new",
      prompt: "別枝",
    })
    expect(parseBtwCommandArgs("本文中の --inline はそのまま")).toEqual({
      mode: "open",
      prompt: "本文中の --inline はそのまま",
    })
  })

  test("defaults to inline overlay and only targets Ghostty when ZALY_BTW_MODE=ghostty", () => {
    // Default is inline on Linux GUI and macOS alike
    expect(
      detectBtwLaunchTarget({
        env: { HYPRLAND_INSTANCE_SIGNATURE: "sig-1", PATH: "/usr/bin" },
        findBin: (name) => (name === "ghostty" ? "/usr/bin/ghostty" : undefined),
        platform: "linux",
      })
    ).toEqual({ kind: "inline" })

    expect(
      detectBtwLaunchTarget({
        env: { PATH: "/usr/bin" },
        exists: (p) => p === "/Applications/Ghostty.app",
        home: "/Users/kei",
        platform: "darwin",
      })
    ).toEqual({ kind: "inline" })

    expect(
      detectBtwLaunchTarget({
        env: { HYPRLAND_INSTANCE_SIGNATURE: "sig-1", SSH_TTY: "/dev/pts/1" },
        findBin: () => "/usr/bin/ghostty",
        platform: "linux",
      })
    ).toEqual({ kind: "inline" })

    expect(
      detectBtwLaunchTarget({
        env: { HYPRLAND_INSTANCE_SIGNATURE: "sig-1", ZALY_BTW_MODE: "inline" },
        findBin: () => "/usr/bin/ghostty",
        platform: "linux",
      })
    ).toEqual({ kind: "inline" })

    // Explicit opt-in to external Ghostty panel
    expect(
      detectBtwLaunchTarget({
        env: {
          HYPRLAND_INSTANCE_SIGNATURE: "sig-1",
          PATH: "/usr/bin",
          ZALY_BTW_MODE: "ghostty",
        },
        findBin: (name) => (name === "ghostty" ? "/usr/bin/ghostty" : undefined),
        platform: "linux",
      })
    ).toEqual({
      binary: "/usr/bin/ghostty",
      hyprland: true,
      kind: "ghostty-linux",
    })

    expect(
      detectBtwLaunchTarget({
        env: { PATH: "/usr/bin", ZALY_BTW_MODE: "ghostty" },
        exists: (p) => p === "/Applications/Ghostty.app",
        home: "/Users/kei",
        platform: "darwin",
      })
    ).toEqual({
      appPath: "/Applications/Ghostty.app",
      kind: "ghostty-macos",
    })

    expect(
      detectBtwLaunchTarget({
        env: {
          HYPRLAND_INSTANCE_SIGNATURE: "sig-1",
          SSH_TTY: "/dev/pts/1",
          ZALY_BTW_MODE: "ghostty",
        },
        findBin: () => "/usr/bin/ghostty",
        platform: "linux",
      })
    ).toEqual({
      binary: "/usr/bin/ghostty",
      hyprland: true,
      kind: "ghostty-linux",
    })

    // Ghostty opt-in still falls back to inline when Ghostty or GUI is absent
    expect(
      detectBtwLaunchTarget({
        env: { PATH: "/usr/bin", ZALY_BTW_MODE: "ghostty" },
        findBin: () => "/usr/bin/ghostty",
        platform: "linux",
      })
    ).toEqual({ kind: "inline" })
  })

  test("strips headless and multiplexer env vars without dropping user settings", () => {
    const clean = buildCleanGhosttyEnv({
      AGENT: "1",
      AI_AGENT: "zaly",
      CI: "1",
      GIT_PAGER: "cat",
      HOME: "/home/kei",
      NO_COLOR: "1",
      PAGER: "cat",
      PATH: "/usr/bin",
      REX_BLOCK: "b-1",
      REX_SESSION: "s-1",
      ZALY: "1",
      ZALY_CLIENT: "1",
    })
    expect(clean.HOME).toBe("/home/kei")
    expect(clean.PATH).toBe("/usr/bin")
    expect(clean.AGENT).toBeUndefined()
    expect(clean.AI_AGENT).toBeUndefined()
    expect(clean.CI).toBeUndefined()
    expect(clean.REX_BLOCK).toBeUndefined()
    expect(clean.REX_SESSION).toBeUndefined()
    expect(clean.ZALY).toBeUndefined()
    expect(clean.NO_COLOR).toBeUndefined()
    expect(clean.PAGER).toBeUndefined()
    expect(clean.GIT_PAGER).toBeUndefined()

    // User-chosen standalone NO_COLOR stays intact
    const userNoColor = buildCleanGhosttyEnv({ NO_COLOR: "1", PATH: "/usr/bin" })
    expect(userNoColor.NO_COLOR).toBe("1")
  })

  test("computes right-panel geometry aligned with Omarchy gemini-explain on both ultrawide and MacBook", () => {
    const hints = parseGhosttyFontHints(
      "font-size = 12\nadjust-cell-height = 12%\nwindow-padding-x = 10\n"
    )
    expect(hints).toEqual({
      adjustCellHeightPct: 12,
      fontSize: 12,
      paddingX: 10,
      paddingY: 8,
    })

    const macbook = computeMacRightPanelGeometry({ h: 1129, w: 1800, x: 0, y: 0 }, hints)
    expect(macbook.x).toBeGreaterThanOrEqual(700)
    expect(macbook.x + macbook.widthPx).toBeLessThanOrEqual(1800)
    expect(macbook.y).toBe(16)
    expect(macbook.cols).toBeGreaterThanOrEqual(100)
    expect(macbook.rows).toBeGreaterThanOrEqual(45)

    const ultrawide = computeMacRightPanelGeometry({ h: 1280, w: 3072, x: 0, y: 0 }, hints)
    expect(ultrawide.x).toBe(Math.floor(3072 * 0.46))
    expect(ultrawide.widthPx).toBe(3072 - ultrawide.x - 16)
  })

  test("builds Ghostty launch specs for Linux (Hyprland class) and macOS (right-panel open -na)", () => {
    const linuxSpec = buildGhosttyLaunchSpec({
      cwd: "/tmp/repo",
      handoffPath: "/tmp/zaly-btw-1.json",
      target: { binary: "/usr/bin/ghostty", hyprland: true, kind: "ghostty-linux" },
      zalyCmd: ["/usr/bin/bun", "/repo/packages/cli/bin/zaly.ts"],
    })
    expect(linuxSpec.command).toBe("/usr/bin/ghostty")
    expect(linuxSpec.args).toEqual([
      `--class=${BTW_HYPRLAND_CLASS}`,
      "--working-directory=/tmp/repo",
      "--confirm-close-surface=false",
      "-e",
      "/usr/bin/bun",
      "/repo/packages/cli/bin/zaly.ts",
      "--btw-file",
      "/tmp/zaly-btw-1.json",
    ])

    const macGeom = computeMacRightPanelGeometry({ h: 1129, w: 1800, x: 0, y: 0 })
    const macSpec = buildGhosttyLaunchSpec({
      cwd: "/Users/kei/repo",
      handoffPath: "/tmp/zaly-btw-2.json",
      macGeometry: macGeom,
      target: { appPath: "/Applications/Ghostty.app", kind: "ghostty-macos" },
      zalyCmd: ["/Users/kei/.local/bin/zaly"],
    })
    expect(macSpec.command).toBe("open")
    expect(macSpec.args.slice(0, 3)).toEqual(["-na", "/Applications/Ghostty.app", "--args"])
    expect(macSpec.args).toContain("--window-save-state=never")
    expect(macSpec.args).toContain("--quit-after-last-window-closed=true")
    expect(macSpec.args).toContain("--keybind=cmd+w=close_window")
    expect(macSpec.args).toContain(`--window-position-x=${macGeom.x}`)
    expect(macSpec.args).toContain(`--window-width=${macGeom.cols}`)
    expect(macSpec.args.slice(-4)).toEqual([
      "-e",
      "/Users/kei/.local/bin/zaly",
      "--btw-file",
      "/tmp/zaly-btw-2.json",
    ])
  })

  test("writes, consumes, and removes one-shot handoff JSON files", () => {
    const dir = makeTempDir()
    const path = writeBtwLaunchFile(
      {
        agent: "agy",
        cwd: "/tmp/repo",
        initialPrompt: "どういう構成？",
        parentAcpSessionId: "sess-123",
        version: 1,
      },
      dir
    )
    expect(existsSync(path)).toBe(true)

    const loaded = consumeBtwLaunchFile(path)
    expect(loaded).toEqual({
      agent: "agy",
      cwd: "/tmp/repo",
      initialPrompt: "どういう構成？",
      parentAcpSessionId: "sess-123",
      version: 1,
    })
    expect(existsSync(path)).toBe(false)
    expect(consumeBtwLaunchFile(path)).toBeUndefined()
  })

  test("only targets special:zaly-btw toggle when a panel actually lives in that special workspace", () => {
    expect(hasHyprlandBtwInSpecialWorkspace([])).toBe(false)
    expect(
      hasHyprlandBtwInSpecialWorkspace([
        { class: BTW_HYPRLAND_CLASS, workspace: { id: 1, name: "1" } },
      ])
    ).toBe(false)
    expect(
      hasHyprlandBtwInSpecialWorkspace([
        { class: BTW_HYPRLAND_CLASS, workspace: { id: -98, name: "special:zaly-btw" } },
      ])
    ).toBe(true)
  })

  test("resolves current bun/node entry command cleanly", () => {
    const cmd = resolveZalySpawnCommand({
      argv: ["/usr/bin/bun", "/repo/packages/cli/bin/zaly.ts"],
      execPath: "/usr/bin/bun",
      exists: (p) => p === "/repo/packages/cli/bin/zaly.ts",
    })
    expect(cmd).toEqual(["/usr/bin/bun", "/repo/packages/cli/bin/zaly.ts"])
  })
})

describe("ACP broker cross-client session/fork and AcpBackend bootstrap fork", () => {
  test("allows a sibling client over AcpBroker to fork a live parent session without stealing ownership", async () => {
    const dir = makeTempDir()
    const home = join(dir, "home")
    const { counterPath, logPath, scriptPath } = writeFakeForkAcpAgent(dir, { supportsFork: true })
    const socketPath = join(dir, "broker.sock")
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "data") }

    const server = new AcpBrokerServer({
      allowCustomCommands: true,
      env,
      idleTimeoutMs: 60_000,
      socketPath,
    })
    await server.start()
    cleanups.push(() => server.close())

    const agent = {
      command: [process.execPath, scriptPath],
      id: "agy",
      label: "Fake Agy",
    }
    const brokerOpts = {
      agentId: "agy",
      command: [process.execPath, scriptPath],
      env,
      socketPath,
    }

    const parent = new AcpBackend({
      agent,
      broker: brokerOpts,
      cwd: dir,
      env,
      stateFile: false,
      tools: [],
    })
    cleanups.push(() => parent.dispose())
    await parent.start()
    expect(parent.sessionId).toBe("sess-1")

    // Sibling child window boots by forking the live parent session via the same broker
    const child = new AcpBackend({
      agent,
      broker: brokerOpts,
      cwd: dir,
      env,
      extraSystemHint: SIDE_BRANCH_SYSTEM_HINT,
      forkFromSessionId: parent.sessionId,
      stateFile: false,
      tools: [],
    })
    cleanups.push(() => child.dispose())
    await child.start()

    // Both clients shared the single broker-managed upstream process
    expect(readFileSync(counterPath, "utf8").trim()).toBe("1")
    expect(child.forkedFromParent).toBe(true)
    expect(child.sessionId).toBe("fork-2")
    expect(parent.sessionId).toBe("sess-1")

    // Both parent and child can prompt independently on their respective sessions
    let parentReply = ""
    parent.on("stream-event", ({ event }) => {
      if (event.type === "text-delta") parentReply += event.delta
    })
    let childReply = ""
    child.on("stream-event", ({ event }) => {
      if (event.type === "text-delta") childReply += event.delta
    })

    parent.send({ content: "parent hello", role: "user" })
    child.send({ content: "child follow-up", role: "user" })
    await Promise.all([parent.waitIdle(), child.waitIdle()])

    expect(parentReply).toContain("echo(sess-1): parent hello")
    expect(childReply).toContain("echo(fork-2): child follow-up")

    const events = readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(events.some((e) => e.method === "session/fork" && e.parent === "sess-1")).toBe(true)
  })

  test("falls back to session/new + first-turn context excerpt when agent lacks session/fork", async () => {
    const dir = makeTempDir()
    const { logPath, scriptPath } = writeFakeForkAcpAgent(dir, { supportsFork: false })

    const child = new AcpBackend({
      agent: {
        command: [process.execPath, scriptPath],
        id: "custom-no-fork",
        label: "NoFork",
      },
      broker: false,
      cwd: dir,
      extraSystemHint: SIDE_BRANCH_SYSTEM_HINT,
      fallbackContext: "[User]\nAuth flow\n\n[Assistant]\nUses OAuth",
      forkFromSessionId: "sess-parent",
      stateFile: false,
      tools: [],
    })
    cleanups.push(() => child.dispose())
    await child.start()

    expect(child.forkedFromParent).toBe(false)
    expect(child.sessionId).toBe("sess-1")

    child.send({ content: "first question", role: "user" })
    await child.waitIdle()
    child.send({ content: "second question", role: "user" })
    await child.waitIdle()

    const prompts = readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { method: string; text?: string })
      .filter((e) => e.method === "session/prompt")

    expect(prompts.length).toBe(2)
    expect(prompts[0]!.text).toContain("<side_branch_context>")
    expect(prompts[0]!.text).toContain("Context from the main conversation:\n[User]\nAuth flow")
    expect(prompts[0]!.text).toContain("first question")
    // Second turn must not re-inject the context block
    expect(prompts[1]!.text).toBe("second question")
  })

  test("rejects async spawn errors cleanly instead of crashing the parent process", async () => {
    const dir = makeTempDir()
    let caught: unknown
    try {
      await spawnDetachedChecked(join(dir, "definitely-missing-ghostty-binary"), [], { cwd: dir })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
  })

  test("closes tracked external panels via PID files across non-Hyprland platforms", async () => {
    const dir = makeTempDir()
    const pidFile = join(dir, "zaly-btw-pid-test.pid")
    const cleanup = registerBtwPanelPid(pidFile, 424_242)
    expect(existsSync(pidFile)).toBe(true)

    const killed: { pid: number; signal: string }[] = []
    const closed = await closeExternalBtwPanels({
      env: {},
      killPid: (pid, signal) => {
        killed.push({ pid, signal })
      },
      pidFiles: [pidFile],
    })

    expect(closed).toBe(1)
    expect(killed).toEqual([{ pid: 424_242, signal: "SIGTERM" }])
    expect(existsSync(pidFile)).toBe(false)
    cleanup()
  })

  test("enforces read-only permission guard on external ACP and local /btw panels", async () => {
    const dir = makeTempDir()
    const { scriptPath } = writeFakeForkAcpAgent(dir, { supportsFork: true })

    // 1. ACP panel with readOnly: true auto-rejects mutating requests while allowing read requests
    const seenByHandler: string[] = []
    const acp = new AcpBackend({
      agent: { command: [process.execPath, scriptPath], id: "custom-ro", label: "RO" },
      broker: false,
      cwd: dir,
      onPermission: async (req) => {
        seenByHandler.push(req.toolCall?.kind ?? "unknown")
        return { outcome: { optionId: "allow", outcome: "selected" } }
      },
      readOnly: true,
      stateFile: false,
      tools: [],
    })
    cleanups.push(() => acp.dispose())
    await acp.start()

    let out = ""
    acp.on("stream-event", ({ event }) => {
      if (event.type === "text-delta") out += event.delta
    })

    acp.send({ content: "request-write-perm", role: "user" })
    await acp.waitIdle()
    expect(out).toContain("perm:reject")
    expect(seenByHandler).toEqual([])

    out = ""
    acp.send({ content: "request-read-perm", role: "user" })
    await acp.waitIdle()
    expect(out).toContain("perm:allow")
    expect(seenByHandler).toEqual(["read"])

    // 2. Local agent booted from --btw-file enforces readonly preset and drops edit/patch/write
    const handoffPath = writeBtwLaunchFile(
      {
        cwd: dir,
        local: true,
        readOnly: true,
        systemHint: SIDE_BRANCH_SYSTEM_HINT,
        version: 1,
      },
      dir
    )
    const prevCwd = process.cwd()
    const ctx = new CliContext({ btwFile: handoffPath, local: true, mcp: false })
    await ctx.loadConfig()
    expect(process.cwd()).toBe(prevCwd)
    expect(ctx.config.paths.cwd).toBe(dir)
    const { agent } = await loadAgent(ctx)
    cleanups.push(async () => {
      await agent.dispose()
      await ctx.cleanup()
    })

    const resolvedTools = await agent.ctx.tools()
    const toolNames = resolvedTools.map((t) => t.name)
    expect(toolNames).not.toContain("edit")
    expect(toolNames).not.toContain("patch")
    expect(toolNames).not.toContain("write")
  })
})
