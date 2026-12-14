import type { OAuthSecret } from "./manager.ts"
import type { OAuthToken } from "./oauth/types.ts"

import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { promisify } from "node:util"
import { buildCodexHeaders, decodeJwt } from "./openai-codex.ts"

const execFileAsync = promisify(execFile)

function joinPath(...parts: string[]): string {
  return parts
    .map((part, idx) => (idx === 0 ? part.replace(/[/\\]+$/, "") : part.replace(/^[/\\]+|[/\\]+$/g, "")))
    .filter(Boolean)
    .join("/")
}

export type CcswapWindow = {
  id?: string
  pct?: number | null
  resetsAt?: string | null
}

export type CcswapCodexAccount = {
  active?: boolean
  disabled?: boolean
  email?: string
  number?: number | string
  standby?: boolean
  usageStatus?: string
  windows?: CcswapWindow[]
}

export type CodexCcswapRunner = (
  cmd: string,
  args: string[],
  timeoutMs: number
) => Promise<{ exitCode: number; stdout: string }>

export type SwitchCodexViaCcswapOptions = {
  ccswapBin?: string
  codexAuthPath?: string
  now?: number
  runner?: CodexCcswapRunner
  triedIds?: ReadonlySet<string>
}

export type SwitchCodexViaCcswapResult = {
  accountId: string
  accountLabel: string
  secret: OAuthSecret
}

function defaultCodexAuthPath(): string {
  const codexHome = process.env.CODEX_HOME?.trim()
  const base = codexHome && codexHome.length > 0 ? codexHome : joinPath(homedir(), ".codex")
  return joinPath(base, "auth.json")
}

function findCcswapBin(explicit?: string): string | undefined {
  if (explicit) return explicit
  const local = joinPath(homedir(), ".local", "bin", "ccswap")
  if (existsSync(local)) return local
  return "ccswap"
}

const defaultRunner: CodexCcswapRunner = async (cmd, args, timeoutMs) => {
  try {
    const { stdout } = await execFileAsync(cmd, args, {
      encoding: "utf8",
      timeout: timeoutMs,
    })
    return { exitCode: 0, stdout }
  } catch (error) {
    const e = error as { code?: number | string; stdout?: string }
    const exitCode = typeof e.code === "number" ? e.code : 1
    return { exitCode, stdout: typeof e.stdout === "string" ? e.stdout : "" }
  }
}

function windowExhausted(win: CcswapWindow, nowMs: number): boolean {
  if (typeof win.pct !== "number") return false
  if (win.pct < 99) return false
  if (!win.resetsAt) return true
  const resets = Date.parse(win.resetsAt)
  return Number.isNaN(resets) ? true : resets > nowMs
}

function accountKey(acc: CcswapCodexAccount): string {
  if (typeof acc.email === "string" && acc.email.length > 0) return acc.email
  if (acc.number !== undefined) return String(acc.number)
  return ""
}

/**
 * Pick a spare non-active Codex account from `ccswap list --provider codex --json`.
 * Prefers accounts whose windows clearly show room, falling back to an untried
 * account when `ccswap` could not fetch live usage (`usageStatus === "unavailable"`).
 */
export function pickNextCodexSlot(
  accounts: readonly CcswapCodexAccount[],
  opts: { now?: number; triedIds?: ReadonlySet<string> } = {}
): CcswapCodexAccount | undefined {
  const now = opts.now ?? Date.now()
  const tried = opts.triedIds
  const eligible = accounts.filter((a) => {
    if (a.active || a.disabled || a.standby) return false
    if (a.number === undefined) return false
    const key = accountKey(a)
    if (tried && key && (tried.has(key) || tried.has(`slot:${String(a.number)}`))) return false
    return true
  })

  const withRoom: { acc: CcswapCodexAccount; maxPct: number }[] = []
  const unknownFallback: CcswapCodexAccount[] = []

  for (const acc of eligible) {
    const wins = (acc.windows ?? []).filter((w) => typeof w.pct === "number")
    if (wins.length === 0) {
      unknownFallback.push(acc)
      continue
    }
    if (!wins.some((w) => windowExhausted(w, now))) {
      const maxPct = Math.max(...wins.map((w) => w.pct ?? 0))
      withRoom.push({ acc, maxPct })
    }
  }

  if (withRoom.length > 0) {
    withRoom.sort((a, b) => a.maxPct - b.maxPct)
    return withRoom[0]!.acc
  }
  return unknownFallback[0]
}

/**
 * Read the currently active Codex CLI OAuth credentials from `~/.codex/auth.json`
 * and convert them into Zaly's `OAuthSecret` shape for `openai-codex`.
 */
export function readCodexCliAuth(authPath = defaultCodexAuthPath()): OAuthSecret | undefined {
  if (!existsSync(authPath)) return undefined
  let parsed: {
    tokens?: {
      access_token?: string
      account_id?: string
      id_token?: string
      refresh_token?: string
    }
  }
  try {
    parsed = JSON.parse(readFileSync(authPath, "utf8")) as typeof parsed
  } catch {
    return undefined
  }
  const tokens = parsed.tokens
  const access = tokens?.access_token
  if (typeof access !== "string" || !access) return undefined
  const refresh =
    typeof tokens.refresh_token === "string" && tokens.refresh_token
      ? tokens.refresh_token
      : undefined
  const jwt = decodeJwt(access)
  const expSec = typeof jwt?.exp === "number" ? jwt.exp : undefined
  const expires = expSec ? expSec * 1000 : Date.now() + 3_600_000
  const token: OAuthToken = {
    access,
    expires,
    ...(refresh ? { refresh } : {}),
  }
  let headers: Record<string, string> | undefined
  try {
    headers = buildCodexHeaders(token, tokens.account_id)
  } catch {
    headers = undefined
  }
  return {
    ...(headers ? { headers } : {}),
    key: access,
    token,
    type: "oauth",
  }
}

/**
 * On-demand (never polling) Codex account switch via `ccswap codex switch <slot>`,
 * followed by reading the newly active `~/.codex/auth.json` into a Zaly `OAuthSecret`.
 */
export async function switchCodexViaCcswap(
  opts: SwitchCodexViaCcswapOptions = {}
): Promise<SwitchCodexViaCcswapResult | undefined> {
  const bin = findCcswapBin(opts.ccswapBin)
  if (!bin) return undefined
  const runner = opts.runner ?? defaultRunner
  const listed = await runner(bin, ["list", "--provider", "codex", "--json"], 20_000)
  if (listed.exitCode !== 0 || !listed.stdout.trim()) return undefined

  let doc: unknown
  try {
    doc = JSON.parse(listed.stdout)
  } catch {
    return undefined
  }
  const container =
    typeof doc === "object" && doc !== null && "codex" in doc
      ? (doc as { codex?: unknown }).codex
      : doc
  let accounts: CcswapCodexAccount[] = []
  if (Array.isArray(container)) {
    accounts = container as CcswapCodexAccount[]
  } else if (
    typeof container === "object" &&
    container !== null &&
    Array.isArray((container as { accounts?: unknown }).accounts)
  ) {
    accounts = (container as { accounts: CcswapCodexAccount[] }).accounts
  }

  const target = pickNextCodexSlot(accounts, { now: opts.now, triedIds: opts.triedIds })
  if (target?.number === undefined) return undefined

  const switched = await runner(bin, ["codex", "switch", String(target.number)], 30_000)
  if (switched.exitCode !== 0) return undefined

  const secret = readCodexCliAuth(opts.codexAuthPath)
  if (!secret) return undefined

  const slotKey = `slot:${String(target.number)}`
  const key = accountKey(target)
  const accountId = key.length > 0 ? key : slotKey
  const accountLabel =
    typeof target.email === "string" && target.email.length > 0
      ? target.email
      : `slot #${String(target.number)}`
  return { accountId, accountLabel, secret }
}
