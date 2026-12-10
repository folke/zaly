import type { SearchProvider } from "@zaly/agent"
import type { Plugin } from "../host/plugin.ts"

import { searchRegistry } from "@zaly/agent"

/** Register backends for the built-in `search` tool. */
export class SearchApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /**
   * Register a backend selectable by name in `search.provider` configuration.
   * Requires an active plugin. The returned function unregisters the backend
   * early; otherwise it is removed when the plugin unloads.
   *
   * @throws If the name is blank or is the reserved value `auto`.
   */
  register(name: string, backend: SearchProvider): () => void {
    this.#plugin.assertActive()
    if (!name.trim() || name === "auto")
      throw new Error(`Invalid search backend name: ${JSON.stringify(name)}`)
    return this.#plugin.cleanup(searchRegistry.register(name, () => backend))
  }
}
