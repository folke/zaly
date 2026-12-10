import type { Model, ModelFilter, ModelOpts, ModelProvider, ModelSpec } from "@zaly/ai"
import type { Plugin } from "../host/plugin.ts"

/** Discover and load models from the host catalog, or contribute provider definitions. */
export class ModelsApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #model() {
    return this.#plugin.host.model
  }

  /**
   * List model specs, optionally filtering by capabilities, context size, or ID.
   * Set `auth: true` to filter by credential availability using the host's auth manager.
   */
  async list(opts?: ModelFilter): Promise<ModelSpec[]> {
    return this.#model.list(opts)
  }

  /**
   * Load a model by ID, optionally overriding its spec fields with an options object.
   * This does not change the active model. The promise rejects if the ID is unknown.
   */
  async load(opts: ModelOpts): Promise<Model> {
    return this.#model.load(opts)
  }

  /**
   * Add or override a provider definition in the host model catalog.
   * Requires an active plugin. The returned function unregisters it early;
   * otherwise it is removed when the plugin unloads.
   */
  register(provider: ModelProvider): () => void {
    this.#plugin.assertActive()
    return this.#plugin.cleanup(this.#model.register(provider))
  }
}
