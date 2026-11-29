import type { TaskInfo } from "@zaly/agent"
import type { App } from "./app.ts"

import { formatDuration } from "@zaly/shared"

export async function tasksInfo(app: App, opts: { includeDone?: boolean } = {}) {
  const info: string[] = []
  const tasks = app.agent.tasks.info().filter((task) => task.status !== "done" || opts.includeDone)
  info.push(formatTasks(tasks))
  return info.join("\n")
}

export function formatTasks(tasks: TaskInfo[]): string {
  const ret: string[] = []
  if (tasks.length === 0) {
    ret.push("> [!WARNING]")
    ret.push("> No tasks.")
    return ret.join("\n")
  }
  ret.push("|| Type | Duration | Desc | Id |")
  ret.push("|-|-|-:|-|-|")
  for (const task of tasks) {
    const status = task.status === "pending" ? "queued" : task.status
    const ms = task.status === "pending" ? task.elapsedMs : task.durationMs
    const duration =
      ms === undefined ? "" : ` \`${ms === 0 ? "0s" : formatDuration({ ms, nowThreshold: 0 })}\``
    ret.push(
      `| :icon-${task.status === "done" ? "checked" : "unchecked"}: | **${task.type}** | *${status}*${duration} | ${task.desc} | [${task.id}]() |`
    )
  }
  return ret.join("\n")
}
