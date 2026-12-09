import type { SearchProvider } from "@zaly/agent"
import type { Plugin } from "../host/plugin.ts"

import { searchRegistry } from "@zaly/agent"

export class SearchApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /** Register a backend for the existing search tool until this plugin unloads. */
  register(name: string, backend: SearchProvider): () => void {
    this.#plugin.assertActive()
    if (!name.trim() || name === "auto")
      throw new Error(`Invalid search backend name: ${JSON.stringify(name)}`)
    return this.#plugin.cleanup(searchRegistry.register(name, () => backend))
  }
}
