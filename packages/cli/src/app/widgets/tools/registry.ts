import type { McpInspectTool, SearchTool, TaskListTool } from "@zaly/agent"
import type { Tool } from "@zaly/ai"
import type { ToolWidget } from "@zaly/plugin"

import { formatDuration } from "@zaly/shared"
import { createRegistry } from "@zaly/shared/registry"
import { formatTasks } from "../../tasks.ts"
import { bashRenderer } from "./bash.ts"
import { defaultRenderer, genericRenderer } from "./default.ts"
import { editRenderer } from "./edit.ts"
import { fetchRenderer } from "./fetch.ts"
import { mcpRunRenderer } from "./mcp-run.ts"
import { readRenderer } from "./read.ts"
import { sessionSearchRenderer } from "./session-search.ts"
import { skillRenderer } from "./skill.ts"
import { writeRenderer } from "./write.ts"

/**
 * Per-tool result rendering.
 *
 * The outer `toolCall` widget owns the chrome (status icon, name,
 * description, params preview). The result body is delegated to a
 * registered renderer keyed by `call.name`. Plugins can register their
 * own via `toolResultRegistry.register("my-tool", myRenderer)`.
 *
 * Call and result renderers receive the same ToolView. Read its reactive
 * getters inside memos/render callbacks; result is undefined until the tool completes.
 */
export type ToolRenderer<T extends Tool = Tool> = Omit<
  ToolWidget<T>,
  "type" | "kind" | "priority" | "desc"
>

export type ToolResultLoader = () => ToolRenderer<any>

// Loaders are thunks so the registry shape (`(opts) => V`) matches —
// `void` opts, value is the renderer. This lets plugins register their
// own via `toolResultRegistry.register("my-tool", () => myRenderer)` at
// runtime, and leaves the door open for lazy `import()` loaders later
// without breaking the call site.
const builtin = {
  bash: () => bashRenderer,
  edit: () => editRenderer,
  fetch: () => fetchRenderer,
  find: () => bashRenderer,
  grep: () => bashRenderer,
  mcp_inspect: () =>
    genericRenderer<McpInspectTool>({ lang: "typescript", limit: 20 }) as ToolRenderer,
  mcp_run: () => mcpRunRenderer,
  mcp_search: () => genericRenderer<McpInspectTool>({ lang: "markdown" }) as ToolRenderer,
  read: () => readRenderer,
  search: () =>
    genericRenderer<SearchTool>({
      content: (view) =>
        view.result?.meta?.results
          ? view.result.meta.results
              .map((s) => `# [${s.title ?? s.url}](${s.url})\n\n${s.snippet}`)
              .join("\n\n")
          : "",
      header: (view) => {
        const meta = view.result?.meta
        if (!meta?.provider) return
        return meta.count === 0
          ? { content: "No results found", level: "warn" }
          : {
              content: `${meta.count} result${meta.count === 1 ? "" : "s"} in \`${formatDuration({ ms: meta.durationMs, nowThreshold: 0 })}\` **(${meta.provider})**`,
              level: "info",
            }
      },
      lang: "markdown",
    }) as ToolRenderer,
  session_search: () => sessionSearchRenderer,
  skill: () => skillRenderer,
  task_list: () =>
    genericRenderer<TaskListTool>({
      content: (view) => formatTasks(view.result?.meta?.tasks ?? []),
      lang: "markdown",
    }) as ToolRenderer,
  write: () => writeRenderer,
} as const satisfies Record<string, ToolResultLoader>

const toolResultRegistry = createRegistry<ToolResultLoader>("tool-result").from(builtin)

export function toolRenderer<T extends Tool = Tool>(tool: T["name"]) {
  return {
    ...defaultRenderer,
    ...(toolResultRegistry.has(tool) ? (toolResultRegistry.load(tool) as ToolRenderer<T>) : {}),
  }
}
