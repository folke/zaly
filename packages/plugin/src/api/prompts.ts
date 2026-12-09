import type { AnyPrompt, Prompt, PromptCollection } from "@zaly/agent"
import type { Collection } from "@zaly/shared/collection"
import type { Plugin } from "../host/plugin.ts"

export class PromptsApi implements Collection<AnyPrompt[], Prompt[], Prompt> {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #prompts(): PromptCollection {
    return this.#plugin.host.prompts
  }

  get active(): string[] {
    return this.#prompts.active
  }

  set active(prompts: string[]) {
    this.#prompts.active = prompts
  }

  async render(prompts?: string[]): Promise<Prompt<string>[]> {
    const model = this.#plugin.host.model.active
    if (!model || !this.#plugin.ctx) return []
    return this.#prompts.render({
      cwd: this.#plugin.ctx.cwd,
      model,
      prompts,
      session: this.#plugin.ctx.session,
    })
  }

  list(): Prompt[] {
    return this.#prompts.list()
  }

  register(def: Prompt): () => void {
    this.#plugin.assertActive()
    const ret = this.#plugin.cleanup(this.#prompts.register(def))
    const active = this.active
    if (def.default !== false && !active.includes(def.name)) this.active = [...active, def.name]
    return ret
  }
}
