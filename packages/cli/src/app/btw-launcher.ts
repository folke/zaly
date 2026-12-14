import type { ChildProcess, SpawnOptions } from "node:child_process"
import type { App } from "./app.ts"

import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { accessSync, constants, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { delimiter, join } from "pathe"
import { SIDE_BRANCH_SYSTEM_HINT } from "../acp/backend.ts"
import { buildMainContextExcerpt, capBtwReasoning } from "./btw.ts"

export const BTW_HYPRLAND_CLASS = "org.omarchy.zaly-btw"
export const BTW_HYPRLAND_SPECIAL_WS = "zaly-btw"
export const BTW_WINDOW_TITLE = "Zaly btw"

const BTW_PAYLOAD_PREFIX = "zaly-btw-"
const BTW_PID_PREFIX = "zaly-btw-pid-"
const HYPRCTL_TIMEOUT_MS = 1500
const OSASCRIPT_TIMEOUT_MS = 1500

const trackedPanelPidFiles = new Set<string>()
const trackedSpawnedPids = new Set<number>()

const STRIPPED_SPAWN_ENV_KEYS = [
  "AGENT",
  "AI_AGENT",
  "CI",
  "KITTY_WINDOW_ID",
  "REX_BLOCK",
  "REX_SESSION",
  "REX_WINDOW",
  "TERM_SESSION_ID",
  "TMUX",
  "TMUX_PANE",
  "WEZTERM_PANE",
  "ZALY",
  "ZALY_CLIENT",
] as const

export type BtwLaunchPayload = {
  agent?: string
  agentCmd?: string
  agentMode?: string
  agentTools?: boolean
  contextExcerpt?: string
  cwd: string
  initialPrompt?: string
  local?: boolean
  localSessionPath?: string
  model?: string
  panelPidFile?: string
  parentAcpSessionId?: string
  readOnly?: boolean
  reasoning?: string
  systemHint?: string
  version: 1
}

export type BtwLaunchTarget =
  | { binary: string; hyprland: boolean; kind: "ghostty-linux" }
  | { appPath?: string; binary?: string; kind: "ghostty-macos" }
  | { kind: "inline" }

export type ScreenFrame = {
  h: number
  w: number
  x: number
  y: number
}

export type MacRightPanelGeometry = {
  cols: number
  heightPx: number
  rows: number
  widthPx: number
  x: number
  y: number
}

export type GhosttyFontHints = {
  adjustCellHeightPct: number
  fontSize: number
  paddingX: number
  paddingY: number
}

type ExecResult = {
  ok: boolean
  stdout: string
}

function execFileQuiet(
  file: string,
  args: readonly string[],
  timeoutMs: number
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(file, [...args], { timeout: timeoutMs }, (error, stdout) => {
      if (error) {
        resolve({ ok: false, stdout: "" })
        return
      }
      resolve({ ok: true, stdout: typeof stdout === "string" ? stdout : String(stdout) })
    })
  })
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutable(
  name: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const pathEnv = env.PATH ?? ""
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    if (isExecutableFile(candidate)) return candidate
  }
  return undefined
}

export function findMacGhosttyApp(
  home = homedir(),
  exists: (p: string) => boolean = existsSync
): string | undefined {
  for (const candidate of [
    "/Applications/Ghostty.app",
    join(home, "Applications", "Ghostty.app"),
  ]) {
    if (exists(candidate)) return candidate
  }
  return undefined
}

/**
 * Strip terminal-multiplexer and headless-detection variables from the child
 * Ghostty environment so the spawned Zaly window always boots as an interactive
 * standalone TUI without hijacking the parent Rex tab or triggering headless mode.
 */
export function buildCleanGhosttyEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...env }
  for (const key of STRIPPED_SPAWN_ENV_KEYS) {
    delete clean[key]
  }
  if (clean.NO_COLOR === "1" && clean.PAGER === "cat") {
    delete clean.NO_COLOR
    delete clean.PAGER
    if (clean.GIT_PAGER === "cat") delete clean.GIT_PAGER
  }
  return clean
}

/**
 * Resolve how to re-invoke the currently running Zaly CLI so a spawned Ghostty
 * panel runs the exact same build/worktree as its parent window.
 */
export function resolveZalySpawnCommand(
  opts: {
    argv?: readonly string[]
    env?: NodeJS.ProcessEnv
    execPath?: string
    exists?: (p: string) => boolean
  } = {}
): string[] {
  const execPath = opts.execPath ?? process.execPath
  const entry = (opts.argv ?? process.argv)[1]
  const exists = opts.exists ?? existsSync
  if (entry && /\.(?:[cm]?js|ts)$/i.test(entry) && exists(entry)) {
    return [execPath, entry]
  }
  if (execPath && exists(execPath) && /(?:^|[/\\])zaly(?:\.exe)?$/i.test(execPath)) {
    return [execPath]
  }
  const fromPath = findExecutable("zaly", opts.env)
  return [fromPath ?? "zaly"]
}

/**
 * Decide whether `/btw` should open a right-docked Ghostty panel or fall back
 * to the inline TUI overlay. Respects `ZALY_BTW_MODE=inline|ghostty` and falls
 * back automatically inside SSH/headless sessions or when Ghostty is absent.
 */
export function detectBtwLaunchTarget(
  opts: {
    env?: NodeJS.ProcessEnv
    exists?: (p: string) => boolean
    findBin?: (name: string, env?: NodeJS.ProcessEnv) => string | undefined
    home?: string
    platform?: NodeJS.Platform
  } = {}
): BtwLaunchTarget {
  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  const findBin = opts.findBin ?? findExecutable
  const exists = opts.exists ?? existsSync
  const home = opts.home ?? homedir()

  const mode = env.ZALY_BTW_MODE?.trim().toLowerCase()
  if (mode === "inline") return { kind: "inline" }

  const inSsh = Boolean(env.SSH_CONNECTION ?? env.SSH_TTY)
  if (inSsh && mode !== "ghostty") return { kind: "inline" }

  if (platform === "linux") {
    const hasGui = Boolean(env.HYPRLAND_INSTANCE_SIGNATURE ?? env.WAYLAND_DISPLAY ?? env.DISPLAY)
    if (!hasGui) return { kind: "inline" }
    const binary = findBin("ghostty", env)
    if (!binary) return { kind: "inline" }
    return {
      binary,
      hyprland: Boolean(env.HYPRLAND_INSTANCE_SIGNATURE),
      kind: "ghostty-linux",
    }
  }

  if (platform === "darwin") {
    const appPath = findMacGhosttyApp(home, exists)
    const binary = appPath ? undefined : findBin("ghostty", env)
    if (!appPath && !binary) return { kind: "inline" }
    return {
      ...(appPath ? { appPath } : {}),
      ...(binary ? { binary } : {}),
      kind: "ghostty-macos",
    }
  }

  return { kind: "inline" }
}

/**
 * Parse relevant font/padding hints from a Ghostty config file so macOS cell
 * width/height estimates closely match the user's actual terminal metrics.
 */
export function parseGhosttyFontHints(raw: string): GhosttyFontHints {
  let fontSize = 12
  let adjustCellHeightPct = 0
  let paddingX = 8
  let paddingY = 8

  for (const line of raw.split(/\r?\n/)) {
    const stripped = line.replace(/#.*$/, "").trim()
    if (!stripped) continue
    const eq = stripped.indexOf("=")
    if (eq === -1) continue
    const key = stripped.slice(0, eq).trim()
    const val = stripped
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "")
    if (key === "font-size") {
      const n = Number.parseFloat(val)
      if (Number.isFinite(n) && n >= 6 && n <= 48) fontSize = n
    } else if (key === "adjust-cell-height") {
      const m = /^(-?\d+(?:\.\d+)?)%$/.exec(val)
      if (m) {
        const pct = Number.parseFloat(m[1]!)
        if (Number.isFinite(pct) && pct >= -40 && pct <= 100) adjustCellHeightPct = pct
      }
    } else if (key === "window-padding-x") {
      const n = Number.parseFloat(val.split(",")[0] ?? "")
      if (Number.isFinite(n) && n >= 0 && n <= 120) paddingX = n
    } else if (key === "window-padding-y") {
      const n = Number.parseFloat(val.split(",")[0] ?? "")
      if (Number.isFinite(n) && n >= 0 && n <= 120) paddingY = n
    }
  }

  return { adjustCellHeightPct, fontSize, paddingX, paddingY }
}

function readMacGhosttyFontHints(home = homedir()): GhosttyFontHints {
  const candidates = [
    join(home, ".config", "ghostty", "config"),
    join(home, "Library", "Application Support", "com.mitchellh.ghostty", "config"),
  ]
  for (const path of candidates) {
    try {
      if (existsSync(path)) {
        return parseGhosttyFontHints(readFileSync(path, "utf8"))
      }
    } catch {}
  }
  return { adjustCellHeightPct: 0, fontSize: 12, paddingX: 8, paddingY: 8 }
}

/**
 * Compute macOS right-panel Ghostty window placement matching Omarchy's
 * `right_panel` (`gemini-explain`) layout: right ~54% on ultrawide screens,
 * right ~55% (min 760px) on laptop screens, keeping the parent thread visible
 * on the left.
 */
export function computeMacRightPanelGeometry(
  frame: ScreenFrame,
  hints: GhosttyFontHints = { adjustCellHeightPct: 0, fontSize: 12, paddingX: 8, paddingY: 8 }
): MacRightPanelGeometry {
  const margin = 16
  const safeW = Math.max(800, Math.floor(frame.w))
  const safeH = Math.max(600, Math.floor(frame.h))

  const leftGap =
    safeW >= 2000
      ? Math.floor(safeW * 0.46)
      : Math.max(
          margin,
          safeW - Math.min(safeW - margin * 2, Math.max(760, Math.floor(safeW * 0.55))) - margin
        )

  const widthPx = Math.max(640, safeW - leftGap - margin)
  const heightPx = Math.max(480, safeH - margin * 2)
  const x = Math.floor(frame.x) + leftGap
  const y = margin

  const cellW = Math.max(5.5, hints.fontSize * 0.6)
  const cellH = Math.max(10, hints.fontSize * 1.35 * (1 + hints.adjustCellHeightPct / 100))
  const titlebarPx = 28

  const cols = Math.max(72, Math.floor((widthPx - hints.paddingX * 2) / cellW))
  const rows = Math.max(24, Math.floor((heightPx - titlebarPx - hints.paddingY * 2) / cellH))

  return { cols, heightPx, rows, widthPx, x, y }
}

async function queryMacVisibleScreenFrame(): Promise<ScreenFrame> {
  const script =
    'ObjC.import("AppKit"); var f = $.NSScreen.mainScreen.visibleFrame; JSON.stringify({x:f.origin.x,y:f.origin.y,w:f.size.width,h:f.size.height});'
  const res = await execFileQuiet(
    "osascript",
    ["-l", "JavaScript", "-e", script],
    OSASCRIPT_TIMEOUT_MS
  )
  if (res.ok && res.stdout.trim()) {
    try {
      const parsed = JSON.parse(res.stdout.trim()) as Partial<ScreenFrame>
      if (
        typeof parsed.w === "number" &&
        typeof parsed.h === "number" &&
        parsed.w > 0 &&
        parsed.h > 0
      ) {
        return {
          h: parsed.h,
          w: parsed.w,
          x: typeof parsed.x === "number" ? parsed.x : 0,
          y: typeof parsed.y === "number" ? parsed.y : 0,
        }
      }
    } catch {}
  }
  return { h: 945, w: 1512, x: 0, y: 0 }
}

export function buildGhosttyLaunchSpec(opts: {
  cwd: string
  handoffPath: string
  macGeometry?: MacRightPanelGeometry
  target: Exclude<BtwLaunchTarget, { kind: "inline" }>
  zalyCmd: readonly string[]
}): { args: string[]; command: string } {
  const zalyArgs = [...opts.zalyCmd, "--btw-file", opts.handoffPath]

  if (opts.target.kind === "ghostty-linux") {
    return {
      args: [
        `--class=${BTW_HYPRLAND_CLASS}`,
        `--working-directory=${opts.cwd}`,
        "--confirm-close-surface=false",
        "-e",
        ...zalyArgs,
      ],
      command: opts.target.binary,
    }
  }

  const geom = opts.macGeometry ?? computeMacRightPanelGeometry({ h: 945, w: 1512, x: 0, y: 0 })
  const ghosttyArgs = [
    `--working-directory=${opts.cwd}`,
    "--window-save-state=never",
    "--quit-after-last-window-closed=true",
    "--confirm-close-surface=false",
    "--keybind=cmd+w=close_window",
    `--window-position-x=${geom.x}`,
    `--window-position-y=${geom.y}`,
    `--window-width=${geom.cols}`,
    `--window-height=${geom.rows}`,
    "-e",
    ...zalyArgs,
  ]

  if (opts.target.appPath) {
    return {
      args: ["-na", opts.target.appPath, "--args", ...ghosttyArgs],
      command: "open",
    }
  }

  return {
    args: ghosttyArgs,
    command: opts.target.binary ?? "ghostty",
  }
}

export function writeBtwLaunchFile(payload: BtwLaunchPayload, dir = tmpdir()): string {
  const path = join(dir, `${BTW_PAYLOAD_PREFIX}${randomUUID()}.json`)
  writeFileSync(path, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 })
  return path
}

export function consumeBtwLaunchFile(path: string): BtwLaunchPayload | undefined {
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch {
    return undefined
  } finally {
    try {
      rmSync(path, { force: true })
    } catch {}
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed as Partial<BtwLaunchPayload>).version !== 1 ||
      typeof (parsed as Partial<BtwLaunchPayload>).cwd !== "string"
    ) {
      return undefined
    }
    return parsed as BtwLaunchPayload
  } catch {
    return undefined
  }
}

type HyprClient = {
  address?: string
  class?: string
  mapped?: boolean
  pid?: number
  workspace?: { id?: number; name?: string }
}

type HyprMonitor = {
  focused?: boolean
  specialWorkspace?: { name?: string }
}

async function listHyprlandBtwClients(): Promise<HyprClient[]> {
  const res = await execFileQuiet("hyprctl", ["clients", "-j"], HYPRCTL_TIMEOUT_MS)
  if (!res.ok || !res.stdout.trim()) return []
  try {
    const parsed = JSON.parse(res.stdout) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (win): win is HyprClient =>
        Boolean(win) &&
        typeof win === "object" &&
        (win as HyprClient).class === BTW_HYPRLAND_CLASS &&
        (win as HyprClient).mapped !== false
    )
  } catch {
    return []
  }
}

async function isHyprlandBtwSpecialVisible(): Promise<boolean> {
  const res = await execFileQuiet("hyprctl", ["monitors", "-j"], HYPRCTL_TIMEOUT_MS)
  if (!res.ok || !res.stdout.trim()) return false
  try {
    const parsed = JSON.parse(res.stdout) as unknown
    if (!Array.isArray(parsed)) return false
    const expected = `special:${BTW_HYPRLAND_SPECIAL_WS}`
    return parsed.some(
      (mon) =>
        Boolean(mon) &&
        typeof mon === "object" &&
        (mon as HyprMonitor).focused === true &&
        (mon as HyprMonitor).specialWorkspace?.name === expected
    )
  } catch {
    return false
  }
}

export function hasHyprlandBtwInSpecialWorkspace(clients: readonly HyprClient[]): boolean {
  const expected = `special:${BTW_HYPRLAND_SPECIAL_WS}`
  return clients.some((win) => win.workspace?.name === expected)
}

/**
 * Toggle an already-open Omarchy `special:zaly-btw` Ghostty panel in 0ms.
 * Only dispatches `toggle_special` when a panel actually lives in
 * `special:zaly-btw`, avoiding toggling an empty special workspace on Hyprland
 * setups that do not define a custom `org.omarchy.zaly-btw` workspace rule.
 */
export async function toggleHyprlandBtwPanel(): Promise<boolean> {
  const clients = await listHyprlandBtwClients()
  if (!hasHyprlandBtwInSpecialWorkspace(clients)) return false
  const res = await execFileQuiet(
    "hyprctl",
    ["dispatch", `hl.dsp.workspace.toggle_special("${BTW_HYPRLAND_SPECIAL_WS}")`],
    HYPRCTL_TIMEOUT_MS
  )
  return res.ok
}

/**
 * Ensure `special:zaly-btw` is visible on the focused monitor (used right after
 * spawning a new panel when an older panel was tucked away in the special slot).
 */
export async function ensureHyprlandBtwPanelVisible(): Promise<void> {
  if (await isHyprlandBtwSpecialVisible()) return
  await execFileQuiet(
    "hyprctl",
    ["dispatch", `hl.dsp.workspace.toggle_special("${BTW_HYPRLAND_SPECIAL_WS}")`],
    HYPRCTL_TIMEOUT_MS
  )
}

/** Allocate a per-panel PID file path so `/btw --close` works on macOS and non-Hyprland Linux too. */
export function allocateBtwPanelPidFile(dir = tmpdir()): string {
  const path = join(dir, `${BTW_PID_PREFIX}${randomUUID()}.pid`)
  trackedPanelPidFiles.add(path)
  return path
}

/** Register the live child Zaly PID inside its panel PID file and return a cleanup callback. */
export function registerBtwPanelPid(pidFile: string, pid = process.pid): () => void {
  try {
    writeFileSync(pidFile, `${pid}\n`, { encoding: "utf8", mode: 0o600 })
  } catch {}
  return () => {
    try {
      rmSync(pidFile, { force: true })
    } catch {}
  }
}

/**
 * Spawn a detached process and await either the `spawn` or `error` event so
 * asynchronous launch failures (ENOENT, bad interpreter, vanished cwd) reject
 * cleanly instead of crashing the parent process with an unhandled `error`.
 */
export function spawnDetachedChecked(
  command: string,
  args: readonly string[],
  opts: Omit<SpawnOptions, "detached" | "stdio">
): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    let settled = false
    let child: ChildProcess
    try {
      child = spawn(command, [...args], {
        ...opts,
        detached: true,
        stdio: "ignore",
      })
    } catch (error) {
      reject(error)
      return
    }
    const onSpawn = () => {
      if (settled) return
      settled = true
      child.off("error", onError)
      child.unref()
      resolve(child)
    }
    const onError = (error: Error) => {
      if (settled) return
      settled = true
      child.off("spawn", onSpawn)
      reject(error)
    }
    child.once("spawn", onSpawn)
    child.once("error", onError)
  })
}

/** Close all open Omarchy `org.omarchy.zaly-btw` panels. Returns closed count. */
export async function closeHyprlandBtwPanels(): Promise<number> {
  const clients = await listHyprlandBtwClients()
  if (clients.length === 0) return 0
  let closed = 0
  const seenPids = new Set<number>()
  for (const client of clients) {
    if (typeof client.pid !== "number" || client.pid <= 1 || seenPids.has(client.pid)) continue
    seenPids.add(client.pid)
    try {
      process.kill(client.pid, "SIGTERM")
      closed += 1
    } catch {}
  }
  return closed
}

/**
 * Close external `/btw` panels tracked by this process (works across macOS,
 * non-Hyprland Linux, and Hyprland) plus any remaining Omarchy Hyprland panels.
 */
export async function closeExternalBtwPanels(
  opts: {
    env?: NodeJS.ProcessEnv
    killPid?: (pid: number, signal: NodeJS.Signals) => void
    pidFiles?: Iterable<string>
  } = {}
): Promise<number> {
  const killPid = opts.killPid ?? ((pid, sig) => process.kill(pid, sig))
  const seenPids = new Set<number>()
  let closed = 0

  const pidFiles = opts.pidFiles ? [...opts.pidFiles] : [...trackedPanelPidFiles]
  for (const pidFile of pidFiles) {
    let raw = ""
    try {
      raw = readFileSync(pidFile, "utf8").trim()
    } catch {
      if (!opts.pidFiles) trackedPanelPidFiles.delete(pidFile)
      continue
    }
    const pid = Number.parseInt(raw, 10)
    if (Number.isInteger(pid) && pid > 1 && !seenPids.has(pid)) {
      seenPids.add(pid)
      try {
        killPid(pid, "SIGTERM")
        closed += 1
      } catch {}
    }
    try {
      rmSync(pidFile, { force: true })
    } catch {}
    if (!opts.pidFiles) trackedPanelPidFiles.delete(pidFile)
  }

  if (!opts.pidFiles) {
    for (const pid of trackedSpawnedPids) {
      if (pid <= 1 || seenPids.has(pid)) continue
      seenPids.add(pid)
      try {
        killPid(pid, "SIGTERM")
        closed += 1
      } catch {}
    }
    trackedSpawnedPids.clear()
  }

  const env = opts.env ?? process.env
  if (process.platform === "linux" && env.HYPRLAND_INSTANCE_SIGNATURE) {
    closed += await closeHyprlandBtwPanels()
  }

  return closed
}

export async function prepareBtwLaunchPayload(
  app: App,
  opts: { initialPrompt?: string } = {}
): Promise<BtwLaunchPayload> {
  const cwd = app.acp?.cwd ?? app.state.cwd
  const trimmedPrompt = opts.initialPrompt?.trim()
  const initialPrompt = trimmedPrompt && trimmedPrompt.length > 0 ? trimmedPrompt : undefined

  if (app.acp) {
    const acp = app.acp
    const excerpt = buildMainContextExcerpt(app)
    const model = acp.currentModelId ?? app.ctx.flags.model
    const reasoning = capBtwReasoning(
      acp.currentReasoningId ?? app.ctx.flags.reasoning,
      acp.listReasoningLevels().map((r) => r.id)
    )
    const agentMode = acp.currentModeId ?? app.ctx.flags.agentMode
    const agentTools = acp.bridgeTools.length > 0
    return {
      agent: acp.agent.id,
      ...(app.ctx.flags.agentCmd ? { agentCmd: app.ctx.flags.agentCmd } : {}),
      ...(agentMode ? { agentMode } : {}),
      agentTools,
      ...(excerpt ? { contextExcerpt: excerpt } : {}),
      cwd,
      ...(initialPrompt ? { initialPrompt } : {}),
      ...(model ? { model } : {}),
      ...(acp.sessionId ? { parentAcpSessionId: acp.sessionId } : {}),
      readOnly: true,
      ...(reasoning ? { reasoning } : {}),
      systemHint: SIDE_BRANCH_SYSTEM_HINT,
      version: 1,
    }
  }

  // Built-in local Zaly: fork the live Session into a fresh managed JSONL file
  // so the spawned Ghostty panel replays the full parent history cleanly without
  // mutating the main session.
  const { loadSession } = await import("@zaly/agent/session")
  const sideSession = await loadSession({ workspace: cwd })
  let localSessionPath: string | undefined
  try {
    await app.agent.session.fork(sideSession)
    localSessionPath = sideSession.path
  } finally {
    await sideSession.close()
  }

  const model = app.agent.model?.id ?? app.ctx.flags.model
  const reasoning = capBtwReasoning(app.agent.ctx.reasoning)
  return {
    cwd,
    ...(initialPrompt ? { initialPrompt } : {}),
    local: true,
    ...(localSessionPath ? { localSessionPath } : {}),
    ...(model ? { model } : {}),
    readOnly: true,
    reasoning,
    systemHint: SIDE_BRANCH_SYSTEM_HINT,
    version: 1,
  }
}

export type ExternalBtwLaunchResult =
  | { kind: "fallback" }
  | { kind: "launched"; target: "ghostty-linux" | "ghostty-macos" }
  | { kind: "toggled"; target: "ghostty-linux" }

/**
 * Open or toggle the external Ghostty right-panel `/btw` window.
 * Returns `{ kind: "fallback" }` when Ghostty is unavailable so callers can
 * transparently drop back to the inline TUI overlay.
 */
export async function launchExternalBtw(
  app: App,
  opts: { forceNew?: boolean; initialPrompt?: string } = {}
): Promise<ExternalBtwLaunchResult> {
  const target = detectBtwLaunchTarget({ env: app.ctx.systemEnv })
  if (target.kind === "inline") return { kind: "fallback" }

  const trimmedPrompt = opts.initialPrompt?.trim()

  // On Omarchy/Hyprland, bare `/btw` or `Alt-b` toggles an already-open right
  // panel in 0ms instead of spawning duplicate windows.
  if (target.kind === "ghostty-linux" && target.hyprland && !opts.forceNew && !trimmedPrompt) {
    if (await toggleHyprlandBtwPanel()) {
      return { kind: "toggled", target: "ghostty-linux" }
    }
  }

  const payload = await prepareBtwLaunchPayload(app, { initialPrompt: trimmedPrompt })
  const panelPidFile = allocateBtwPanelPidFile()
  payload.panelPidFile = panelPidFile
  const handoffPath = writeBtwLaunchFile(payload)
  const zalyCmd = resolveZalySpawnCommand({ env: app.ctx.systemEnv })

  let macGeometry: MacRightPanelGeometry | undefined
  if (target.kind === "ghostty-macos") {
    const frame = await queryMacVisibleScreenFrame()
    macGeometry = computeMacRightPanelGeometry(frame, readMacGhosttyFontHints())
  }

  const spec = buildGhosttyLaunchSpec({
    cwd: payload.cwd,
    handoffPath,
    macGeometry,
    target,
    zalyCmd,
  })

  try {
    const child = await spawnDetachedChecked(spec.command, spec.args, {
      cwd: payload.cwd,
      env: buildCleanGhosttyEnv(app.ctx.systemEnv),
    })
    if (target.kind === "ghostty-linux" && !target.hyprland && typeof child.pid === "number") {
      const spawnedPid = child.pid
      trackedSpawnedPids.add(spawnedPid)
      child.once("exit", () => trackedSpawnedPids.delete(spawnedPid))
    }
  } catch (error) {
    trackedPanelPidFiles.delete(panelPidFile)
    try {
      rmSync(handoffPath, { force: true })
    } catch {}
    throw error
  }

  return { kind: "launched", target: target.kind }
}
