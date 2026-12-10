import type { Model, Tool } from "@zaly/ai"
import type { AnyKey } from "@zaly/shared/registry"

import { BaseCollection } from "@zaly/shared/collection"
import { createRegistry } from "@zaly/shared/registry"

/** Per-load context handed to every tool factory. Lets factories
 *  customise the tool — typically schema descriptions — based on the
 *  agent's model and working directory. Tools that don't care about
 *  init just ignore the arg. */
export interface ToolInit {
  model: Model
  cwd: string
}

export type { ToolCollection }
export type ToolLoader = () => Promise<Tool>
export type BuiltinTool = keyof typeof builtin
export type AnyTool = AnyKey<BuiltinTool>

// PERF: `import("./x")` makes TS load the full module type.
// The `as string` erases the dynamic import type while emitting the same JS.
const builtin = {
  agent_list: () => import("./swarm.ts" as string).then((m) => m.agentListTool as Tool),
  agent_send: () => import("./swarm.ts" as string).then((m) => m.agentSendTool as Tool),
  agent_spawn: () => import("./swarm.ts" as string).then((m) => m.agentSpawnTool as Tool),
  bash: () => import("./bash.ts" as string).then((m) => m.bashTool as Tool),
  edit: () => import("./edit.ts" as string).then((m) => m.editTool as Tool),
  fetch: () => import("./fetch.ts" as string).then((m) => m.fetchTool as Tool),
  find: () => import("./find.ts" as string).then((m) => m.findTool as Tool),
  grep: () => import("./grep.ts" as string).then((m) => m.grepTool as Tool),
  read: () => import("./read.ts" as string).then((m) => m.readTool as Tool),
  request_permission: () =>
    import("./request-permission.ts" as string).then((m) => m.requestPermissionTool as Tool),
  search: () => import("./search.ts" as string).then((m) => m.searchTool as Tool),
  session_search: () =>
    import("./session-search.ts" as string).then((m) => m.sessionSearchTool as Tool),
  subagent: () => import("./subagent.ts" as string).then((m) => m.subagentTool as Tool),
  task_list: () => import("./tasks.ts" as string).then((m) => m.taskListTool as Tool),
  task_poll: () => import("./tasks.ts" as string).then((m) => m.taskPollTool as Tool),
  task_stop: () => import("./tasks.ts" as string).then((m) => m.taskStopTool as Tool),
  wakeup: () => import("./wakeup.ts" as string).then((m) => m.wakeupTool as Tool),
  write: () => import("./write.ts" as string).then((m) => m.writeTool as Tool),
} as const satisfies Record<string, ToolLoader>

export const toolRegistry = createRegistry<ToolLoader>("tool").from(builtin)

class ToolCollection extends BaseCollection<AnyTool[], AnyTool[], Tool> {
  #defaults: AnyTool[] = []

  constructor(defaults: string[]) {
    super([])
    this.#defaults = defaults
  }

  list(): AnyTool[] {
    const ret = new Set(toolRegistry.keys())
    for (const r of this.registered) ret.add(r.name)
    return [...ret]
  }

  get defaults(): readonly AnyTool[] {
    // Default builtin tools
    const ret = new Set(this.#defaults)
    // Map of registered tools by name. Last registration wins if there are duplicates.
    const registered = new Map(this.registered.map((t) => [t.name, t]))
    for (const t of registered.values()) {
      // Add the registered tool to the defaults, unless it explicitly opts out with `default: false`.
      if (t.default !== false) ret.add(t.name)
    }
    return [...ret]
  }

  #resolve(tools?: string[]): string[] {
    tools ??= this.active
    const useDefaults =
      tools.includes("*") || (tools.length && tools.every((t) => t.match(/^[+*-]/)))
    // Start the set with the defaults if all items in `next` are prefixed with `+` or `-`, otherwise start with an empty set.
    const ret = new Set<string>(useDefaults ? this.defaults : [])
    for (const t of tools) {
      if (t === "*") continue
      if (t.startsWith("+")) ret.add(t.slice(1))
      else if (t.startsWith("-")) ret.delete(t.slice(1))
      else ret.add(t)
    }
    return [...ret]
  }

  resolve(tools?: string[]): AnyTool[] {
    const available = new Set(this.list())
    return this.#resolve(tools).filter((t) => available.has(t))
  }

  missing(tools?: string[]): AnyTool[] {
    const available = new Set(this.list())
    return this.#resolve(tools).filter((t) => !available.has(t))
  }

  get resolved(): AnyTool[] {
    return this.resolve()
  }

  async load(tools?: AnyTool[]): Promise<Tool[]> {
    const load = async (t: string) =>
      this.registered.findLast((r) => r.name === t) ?? toolRegistry.load(t)
    return await Promise.all((tools ?? this.resolved).map((t) => load(t)))
  }
}

export async function toolCollection(defaults: string[]): Promise<ToolCollection> {
  return new ToolCollection(defaults)
}
