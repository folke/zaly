import type { TaskInfo } from "@zaly/agent"
import type { Plugin } from "../host/plugin.ts"

/** Inspect and request cancellation of tasks in the current agent's registry. */
export class TasksApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /**
   * List detached snapshots of pending, running, and retained completed tasks
   * without polling or consuming output. Returns an empty array without an agent context.
   */
  list(): readonly Readonly<TaskInfo>[] {
    return this.#plugin.ctx?.agent.tasks.info() ?? []
  }

  /**
   * Read a detached snapshot without polling or consuming output. Returns
   * `undefined` if the task is not in the current registry or there is no agent context.
   */
  get(id: string): Readonly<TaskInfo> | undefined {
    return this.#plugin.ctx?.agent.tasks.get(id)
  }

  /**
   * Cancel a pending task before it starts, or signal a running task to stop
   * cooperatively and settle through its normal execution path. Has no effect
   * on unknown or completed tasks, or when there is no agent context.
   *
   * @param reason - Optional cancellation message; defaults to `aborted by request`.
   */
  abort(id: string, reason?: string): void {
    this.#plugin.ctx?.agent.tasks.abort(id, reason)
  }
}
