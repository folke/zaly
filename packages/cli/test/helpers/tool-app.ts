import type { Tasks } from "@zaly/agent"
import type { WidgetMode } from "@zaly/plugin"
import type { App } from "../../src/app/app.ts"

import { WidgetCollection } from "@zaly/plugin/widgets"
import { createStore } from "@zaly/tui"

export function toolApp(
  opts: { tasks?: Tasks; mode?: WidgetMode; collapsedTools?: string[] } = {}
): App {
  const agent = opts.tasks ? { tasks: opts.tasks } : undefined
  return {
    $: { ui: createStore({ collapsedTools: opts.collapsedTools ?? [] }) },
    agent,
    ctx: { $agent: agent, widgets: new WidgetCollection() },
    state: createStore({ mode: opts.mode ?? "preview" }),
  } as unknown as App
}
