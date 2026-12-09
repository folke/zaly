import type { Model, ModelFilter, ModelOpts, ModelProvider, ModelSpec } from "@zaly/ai"
import type { Plugin } from "../host/plugin.ts"

export class ModelsApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #model() {
    return this.#plugin.host.model
  }

  async list(opts?: ModelFilter): Promise<ModelSpec[]> {
    return this.#model.list(opts)
  }

  async load(opts: ModelOpts): Promise<Model> {
    return this.#model.load(opts)
  }

  register(provider: ModelProvider): () => void {
    this.#plugin.assertActive()
    return this.#plugin.cleanup(this.#model.register(provider))
  }
}
