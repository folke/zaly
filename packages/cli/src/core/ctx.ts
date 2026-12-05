import type { Agent } from "@zaly/agent"
import type { ModelOpts } from "@zaly/ai"
import type { ConfigManager } from "@zaly/config"
import type { PluginManager } from "@zaly/config/plugin"
import type { LogEntry, LogLevel } from "@zaly/shared/logger"
import type { Theme } from "@zaly/tui"
import type { CliEvents, CliSlots, Flags } from "../types.ts"

import { Emitter, toError } from "@zaly/shared"
import { LazyCache } from "@zaly/shared/cache"
import { isHeadless } from "@zaly/shared/env"
import { BaseLogger, installLogger, Logger } from "@zaly/shared/logger"
import { dotenv, zalyPaths } from "@zaly/shared/paths"
import { join } from "pathe"

const systemEnv: NodeJS.ProcessEnv = { ...process.env }

export class CliContext extends BaseLogger {
  #logger: Logger
  #cache = new LazyCache<CliSlots>()
  #flush: (() => Promise<void>)[] = []
  #dispose: (() => Promise<void> | void)[] = []
  #config?: ConfigManager
  #startupLogs: LogEntry[] = []
  #agent?: Agent
  systemEnv = systemEnv
  events = new Emitter<CliEvents>()

  constructor(public flags: Flags = {}) {
    super()
    this.#logger = new Logger({ name: "cli" }, { level: flags.debug ? "debug" : "info" })
    this.#dispose.push(installLogger(this.#logger))
    this.#logger.attach("cli", (entry) => {
      if (this.#logger.sinks.has("tui")) return
      this.#startupLogs.push(entry)
      void this.#reporter().then((c) => c.$log(entry))
    })
  }

  notify = (msg: string, opts: { level?: LogLevel; title?: string } = {}) => {
    const level: LogLevel = opts.level ?? "info"
    const ret: string[] = []
    if (opts.title) ret.push(`# ${opts.title}`)
    ret.push(msg)
    this.#logger[level](ret.join("\n"))
  }

  get headless(): boolean {
    return (
      isHeadless ||
      this.flags.prompt !== undefined ||
      this.flags.format !== undefined ||
      !!this.flags.json
    )
  }

  get startupLogs(): LogEntry[] {
    return this.#startupLogs
  }

  get logger(): Logger {
    return this.#logger
  }

  $log(level: LogLevel, ...msg: unknown[]): void {
    this.#logger[level](...msg)
  }

  get agent(): Agent {
    if (this.#agent) return this.#agent
    throw new Error("agent not loaded yet")
  }

  set agent(agent: Agent) {
    this.#agent = agent
  }

  async session() {
    if (this.#agent) return this.#agent.session
    return this.#cache.need("session", async () => {
      const { bootstrapSession } = await import("../app/session.ts")
      return await bootstrapSession(this.flags)
    })
  }

  #reporter() {
    return this.#cache.need("console", async () => {
      const { CliReporter } = await import("./reporter.ts")
      const c = new CliReporter(this)
      this.#flush.push(() => c.flush())
      return c
    })
  }

  async flush() {
    await this.#cache.wait()
    await Promise.all(this.#flush.map((fn) => fn()))
  }

  reset(key: keyof CliSlots): void {
    this.#cache.forget(key)
  }

  dotenv(): Promise<string[]> {
    return this.#cache.need("dotenv", async () =>
      dotenv(zalyPaths.config, { apply: true }).then((env) => Object.keys(env).toSorted())
    )
  }

  get config(): ConfigManager {
    if (this.#config) return this.#config
    throw new Error("config not loaded yet")
  }

  get $() {
    return this.config.$
  }

  async loadConfig(reload = false): Promise<ConfigManager> {
    if (this.#config && !reload) return this.#config
    await this.dotenv()
    const { loadConfig } = await import("@zaly/config")
    this.#config = await loadConfig({
      disabled: (["commands", "plugins", "skills", "themes"] as const).filter(
        (t) => this.flags[t] === false
      ),
      logger: this.logger.child("config"),
      settings: {
        model: this.flags.model,
        reasoning: this.flags.reasoning,
        tools: this.flags.tools,
        ui: {
          theme: this.flags.theme,
        },
      },
    })
    await this.events.emit("config", { config: this.#config })
    return this.#config
  }

  theme() {
    return this.#cache.need("theme", async () => this.loadTheme())
  }

  tools() {
    return this.#cache.need("tools", async () => {
      const { toolCollection } = await import("@zaly/agent")
      return await toolCollection()
    })
  }

  models() {
    return this.#cache.need("models", async () => {
      const auth = await this.auth()
      const { modelCollection } = await import("@zaly/ai")
      return modelCollection({ auth, json: this.config.models, logger: this.logger.child("model") })
    })
  }

  async loadModel(m?: ModelOpts, opts: { notify?: boolean; reload?: boolean } = {}) {
    if (!m && this.agent.model && !opts.reload) return this.agent.model

    m ??=
      this.agent.model?.id ??
      this.flags.model ??
      this.agent.session.settings.modelId ??
      this.$.model ??
      this.config.state.$.lastModel

    if (!m) return

    const models = await this.models()
    try {
      const ret = await models.load(m)
      if (!this.headless && this.config.state.$.lastModel !== ret.id)
        await this.config.state.set(["lastModel"], ret.id)
      models.active = ret
      return ret
    } catch (error) {
      if (opts.notify) {
        const modelId = typeof m === "string" ? m : m.id
        this.notify(`Failed to load model **${modelId}**:\n${toError(error).message}`, {
          level: "error",
          title: "Model Load Error",
        })
      }
    }
  }

  prompts() {
    return this.#cache.need("prompts", async () => {
      const { promptCollection } = await import("@zaly/agent")
      return promptCollection()
    })
  }

  auth() {
    return this.#cache.need("auth", async () => {
      const { AuthManager } = await import("@zaly/ai")
      return AuthManager.load(join(zalyPaths.env.state, "auth.json"), {
        bash: this.config.$.system.bash,
        logger: this.logger.child("auth"),
      })
    })
  }

  async loadTheme(name?: string): Promise<Theme> {
    const { loadTheme } = await import("@zaly/tui/themes")
    name ??= this.config.$.ui.theme
    const paths = await this.config.resources.themes()
    const path = paths.find((p) => p.endsWith(`${name}.json`))
    const theme = await loadTheme(path ?? name)
    const shiki = this.config.$.ui.shiki
    return shiki === "auto" ? theme : { ...theme, shiki }
  }

  async themes(): Promise<Theme[]> {
    const { themeRegistry, loadTheme } = await import("@zaly/tui/themes")
    const custom = await this.config.resources.themes()

    // All themes (including duplicates), sorted by highest to lowest precedence.
    const all = await Promise.all([...custom, ...themeRegistry.keys()].map(loadTheme))

    // Filter out duplicates, keeping the first (highest precedence) theme with a given ID.
    const seen = new Set<string>()
    const themes = all.filter((t) => {
      if (seen.has(t.id)) return false
      seen.add(t.id)
      return true
    })

    return themes
  }

  async stop(): Promise<void> {
    await this.flush()
    await Promise.all(this.#dispose.map((fn) => Promise.resolve(fn())))
  }

  async packs(): Promise<PluginManager> {
    const { defaultSettings } = await import("@zaly/config")
    const { PluginManager } = await import("@zaly/config/plugin")
    const system = this.config.user.$.system
    const plugins = this.config.resources.list({ plugin: true }).map((p) => p.plugin)
    return new PluginManager(plugins, {
      git: system?.git ?? defaultSettings.system.git,
      npm: system?.npm ?? defaultSettings.system.npm,
    })
  }
}
