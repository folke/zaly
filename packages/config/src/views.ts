import type { Globber } from "@zaly/shared/glob"
import type { ResolvedConfig, StreamMode, StreamView } from "./types.ts"

import { globber } from "@zaly/shared/glob"
import { defaultSettings } from "./defaults.ts"

const matchers = new Map<string, Globber>()

/** Resolve a named view, falling back to the configured default. */
export function resolveStreamView(ui: ResolvedConfig["ui"], name: string): StreamView {
  return ui.views[name] ?? ui.views[ui.viewCycle[0]] ?? defaultSettings.ui.views.preview
}

/** Resolve presentation using the last matching glob, then the view's default mode. */
export function resolveStreamMode(
  view: StreamView,
  type?: Exclude<keyof StreamView, "mode">,
  key = ""
): StreamMode {
  const fallback = view.mode ?? "preview"
  if (!type) return fallback
  const rules = view[type]
  if (!rules) return fallback
  if (typeof rules === "string") return rules
  for (const [pattern, mode] of Object.entries(rules).toReversed()) {
    let match = matchers.get(pattern)
    if (!match) {
      match = globber([pattern])
      matchers.set(pattern, match)
    }
    if (match(key)) return mode
  }
  return fallback
}

/** Validate references after merging, or validate only the list in a partial config. */
export function validateViewCycle(
  cycle: string[] | undefined,
  views?: ResolvedConfig["ui"]["views"]
): void {
  if (!cycle) return
  if (cycle.length === 0) throw new Error("Invalid config.ui.viewCycle: expected at least one view")
  if (cycle.some((name) => name.trim().length === 0))
    throw new Error("Invalid config.ui.viewCycle: view names must not be empty")
  if (new Set(cycle).size !== cycle.length)
    throw new Error("Invalid config.ui.viewCycle: view names must be unique")
  if (views) {
    const missing = cycle.filter((name) => !views[name])
    if (missing.length)
      throw new Error(`Invalid config.ui.viewCycle: undefined views: ${missing.join(", ")}`)
  }
}
