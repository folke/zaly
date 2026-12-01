import type { SandboxViolationEvent } from "@anthropic-ai/sandbox-runtime"
import type { MetaPart, Streamable, TextPart, ToolContext, ToolResult } from "@zaly/ai"

import { defineTool } from "@zaly/ai"
import { normPath, randomHash } from "@zaly/shared"
import { bash, bufferedTailStream, Spawn, TextStream } from "@zaly/shared/process"
import { cleanTextTui } from "@zaly/shared/text"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { Type } from "typebox"
import { sandboxShell } from "../utils/sandbox.ts"
import { truncate } from "../utils/truncate.ts"

export type BashTool = typeof bashTool
export type BashToolMeta = {
  possibleViolations?: boolean
  violations?: SandboxViolationEvent[]
}

/**
 * Run a bash command and capture its output.
 *
 * Lifecycle is fully owned by the Tasks harness:
 *
 *  - The tool returns a `Streamable` immediately. Tasks races its `done`
 *    against a grace window. Sub-grace commands appear synchronous to the
 *    model; longer ones promote to a background task and the model gets
 *    a partial snapshot now plus a system-message completion later.
 *  - There's no blocking wait: a backgrounded command's result arrives
 *    automatically as a `task-done` system message. `task_poll` peeks at
 *    incremental output, `task_stop` aborts, and `wakeup` covers
 *    poll-cadence re-checks. (No more bash_wait / bash_kill — the generic
 *    surface covers it.)
 *  - `timeout` is now a real kill deadline. The Spawn aborts itself when
 *    it elapses; the streamable's `done` resolves with `killReason: "timeout"`
 *    in the snapshot. Defaults to 10 minutes (long enough for builds, tests,
 *    installs); pass shorter for tighter deadlines.
 *
 * Output truncation — large outputs are summarised inline as head + tail
 * (split from `limit`). Only when truncation actually fires does
 * the tool flush the captured bytes to a per-spawn log file under
 * `tmpdir()/zaly-bash/` and surface `truncated.fullOutputPath`; small
 * outputs that fit inline never touch disk. The model can `read({ path })`
 * the surfaced log to inspect the full bytes.
 *
 * Cancellation — `ctx.signal` (agent abort) propagates to the spawn.
 * `task_stop(id)` calls the streamable's `abort()`, which aborts the spawn.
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
  params: Type.Object({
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

  async call(args, ctx: ToolContext<BashToolMeta>): Promise<Streamable> {
    const cwd = normPath(ctx.cwd)
    const timeout = args.timeout
    const startedAt = Date.now()

    // Buffer in memory; only flip to disk if a snapshot reports the
    // output exceeded the inline cap.
    const { stream, startTailing } = bufferedTailStream(new TextStream())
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
    const policy = ctx.permissions ? await ctx.permissions.shell(cwd) : manager?.shell(cwd)
    const sandbox = policy
      ? await sandboxShell(args.command, { cwd, policy, shell, signal: ctx.signal })
      : undefined
    let proc: Spawn<string, string>
    try {
      proc = new Spawn(sandbox?.argv[0] ?? args.command, sandbox?.argv.slice(1) ?? [], {
        bash: sandbox ? undefined : shell,
        cwd,
        env: sandbox?.env,
        maxBuffer: DEFAULT_MAX_BUFFER,
        signal: ctx.signal,
        stderr: stream,
        stdout: stream,
        timeout,
      })
    } catch (error) {
      await sandbox?.close()
      throw error
    }
    const violations = new Map<string, SandboxViolationEvent>()
    const record = (event: SandboxViolationEvent) => {
      if (!violations.has(event.line)) violations.set(event.line, event)
    }
    let reported = false
    const done = proc.result
      .then(
        () => undefined,
        () => undefined
      )
      .then(async () => {
        if (!sandbox) return
        try {
          for (const event of sandbox.violations()) record(event)
        } finally {
          await sandbox.close()
        }
      })
      .catch((error: unknown) => {
        record({ line: `Sandbox cleanup failed: ${String(error)}`, timestamp: new Date() })
      })

    const cursor = { combined: 0 }

    return {
      abort: () => {
        if (!proc.done) proc.abort({ delay: 5000 })
      },
      done,
      // Non-consuming check used by heartbeats: is there incremental
      // output the model hasn't seen since the last `poll()`? Lets the
      // heartbeat flag this task with `*new*` without advancing the
      // cursor (which would consume the bytes for any later poll).
      hasNew: () => proc.stdout.length > cursor.combined,
      poll: () => {
        const result = snapshot({ cursor, logPath, maxLines: args.limit ?? 200, proc, startedAt })
        if (!violations.size) return result
        if (!reported && Array.isArray(result.content)) {
          reported = true
          const lines = [...violations.keys()].slice(0, 3).map((line) => cleanTextTui(line))
          if (violations.size > 3) lines.push(`+${violations.size - 3} more`)
          result.content.push({
            data: lines.join("\n"),
            tag:
              process.platform === "linux" ? "possible-sandbox-violations" : "sandbox-violations",
            type: "meta",
          })
        }
        return {
          ...result,
          meta: {
            possibleViolations: process.platform === "linux",
            violations: [...violations.values()],
          },
        }
      },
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
  cursor: { combined: number }
  maxLines: number
}

/** Build the current `ToolResult` snapshot for a running or exited bash
 *  command. Slices incremental output since the last poll, summarises
 *  it head+tail, and stamps a `<bash>` MetaPart with status info. */
function snapshot({
  proc,
  startedAt,
  logPath,
  cursor,
  maxLines,
}: SnapshotOpts): ToolResult & { running: boolean } {
  // Slice incremental combined output since the cursor and advance.
  let text = proc.stdout.slice(cursor.combined)
  cursor.combined += text.length // cursor is over bytes, not cleaned text

  // clean text, but keep styles. Styles are stripped in the provider
  // content transform pipelines
  text = cleanTextTui(text)

  const status: "exited" | "running" = proc.done ? "exited" : "running"
  const meta: Record<string, unknown> = {
    durationMs: Date.now() - startedAt,
    status,
  }
  if (status === "exited") {
    meta.code = proc.exitCode ?? -1
    if (proc.killReason) meta.killReason = proc.killReason
  }

  const summary = truncate(text, { maxLines, strategy: "head+tail" })
  if (summary.truncated) {
    const log = logPath()
    meta.truncated = {
      fullOutputPath: log,
      totalLines: summary.origLines,
    }
  }

  const parts: (MetaPart | TextPart)[] = [{ data: meta, tag: "bash", type: "meta" }]
  if (summary.text !== "") parts.push({ text: summary.text, type: "text" })

  return {
    content: parts,
    isError: false,
    running: !proc.done,
  }
}
