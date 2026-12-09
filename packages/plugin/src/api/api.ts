import type { ResolvedConfig } from "@zaly/config"
import type { MaybePromise } from "@zaly/shared"
import type { Plugin } from "../host/plugin.ts"

import { AgentApi } from "./agent.ts"
import { EventsApi } from "./events.ts"
import { ModelsApi } from "./models.ts"
import { PromptsApi } from "./prompts.ts"
import { SearchApi } from "./search.ts"
import { SessionApi } from "./session.ts"
import { StateApi } from "./state.ts"
import { TasksApi } from "./tasks.ts"
import { ToolsApi } from "./tools.ts"
import { UiApi } from "./ui.ts"

export class PluginApi {
  #plugin: Plugin
  #events?: EventsApi
  #agent?: AgentApi
  #models?: ModelsApi
  #tasks?: TasksApi
  #tools?: ToolsApi
  #prompts?: PromptsApi
  #search?: SearchApi
  #state?: StateApi
  #session?: SessionApi
  #ui?: UiApi

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /** Detached snapshot of the current resolved configuration; changes do not affect the host. */
  get config(): ResolvedConfig {
    this.#plugin.assertLoaded()
    return structuredClone(this.#plugin.config.$)
  }

  get session() {
    this.#plugin.assertLoaded()
    return (this.#session ??= new SessionApi(this.#plugin))
  }

  get state() {
    this.#plugin.assertLoaded()
    return (this.#state ??= new StateApi(this.#plugin))
  }

  get events() {
    this.#plugin.assertLoaded()
    return (this.#events ??= new EventsApi(this.#plugin))
  }

  get prompts() {
    this.#plugin.assertLoaded()
    return (this.#prompts ??= new PromptsApi(this.#plugin))
  }

  get agent() {
    this.#plugin.assertLoaded()
    return (this.#agent ??= new AgentApi(this.#plugin))
  }

  get models() {
    this.#plugin.assertLoaded()
    return (this.#models ??= new ModelsApi(this.#plugin))
  }

  get ui() {
    this.#plugin.assertLoaded()
    return (this.#ui ??= new UiApi(this.#plugin))
  }

  get tasks() {
    this.#plugin.assertLoaded()
    return (this.#tasks ??= new TasksApi(this.#plugin))
  }

  get tools() {
    this.#plugin.assertLoaded()
    return (this.#tools ??= new ToolsApi(this.#plugin))
  }

  get search() {
    this.#plugin.assertLoaded()
    return (this.#search ??= new SearchApi(this.#plugin))
  }

  get log() {
    this.#plugin.assertLoaded()
    return this.#plugin.logger
  }

  /** Register awaited cleanup, run in reverse order when the plugin unloads. */
  onDispose(fn: () => MaybePromise): void {
    this.#plugin.assertActive()
    this.#plugin.cleanup(fn)
  }

  get exiting(): boolean {
    return this.#plugin.exiting
  }

  get signal() {
    return this.#plugin.signal
  }
}
