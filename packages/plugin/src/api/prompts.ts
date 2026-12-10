import type { AnyPrompt, Prompt, PromptCollection } from "@zaly/agent"
import type { Collection } from "@zaly/shared/collection"
import type { Plugin } from "../host/plugin.ts"

/** Inspect, render, and register named parts of the agent's system prompt. */
export class PromptsApi implements Collection<AnyPrompt[], Prompt[], Prompt> {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #prompts(): PromptCollection {
    return this.#plugin.host.prompts
  }

  /** Prompt names in the order used by default when rendering. */
  get active(): string[] {
    return this.#prompts.active
  }

  /** Replace the shared prompt selection. This change is not rolled back on unload. */
  set active(prompts: string[]) {
    this.#prompts.active = prompts
  }

  /**
   * Render the supplied prompt names in order, or use `active` when omitted.
   * Loaders receive the current working directory, model, and session. Unknown
   * names and empty results are omitted, and text is trimmed. Returns an empty
   * array if there is no active model or agent context.
   */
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

  /** List built-in and registered definitions, including inactive prompts, without rendering. */
  list(): Prompt[] {
    return this.#prompts.list()
  }

  /**
   * Register a named prompt with literal text or an async loader. Requires an
   * active plugin. Unless `default` is `false`, append its name to the active
   * selection if it is not already present.
   *
   * Unregistering the definition, manually or on unload, leaves the shared selection unchanged.
   *
   * @returns A function that unregisters the definition early.
   */
  register(def: Prompt): () => void {
    this.#plugin.assertActive()
    const ret = this.#plugin.cleanup(this.#prompts.register(def))
    const active = this.active
    if (def.default !== false && !active.includes(def.name)) this.active = [...active, def.name]
    return ret
  }
}
