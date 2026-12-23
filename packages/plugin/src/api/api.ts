import type { McpServerConfig } from "@zaly/ai/mcp"
import type { ResolvedConfig } from "@zaly/config"
import type { MaybePromise } from "@zaly/shared"
import type { Logger } from "@zaly/shared/logger"
import type { Plugin } from "../host/plugin.ts"

import { AgentApi } from "./agent.ts"
import { EventsApi } from "./events.ts"
import { ModelsApi } from "./models.ts"
import { PromptsApi } from "./prompts.ts"
import { SearchApi } from "./search.ts"
import { SessionApi } from "./session.ts"
import { StateApi } from "./state.ts"
import { TasksApi } from "./tasks.ts"
import { TerminalApi } from "./terminal.ts"
import { ToolsApi } from "./tools.ts"
import { UiApi } from "./ui.ts"
import { VimApi } from "./vim.ts"

/** The host API passed to a plugin's factory. */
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
  #terminal?: TerminalApi
  #ui?: UiApi
  #vim?: VimApi

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /** Detached snapshot of the current resolved configuration; changes do not affect the host. */
  get config(): ResolvedConfig {
    this.#plugin.assertLoaded()
    return structuredClone(this.#plugin.config.$)
  }

  /** Whether this project is trusted */
  get trusted(): boolean {
    this.#plugin.assertLoaded()
    return this.#plugin.config.trusted ?? false
  }

  /** Inspect and navigate the current session. A cached facade follows session changes. */
  get session() {
    this.#plugin.assertLoaded()
    return (this.#session ??= new SessionApi(this.#plugin))
  }

  /** Persist plugin-scoped data independently of the session's branch history. */
  get state() {
    this.#plugin.assertLoaded()
    return (this.#state ??= new StateApi(this.#plugin))
  }

  /** Subscribe to host and custom events, or broadcast a custom event. */
  get events() {
    this.#plugin.assertLoaded()
    return (this.#events ??= new EventsApi(this.#plugin))
  }

  /** Register, select, and render system prompts. */
  get prompts() {
    this.#plugin.assertLoaded()
    return (this.#prompts ??= new PromptsApi(this.#plugin))
  }

  /** Inspect and control the agent; check `api.session.ready` before sending messages. */
  get agent() {
    this.#plugin.assertLoaded()
    return (this.#agent ??= new AgentApi(this.#plugin))
  }

  /** Discover and load models or register a model provider. */
  get models() {
    this.#plugin.assertLoaded()
    return (this.#models ??= new ModelsApi(this.#plugin))
  }

  /** Interact with the host UI and register UI extensions. */
  get ui() {
    this.#plugin.assertLoaded()
    return (this.#ui ??= new UiApi(this.#plugin))
  }

  /** Inspect current agent tasks and request their cancellation. */
  get tasks() {
    this.#plugin.assertLoaded()
    return (this.#tasks ??= new TasksApi(this.#plugin))
  }

  /** Discover, load, and register tools. Use `agent.tools` to change the selection. */
  get tools() {
    this.#plugin.assertLoaded()
    return (this.#tools ??= new ToolsApi(this.#plugin))
  }

  /** Register a backend for the host's search tool. */
  get search() {
    this.#plugin.assertLoaded()
    return (this.#search ??= new SearchApi(this.#plugin))
  }

  /** The host logger scoped to this plugin. */
  get log() {
    this.#plugin.assertLoaded()
    return this.#plugin.logger
  }

  get vim() {
    this.#plugin.assertLoaded()
    return (this.#vim ??= new VimApi(this.#plugin))
  }

  /**
   * Register cleanup before unloading starts. Callbacks are awaited in reverse
   * registration order, and all are attempted even if one fails.
   */
  onDispose(fn: () => MaybePromise): void {
    this.#plugin.assertActive()
    this.#plugin.cleanup(fn)
  }

  /** Becomes `true` as soon as unloading starts, before cleanup callbacks run. */
  get exiting(): boolean {
    return this.#plugin.exiting
  }

  /** Plugin lifetime signal. Aborts after cleanup finishes, not when unloading starts. */
  get signal() {
    return this.#plugin.signal
  }

  /** Access the terminal API to set the title, request notifications, or check focus. */
  get terminal() {
    this.#plugin.assertLoaded()
    return (this.#terminal ??= new TerminalApi(this.#plugin))
  }

  /** Register a health check to be run by the host's doctor command. */
  healthCheck(check: (logger: Logger) => MaybePromise): void {
    this.#plugin.assertActive()
    this.#plugin.checks.push(check)
  }

  registerMcpServer(name: string, config: McpServerConfig): () => void {
    this.#plugin.assertActive()
    return this.#plugin.cleanup(
      this.#plugin.host.registerMcpServer({
        config,
        id: name,
        plugin: this.#plugin.path,
        source: this.#plugin.name,
      })
    )
  }
}
