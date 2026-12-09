import type { JsonObject } from "@zaly/shared/json"
import type { Plugin } from "../host/plugin.ts"

import { merge } from "@zaly/config"

export type PluginState = JsonObject
export type PluginStateScope = "user" | "project" | "session"

export class StateApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  #key(opts: { scope?: PluginStateScope } = {}): string {
    const scope = opts.scope ?? "user"
    const parts = [scope, this.#plugin.path]
    if (scope === "project") parts.push(this.#plugin.config.paths.cwd)
    else if (scope === "session") {
      if (!this.#plugin.ctx) throw new Error("Agent not loaded yet")
      parts.push(this.#plugin.ctx.session.id)
    }
    return parts.join(":")
  }

  /** Read a detached state snapshot. Defaults to session > project > user merging;
   *  an explicit scope reads only that scope. Null values act as absent. */
  get<T extends PluginState = PluginState>(opts: { scope?: PluginStateScope } = {}): Partial<T> {
    const state = this.#plugin.config.state.$.custom ?? {}
    const scopes: PluginStateScope[] = opts.scope ? [opts.scope] : ["session", "project", "user"]
    const parts: Partial<T>[] = []
    for (const scope of scopes) {
      const key = this.#key({ scope })
      const s = state[key] as Partial<T> | undefined
      if (s) parts.push(structuredClone(s))
    }
    return merge({}, ...parts)
  }

  /** Persist in the selected scope (user by default). Objects merge as patches;
   *  callbacks atomically replace scope-local state. Removing fields reveals lower scopes. */
  async set<T extends PluginState = PluginState>(
    value: Partial<T> | ((prev: Partial<T>) => Partial<T>),
    opts: { scope?: PluginStateScope } = {}
  ): Promise<void> {
    const scope = opts.scope ?? "user"
    value = typeof value === "function" ? value : structuredClone(value)
    const key = this.#key({ scope })
    await this.#plugin.config.state.update((prev) => {
      prev ??= {}
      prev.custom ??= {}
      prev.custom[key] =
        typeof value === "function"
          ? value((prev.custom[key] ?? {}) as Partial<T>)
          : merge({}, value, prev.custom[key])
      return prev
    })
  }
}
