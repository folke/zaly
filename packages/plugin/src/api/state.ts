import type { JsonObject } from "@zaly/shared/json"
import type { Plugin } from "../host/plugin.ts"

import { merge } from "@zaly/config"

/** JSON data persisted for a plugin. */
export type PluginState = JsonObject
/** Storage scope: user-wide, per configured working directory, or per session ID. */
export type PluginStateScope = "user" | "project" | "session"

/** Persistent plugin state that does not rewind on session checkout. */
export class StateApi {
  #plugin: Plugin

  /** @internal */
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

  /**
   * Read a detached snapshot. By default, session values take precedence over
   * project values, then user values. An explicit scope reads only that scope.
   * Null values act as absent. Reading session scope requires an attached agent.
   */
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

  /**
   * Persist in the selected scope (`user` by default). Objects merge as patches;
   * callbacks atomically replace scope-local state. Removing fields reveals
   * values from lower scopes. Writing session scope requires an attached agent.
   */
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
