import type { TaskInfo } from "@zaly/agent"
import type { Plugin } from "../host/plugin.ts"

/** Read-only task snapshots and cooperative cancellation; no delivery or registry mutation. */
export class TasksApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /** Includes completed tasks retained by the current registry; never consumes output. */
  list(): readonly Readonly<TaskInfo>[] {
    return this.#plugin.ctx?.agent.tasks.info() ?? []
  }

  /** Detached snapshot, or undefined when the task is no longer in the registry. */
  get(id: string): Readonly<TaskInfo> | undefined {
    return this.#plugin.ctx?.agent.tasks.get(id)
  }

  /** Request cancellation. Running tools settle through their normal execution path. */
  abort(id: string, reason?: string): void {
    this.#plugin.ctx?.agent.tasks.abort(id, reason)
  }
}
