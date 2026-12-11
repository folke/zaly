import type { MetaPart, TextPart, ToolContext } from "@zaly/ai"

import { AiError, defineTool, stringifyContent, Type } from "@zaly/ai"
import { throttle } from "@zaly/shared/throttle"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { uuidv7 } from "../utils/uuid.ts"

/**
 * Spawn a subagent — a fresh `Agent` instance running on the same model
 * with the same permissions, given a focused task and a curated tool
 * list (the parent's, minus the subagent tool itself when the child
 * would otherwise hit `maxDepth`).
 *
 * Publishes progress snapshots while the harness's grace-window machinery
 * promotes long-running subagents to background tasks: the parent gets a
 * placeholder, the model sees task-list / heartbeat updates, and the
 * final assistant message lands as a `task-done` system inject when the
 * child stops naturally.
 *
 * Persistence: each subagent gets its own JSONL session file under
 * `tmpdir`, keyed by id. The final `<subagent>` MetaPart references the
 * path so the parent can re-load the full conversation if it needs more
 * than the surface answer.
 *
 * Auth: the spawned `Agent` shares the parent's `PermissionManager`
 * instance — same project root, same rules. (We don't deep-copy yet; if a
 * subagent legitimately needs a tighter scope, that's a future option.)
 */

export type SubagentMeta = {
  id: string
  depth: number
  durationMs?: number
  sessionPath: string
  /** Lifecycle state — visible to the model in the `<subagent>` MetaPart
   *  so it can tell a partial running snapshot apart from a final
   *  answer. `running` snapshots accompany text that's still streaming;
   *  `done` snapshots carry the final assistant message. */
  status: "running" | "done"
  /** Stop reason when the child has finished — `"natural"` for a clean
   *  finish, anything else surfaces in the parent's `<subagent>` block
   *  so the model can see *why* the answer might be incomplete. */
  stop?: string
  /** Aggregate token usage across the child's whole run. */
  usage?: { input: number; output: number }
}

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const subagentTool = defineTool({
  name: "subagent",
  desc:
    "Spawn a focused subagent with the same model and permissions. Use " +
    "for tasks that benefit from a clean context window: deep code " +
    "exploration, multi-step research, or anything where dragging the " +
    "intermediate steps through your own context would be expensive. The " +
    "subagent's final answer comes back as the result; full transcript is " +
    "available at the returned `sessionPath` if you need more detail.",
  parallel: true,
  params: () =>
    Type.Object({
      description: Type.String({
        description:
          "Short description of what the subagent should do. Shown to the " +
          "user in the TUI. Keep under ~10 words.",
      }),
      prompt: Type.String({
        description:
          "System prompt for the subagent — defines its role and constraints. " +
          "The subagent does NOT inherit your system prompt; spell out what " +
          "it needs to know.",
      }),
      task: Type.String({
        description:
          "The actual task the subagent should perform, as if you were sending " +
          "it as a user message. Be specific about the deliverable.",
      }),
    }),

  async call(
    args,
    ctx: ToolContext
  ): Promise<
    | { content: (MetaPart | TextPart)[]; meta: SubagentMeta }
    | { error: AiError; meta: SubagentMeta }
  > {
    const parent = ctx.agent
    if (!parent) {
      throw new AiError({
        code: "MISSING_TOOL_CONTEXT",
        message:
          "subagent requires an Agent reference on the context (set up by the agent harness).",
      })
    }

    const id = uuidv7()
    const sessionPath = join(tmpdir(), `zaly-subagent-${id}.jsonl`)
    const startedAt = Date.now()
    const { Session } = await import("../session/session.ts")

    // `parent.child(...)` handles all the inheritance — cwd, model,
    // permissions, depth + 1, tool list (incl. the loaded skill tool),
    // and the `subagent`-tool filtering at the depth cap.
    const child = await parent.child({
      prompt: [args.prompt],
      session: await Session.load({ path: sessionPath }),
    })
    const depth = child.depth

    let textBuffer = ""
    let stopReason: string | undefined
    let live = true
    const publish = throttle(() => {
      if (live) ctx.update?.(buildResult(true))
    }, 100)
    child.on("stream-event", ({ event }) => {
      if (event.type === "text-delta" && typeof event.delta === "string") {
        textBuffer += event.delta
        publish()
      }
    })
    child.on("stop", ({ kind }) => {
      stopReason = kind
    })
    const abort = () => child.stop({ reason: "subagent cancelled" })
    ctx.signal?.addEventListener("abort", abort, { once: true })

    const buildMeta = (running: boolean): SubagentMeta => ({
      depth,
      durationMs: Date.now() - startedAt,
      id,
      sessionPath,
      status: running ? "running" : "done",
      stop: stopReason,
      usage: { input: child.totalUsage.input, output: child.totalUsage.output },
    })

    /** Pull the last assistant text out of the child's session — the
     *  user-visible "answer." Falls back to whatever's accumulated in the
     *  text buffer if the assistant hasn't committed a message yet. */
    const finalText = (): string => {
      for (let i = child.messages.length - 1; i >= 0; i--) {
        const m = child.messages[i]
        if (m.role !== "assistant") continue
        // Assistant content shape excludes Attachment, so it's compatible
        // with `stringifyContent` (which accepts plain Content).
        const text = stringifyContent(m.content as never).trim()
        if (text !== "") return text
      }
      return textBuffer.trim()
    }

    const buildResult = (
      running: boolean
    ): { content: (MetaPart | TextPart)[]; meta: SubagentMeta } => {
      const meta = buildMeta(running)
      const text = running ? textBuffer.slice(-50_000) : finalText()
      const content: (MetaPart | TextPart)[] = [{ data: meta, tag: "subagent", type: "meta" }]
      if (text !== "") content.push({ text, type: "text" })
      return { content, meta }
    }

    try {
      ctx.update?.({ meta: buildMeta(true) })
      if (ctx.signal?.aborted) stopReason = "aborted"
      else {
        child.send({ content: args.task, role: "user" })
        await child.run()
      }
      live = false
      await child.dispose()
      await child.session.close()
      return buildResult(false)
    } catch (error) {
      live = false
      stopReason ??= "error"
      await child.dispose().catch(() => undefined)
      await child.session.close().catch(() => undefined)
      return {
        error: new AiError({
          cause: error,
          code: "SUBAGENT_FAILED",
          data: { id, sessionPath },
          message: error instanceof Error ? error.message : String(error),
        }),
        meta: buildMeta(false),
      }
    } finally {
      live = false
      ctx.signal?.removeEventListener("abort", abort)
    }
  },
})

declare module "@zaly/ai" {}
