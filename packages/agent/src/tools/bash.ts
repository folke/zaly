import type { SandboxViolationEvent } from "@anthropic-ai/sandbox-runtime"
import type { MetaPart, TextPart, ToolContext } from "@zaly/ai"
import type { Spawn } from "@zaly/shared/process"

import { defineTool, Type } from "@zaly/ai"
import { normPath, randomHash } from "@zaly/shared"
import { bash, bufferedTailStream, ProxyStream, TextStream } from "@zaly/shared/process"
import { cleanTextTui, countNewlines } from "@zaly/shared/text"
import { throttle } from "@zaly/shared/throttle"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { Sandbox } from "../utils/sandbox.ts"
import { truncate } from "../utils/truncate.ts"

export type BashTool = typeof bashTool
export type BashToolMeta = {
  durationMs?: number
  status?: "exited" | "running"
  code?: number
  killReason?: string
  truncated?: { fullOutputPath: string; totalLines: number }
  possibleViolations?: boolean
  violations?: SandboxViolationEvent[]
}

/**
 * Run a bash command and capture its output.
 *
 * Lifecycle is fully owned by the Tasks harness:
 *
 *  - `call()` resolves only after execution and log flushing finish.
 *  - Bounded replacement snapshots go through `ctx.update`; Tasks owns
 *    the grace window, backgrounding, polling, and completion messages.
 *  - `timeout` is a real kill deadline (default: ten minutes).
 *
 * Output truncation — large outputs are summarised inline as head + tail
 * (split from `limit`). Only when truncation actually fires does
 * the tool flush the captured bytes to a per-spawn log file under
 * `tmpdir()/zaly-bash/` and surface `truncated.fullOutputPath`; small
 * outputs that fit inline never touch disk. The model can `read({ path })`
 * the surfaced log to inspect the full bytes.
 *
 * Cancellation — `ctx.signal` (agent abort) propagates to the spawn.
 * `task_stop(id)` aborts the task's signal, which aborts the spawn.
 */
const DEFAULT_TIMEOUT_MS = 600_000 // 10 min — real kill deadline
const DEFAULT_MAX_BUFFER = 5 * 1024 * 1024 // 5 MB

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const bashTool = defineTool({
  name: "bash",
  desc:
    "Run a bash command. Returns its output once the command exits, or a " +
    "partial snapshot if the command is still running after the harness's " +
    "grace window — in that case the eventual result arrives as a system " +
    "message. Its result then arrives automatically when it finishes; use " +
    "`task_poll` to peek at output, `task_stop` to terminate one. `timeout` " +
    "is a real kill deadline.",
  params: () =>
    Type.Object({
      command: Type.String({ description: "The shell command to run, evaluated by `bash -c`." }),
      description: Type.Optional(
        Type.String({
          description:
            "Short, human-readable description of what this command does. " +
            "Shown to the user in the TUI alongside the command. Keep it under " +
            "~10 words. Don't restate the command itself — describe the intent " +
            '(e.g. "check the test suite passes", not "run bun test").',
        })
      ),
      limit: Type.Optional(
        Type.Integer({
          default: 200,
          description:
            "Cap on lines kept inline in the result. Split as head + tail " +
            "(half each). Lower for commands you only need pass/fail on " +
            "(`limit: 20`); raise when middle output matters. Output " +
            "above the cap is elided in the inline result, but the full " +
            "log is always written to disk and surfaced as " +
            "`truncated.fullOutputPath` — `read` it if you need to dig deeper.",
          minimum: 1,
        })
      ),
      timeout: Type.Optional(
        Type.Integer({
          default: DEFAULT_TIMEOUT_MS,
          description:
            "Kill deadline in ms. The process IS killed when this elapses (SIGTERM → SIGKILL).",
          minimum: 1,
        })
      ),
    }),

  async call(
    args,
    ctx: ToolContext
  ): Promise<{ content: (MetaPart | TextPart)[]; meta: BashToolMeta }> {
    const cwd = normPath(ctx.cwd)
    const timeout = args.timeout
    const startedAt = Date.now()

    // Buffer in memory; only flip to disk if a snapshot reports the
    // output exceeded the inline cap.
    // The stream may receive data before spawn() resolves.
    // oxlint-disable-next-line prefer-const
    let proc: Spawn<string, string> | undefined
    let live = true
    const publish = throttle(() => {
      if (live && proc && !proc.done)
        ctx.update?.(
          snapshot({
            cursor,
            logPath,
            maxLines: args.limit ?? 200,
            proc,
            startedAt,
            violations: sandbox.violations,
          })
        )
    }, 100)
    const { stream, startTailing } = bufferedTailStream(
      new ProxyStream(new TextStream(), { add: () => publish() })
    )
    const logState: { path?: string } = {}
    const logPath = (): string => {
      if (!logState.path) {
        logState.path = join(
          ctx.sessionDir ?? join(tmpdir(), "zaly-bash"),
          `bash-${randomHash()}.log`
        )
        startTailing(logState.path)
      }
      return logState.path
    }

    const shell = ctx.bash ?? bash()
    const manager = ctx.permissions ? undefined : await ctx.agent?.ctx.permissions()
    const permissions = ctx.permissions ?? manager?.toolPermissions()
    const policy = await permissions?.shell(cwd, Sandbox.unavailable)
    ctx.signal?.throwIfAborted()
    const sandbox = new Sandbox({
      cmd: args.command,
      logger: ctx.agent?.ctx.opts.logger?.child("sandbox"),
      policy,
    })
    const cursor = { combined: 0 }
    proc = await sandbox.spawn({
      bash: shell,
      cwd,
      env: ctx.env,
      maxBuffer: DEFAULT_MAX_BUFFER,
      signal: ctx.signal,
      stderr: stream,
      stdout: stream,
      timeout,
    })
    let delivered = 0
    let deliveredViolations = 0
    let finishedAt: number | undefined
    ctx.onPoll?.(() => {
      const end = proc.stdout.length
      const result = snapshot({
        cursor,
        finishedAt,
        logPath,
        maxLines: args.limit ?? 200,
        offset: delivered,
        proc,
        startedAt,
        violations: sandbox.violations.slice(deliveredViolations),
      })
      delivered = end
      deliveredViolations = sandbox.violations.length
      return result
    })
    try {
      publish()
      await sandbox.done
      finishedAt = Date.now()
      live = false
      const result = snapshot({
        cursor,
        finishedAt,
        logPath,
        maxLines: args.limit ?? 200,
        proc,
        startedAt,
        violations: sandbox.violations,
      })
      return result
    } finally {
      live = false
      await stream.close?.()
    }
  },
})

// ── Internals ─────────────────────────────────────────────────────────

interface SnapshotOpts {
  proc: Spawn<string, string>
  startedAt: number
  /** Lazily allocate the log path on first call — flips
   *  bufferedTailStream into tailing mode so subsequent chunks land on
   *  disk too. Idempotent. */
  logPath: () => string
  cursor: { combined: number; truncated?: boolean; newlines?: number }
  maxLines: number
  violations: readonly SandboxViolationEvent[]
  /** Model delivery starts at the unread character offset; live snapshots omit it. */
  offset?: number
  finishedAt?: number
}

/** Build a bounded replacement snapshot; only newline counting advances a cursor. */
function snapshot({
  proc,
  startedAt,
  logPath,
  cursor,
  maxLines,
  violations,
  offset = 0,
  finishedAt,
}: SnapshotOpts): {
  content: (MetaPart | TextPart)[]
  meta: BashToolMeta
} {
  const stdout = proc.stdout
  cursor.newlines = (cursor.newlines ?? 0) + countNewlines(stdout.slice(cursor.combined))
  cursor.combined = stdout.length
  const totalLines = cursor.newlines + (stdout.length > 0 && !stdout.endsWith("\n") ? 1 : 0)

  // Keep formatting work bounded even when the captured log grows large.
  const unread = stdout.slice(offset)
  const clipped = unread.length > 100_000
  const window = clipped
    ? `${unread.slice(0, 50_000)}\n [ … omitted output; see full log]\n${unread.slice(-50_000)}`
    : unread
  const summary = truncate(cleanTextTui(window), { maxLines, strategy: "head+tail" })
  if (clipped) {
    summary.text = summary.text.replace(
      / \[ … truncated \d+ lines\]/,
      " [ … truncated output; see full log]"
    )
  }
  if (clipped || summary.truncated) cursor.truncated = true
  const status: "exited" | "running" = proc.done ? "exited" : "running"
  const meta: BashToolMeta = {
    durationMs: (finishedAt ?? Date.now()) - startedAt,
    status,
  }
  if (status === "exited") {
    meta.code = proc.exitCode ?? -1
    if (proc.killReason) meta.killReason = proc.killReason
  }

  if (cursor.truncated) {
    const log = logPath()
    meta.truncated = {
      fullOutputPath: log,
      totalLines,
    }
  }

  const parts: (MetaPart | TextPart)[] = [{ data: meta, tag: "bash", type: "meta" }]
  if (summary.text !== "") parts.push({ text: summary.text, type: "text" })
  if (violations.length) {
    meta.possibleViolations = process.platform === "linux"
    meta.violations = [...violations]
    const lines = violations.slice(0, 3).map(({ line }) => cleanTextTui(line))
    if (violations.length > 3) lines.push(`+${violations.length - 3} more`)
    parts.push({
      data: lines.join("\n"),
      tag: meta.possibleViolations ? "possible-sandbox-violations" : "sandbox-violations",
      type: "meta",
    })
  }
  return { content: parts, meta }
}
