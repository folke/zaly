import type { Agent } from "@zaly/agent"
import type { ModelOpts } from "@zaly/ai"
import type { ConfigManager } from "@zaly/config"
import type { LogEntry, LogLevel } from "@zaly/shared/logger"
import type { Reactive, Renderer } from "@zaly/tui"
import type { NotifProps } from "@zaly/tui/services/notifier"
import type { Picker } from "@zaly/tui/services/picker"
import type { Prompt as Prompter } from "@zaly/tui/services/prompt"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { Overlay } from "@zaly/tui/widgets/overlay"
import type { CliEvents, CliSlots, Flags } from "../types.ts"

import { defaultTools } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { Emitter, toError } from "@zaly/shared"
import { LazyCache } from "@zaly/shared/cache"
import { isHeadless } from "@zaly/shared/env"
import { BaseLogger, installLogger, Logger } from "@zaly/shared/logger"
import { dotenv, zalyPaths } from "@zaly/shared/paths"
import { join } from "pathe"
import { PluginManager } from "./plugins.ts"
import { createTimings } from "./timings.ts"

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
  renderer?: Renderer
  readonly #exitPromise = Promise.withResolvers<void>()
  #exiting = false
  #plugins?: PluginManager
  #widgets?: WidgetCollection

  constructor(
    public flags: Flags = {},
    public timings = createTimings()
  ) {
    super()
    this.#logger = new Logger(
      { name: "cli" },
      {
        filter: (entry) => {
          if (
            entry.msg.length === 1 &&
            typeof entry.msg[0] === "string" &&
            entry.msg[0].match(/^\(node:\d+\) \[MODULE_TYPELESS_PACKAGE_JSON\] Warning:/)
          )
            return false
        },
        level: flags.debug ? "debug" : "info",
      }
    )
    this.#dispose.push(installLogger(this.#logger))
    this.#logger.attach("cli", (entry) => {
      if (this.#logger.sinks.has("tui")) return
      this.#startupLogs.push(entry)
      void this.#reporter().then((c) => c.$log(entry))
    })
  }

  async waitExit(): Promise<unknown> {
    return this.#exitPromise.promise
  }

  get exiting(): boolean {
    return this.#exiting
  }

  exit(code = 0): void {
    if (this.#exiting) return
    this.#exiting = true
    this.renderer?.stop()
    void this.events.emit("exit", { code })
    void this.#shutdown(code)
  }

  async #shutdown(code: number): Promise<void> {
    // A stuck plugin or provider must not make quit hang indefinitely.
    const deadline = setTimeout(() => process.exit(code), 8000)
    try {
      await this.plugins.loading.catch(() => {})
      await this.plugins.dispose()
      await this.#agent?.dispose()
      await this.#agent?.session.close()
    } catch (error) {
      this.logger.error(error)
    } finally {
      clearTimeout(deadline)
      if (code === 0) this.#exitPromise.resolve()
      else this.#exitPromise.reject(new Error(`Exited with code ${code}`))
      setImmediate(() => process.exit(code))
    }
  }

  notify = (msg: Reactive<string>, opts: NotifProps = {}): Overlay | void => {
    const level: LogLevel = opts.level ?? "info"
    const ret: string[] = []
    if (opts.title) ret.push(`# ${opts.title}`)
    // PERF: don't import unwrap(), so do it manually here
    msg = typeof msg === "string" ? msg : msg()
    ret.push(msg)
    this.#logger[level](ret.join("\n"))
  }

  pick: Picker["pick"] = () => {
    throw new Error("Picker not initialized yet")
  }

  input: Prompter["input"] = () => {
    throw new Error("Prompt not initialized yet")
  }

  confirm: Prompter["confirm"] = () => {
    throw new Error("Prompt not initialized yet")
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

  get plugins(): PluginManager {
    return (this.#plugins ??= new PluginManager(this))
  }

  get widgets(): WidgetCollection {
    return (this.#widgets ??= new WidgetCollection())
  }

  get $agent(): Agent | undefined {
    return this.#agent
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
      const { bootstrapSession } = await import("./session.ts")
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

  async loadConfig(): Promise<ConfigManager> {
    if (this.#config) return this.#config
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
    return this.#config
  }

  async theme() {
    const themes = await this.themes()
    return themes.active
  }

  themes(): Promise<ThemeCollection> {
    return this.#cache.need("themes", async () => {
      const { themeCollection } = await import("@zaly/tui/themes")

      const ret = await themeCollection()
      let loaded = false
      const refresh = async (notify = false) => {
        loaded = false
        ret.paths = await this.config.resources.themes()
        try {
          ret.active = await ret.load(this.$.ui.theme)
          loaded = true
        } catch (error) {
          if (notify) {
            this.notify(`Failed to load theme **${this.$.ui.theme}**:\n${toError(error).message}`, {
              level: "error",
              title: "Theme Load Error",
            })
          }
        }
      }

      ret.on("register", async ({ value: theme }) => {
        if (theme.id === this.$.ui.theme) await refresh()
      })

      this.events.on("plugins", async () => {
        if (!loaded) return
        await refresh()
      })

      ret.on("active:before", (event) => {
        if (this.$.ui.shiki !== "auto") event.next = { ...event.next, shiki: this.$.ui.shiki }
      })
      await refresh()
      this.config.on("refresh", () => void refresh())
      return ret
    })
  }

  tools() {
    return this.#cache.need("tools", async () => {
      const { toolCollection } = await import("@zaly/agent")
      const ret = await toolCollection([...defaultTools])
      this.config.on("refresh", () => (ret.active = this.$.tools)) // Update active tools on config refresh
      return ret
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

  async stop(): Promise<void> {
    await this.flush()
    await Promise.all(this.#dispose.map((fn) => Promise.resolve(fn())))
  }
}
