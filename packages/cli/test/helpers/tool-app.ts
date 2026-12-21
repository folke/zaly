import type { Tasks } from "@zaly/agent"
import type { StreamMode, StreamView, WidgetMode } from "@zaly/config"
import type { App } from "../../src/app/app.ts"

import { defaultSettings, resolveStreamMode } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { createStore } from "@zaly/tui"

export function toolAppFixture(
  opts: {
    tasks?: Tasks
    mode?: WidgetMode
    tool?: Record<string, StreamMode>
    views?: Record<string, StreamView>
  } = {}
) {
  const agent = opts.tasks ? { tasks: opts.tasks } : undefined
  const ui = createStore({
    ...defaultSettings.ui,
    views: {
      preview: { mode: "preview", tool: opts.tool },
      compact: { mode: "compact" },
      full: { mode: "full" },
      ...opts.views,
    } as Record<string, StreamView>,
  })
  const state = createStore({ view: opts.mode ?? "preview", views: structuredClone(ui.views) })
  return {
    $: { ui },
    agent,
    ctx: { $agent: agent, widgets: new WidgetCollection() },
    getMode(this: App, type?: Exclude<keyof StreamView, "mode">, key?: string) {
      const view =
        this.state.views[this.state.view] ??
        this.state.views[this.$.ui.viewCycle[0]] ??
        defaultSettings.ui.views.preview
      return resolveStreamMode(view, type, key)
    },
    state,
  }
}

export function toolApp(opts: Parameters<typeof toolAppFixture>[0] = {}): App {
  return toolAppFixture(opts) as unknown as App
}
