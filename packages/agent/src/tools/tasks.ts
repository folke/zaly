import type { ToolContext } from "@zaly/ai"
import type { TaskInfo, Tasks } from "../tasks.ts"

import { defineTool, AiError, Type } from "@zaly/ai"
import { taskInfoPart } from "../tasks.ts"

export type TaskListToolMeta = {
  tasks?: TaskInfo[]
  total?: number
}

export type TaskListTool = typeof taskListTool
export type TaskPollTool = typeof taskPollTool
export type TaskStopTool = typeof taskStopTool

/**
 * Generic task management surface for the model.
 *
 *  - `task_list`: enumerate running and recently-finished tasks.
 *  - `task_stop`: abort a running task. Idempotent.
 *
 * "Wait for a task" is intentionally absent — heartbeats keep the loop
 * alive while tasks run, and `task-done` injects the final result as a
 * system message automatically. If the model wants explicit polling
 * cadence on something specific, it schedules a `wakeup` instead.
 *
 * Permission gating, when wired up, is the harness's concern; these
 * tools are intentionally thin so the policy lives one layer up.
 */

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const taskListTool = defineTool({
  name: "task_list",
  desc:
    "List active and recently-finished tasks (running shells, subagents, " +
    "any other long-running work the model has kicked off). Use this when " +
    "you've lost track of an id, or to check which background work is " +
    "still in flight.",
  parallel: true,
  params: () =>
    Type.Object({
      includeFinished: Type.Optional(
        Type.Boolean({
          default: false,
          description: "When true, also include tasks that have already completed in this session.",
        })
      ),
      limit: Type.Optional(
        Type.Integer({
          default: 20,
          description: "Maximum tasks to return. Unfinished tasks come first, then newest first.",
          maximum: 200,
          minimum: 1,
        })
      ),
    }),

  call(args, ctx: ToolContext) {
    const tasks = requireTasks(ctx)
    // Routes through `taskInfoPart` so the `result` strip + line-per-task
    // JSON format stays consistent with heartbeat output. Done tasks
    // surface only their identity / timing, not their (potentially huge)
    // captured body.
    const all = tasks
      .info({ sort: true })
      .filter(
        (task) =>
          task.id !== ctx.taskId && ((args.includeFinished ?? false) || task.status !== "done")
      )
    const info = all.slice(0, args.limit ?? 20)
    const content = [taskInfoPart(info)]
    if (info.length < all.length)
      return {
        content: [
          ...content,
          {
            text: `Showing ${info.length} of ${all.length} tasks.`,
            type: "text",
          },
        ],
        meta: { tasks: info, total: all.length },
      }
    return { content, meta: { tasks: info, total: all.length } }
  },
})

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const taskPollTool = defineTool({
  name: "task_poll",
  desc:
    "Read the latest replacement result snapshot from a running task. " +
    "Returns 'No updates.' when unchanged since the initial response or last poll. " +
    "Use when a heartbeat flags a task with a new result, or to inspect progress " +
    "on a long command. Metadata-only live updates are not model output. " +
    "Errors if the task has completed; its final result arrives automatically.",
  parallel: true,
  params: () =>
    Type.Object({
      id: Type.String({ description: "Task id to poll." }),
    }),

  call(args, ctx) {
    const tasks = requireTasks(ctx)
    const snap = tasks.pollOutput(args.id, { requester: ctx.taskId })
    if (snap.error) return { error: snap.error, meta: snap.meta }
    if (snap.result !== undefined) return { meta: snap.meta, result: snap.result }
    return { content: snap.content, meta: snap.meta }
  },
})

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const taskStopTool = defineTool({
  name: "task_stop",
  desc:
    "Stop a running task. Aborts the underlying work (e.g. SIGTERM " +
    "→ SIGKILL for bash); pending tasks chained behind a stopped task get " +
    "auto-cancelled. Idempotent — safe to call on an already-finished task.",
  params: () =>
    Type.Object({
      id: Type.String({ description: "Task id to stop." }),
    }),

  call(args, ctx) {
    const tasks = requireTasks(ctx)
    const task = tasks.get(args.id)
    if (!task) {
      throw new AiError({
        code: "NOT_FOUND",
        data: { id: args.id },
        message: `no task with id "${args.id}"`,
      })
    }
    tasks.abort(args.id, "stopped via task_stop")
    return `task ${args.id} stopped`
  },
})

// ── Internals ──────────────────────────────────────────────────────────

function requireTasks(ctx: ToolContext): Tasks {
  if (!ctx.tasks) {
    throw new AiError({
      code: "MISSING_TOOL_CONTEXT",
      message: "task tools require a Tasks registry on the context (set up by the agent harness).",
    })
  }
  return ctx.tasks
}
