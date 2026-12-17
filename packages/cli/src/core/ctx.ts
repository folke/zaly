import type { Agent, AgentOptions } from "@zaly/agent"
import type { Session } from "@zaly/agent/session"
import type { ModelOpts } from "@zaly/ai"
import type { ConfigManager } from "@zaly/config"
import type { LogEntry, LogLevel } from "@zaly/shared/logger"
import type { Node, Renderer } from "@zaly/tui"
import type { Dialog } from "@zaly/tui/services/dialog"
import type { NotifProps } from "@zaly/tui/services/notifier"
import type { Picker } from "@zaly/tui/services/picker"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { Overlay } from "@zaly/tui/widgets/overlay"
import type { TextContent } from "@zaly/tui/widgets/text"
import type { CliEvents, CliSlots, Flags } from "../types.ts"

import { defaultTools } from "@zaly/config"
import { WidgetCollection } from "@zaly/plugin/widgets"
import { Emitter, toError } from "@zaly/shared"
import { LazyCache } from "@zaly/shared/cache"
import { isHeadless } from "@zaly/shared/env"
import { BaseLogger, installLogger, Logger } from "@zaly/shared/logger"
import { dotenv, zalyPaths } from "@zaly/shared/paths"
import { cleanText } from "@zaly/shared/text"
import { text } from "@zaly/tui/widgets/text"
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
  #cleanup?: Promise<void>
  systemEnv = systemEnv
  events = new Emitter<CliEvents>()
  renderer?: Renderer
  readonly #exitPromise = Promise.withResolvers<number>()
  #exitCode?: number
  #plugins?: PluginManager
  #widgets?: WidgetCollection
  #dialog?: Dialog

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
      void this.reporter().then((c) => c.$log(entry))
    })
  }

  waitExit(): Promise<number> {
    return this.#exitPromise.promise
  }

  get exitCode(): number | undefined {
    return this.#exitCode
  }

  get exiting(): boolean {
    return this.#exitCode !== undefined
  }

  exit(code = 0): void {
    if (this.exiting) return
    this.#exitCode = code
    try {
      this.renderer?.stop()
    } finally {
      void this.events.emit("exit", { code })
      this.#exitPromise.resolve(code)
    }
  }

  notify = (msg: TextContent, opts: NotifProps = {}): Overlay | void => {
    const level: LogLevel = opts.level ?? "info"
    const ret: (string | Node)[] = []
    if (opts.title) ret.push(`# ${opts.title}\n`)
    ret.push(typeof msg === "string" ? msg : text(msg))
    this.#logger[level](...ret)
  }

  pick: Picker["pick"] = () => {
    throw new Error("Picker not initialized yet")
  }

  get $dialog(): Dialog | undefined {
    return this.#dialog
  }

  get dialog(): Dialog {
    if (!this.#dialog) throw new Error("Dialog not initialized yet")
    return this.#dialog
  }

  set dialog(dialog: Dialog) {
    this.#dialog = dialog
  }

  input: Dialog["input"] = (...args) => this.dialog.input(...args)

  confirm: Dialog["confirm"] = (...args) => this.dialog.confirm(...args)

  overlay: Dialog["overlay"] = (...args) => this.dialog.overlay(...args)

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
    void this.events.emit("agent", { agent })
  }

  async session(spec?: AgentOptions["session"]): Promise<Session> {
    if (spec !== undefined) this.#cache.forget("session")
    if (this.#agent) return this.#agent.session
    return this.#cache.need("session", async () => {
      if (spec) {
        const { createAgentSession } = await import("@zaly/agent")
        return createAgentSession(spec)
      }
      const { bootstrapSession } = await import("./session.ts")
      return await bootstrapSession(this.flags)
    })
  }

  reporter() {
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
    this.#config = await this.timings.span("config", () =>
      loadConfig({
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
    )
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
        if (!loaded) await refresh(true)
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

  async allowMcpCall(server: string, tool: string, signal: AbortSignal): Promise<boolean> {
    if (this.headless || this.exiting || !this.#dialog || signal.aborted) return false
    return (
      (await this.confirm({
        default: false,
        prompt: `Allow MCP server ${server} to run ${cleanText(tool)}?`,
        signal,
      })) === true
    )
  }

  mcp() {
    return this.#cache.need("mcp", async () => {
      const { McpManager } = await import("@zaly/ai/mcp")
      if (this.exiting) throw new Error("CLI is exiting")
      const manager = new McpManager({
        cwd: this.agent.ctx.cwd,
        logger: this.logger.child("mcp"),
        servers: this.$.mcp ?? {},
      })
      const load = () => manager.load({ cwd: this.agent.ctx.cwd, servers: this.$.mcp ?? {} })
      const lifetime = new AbortController()
      const { signal } = lifetime
      this.config.on("refresh", load, { signal })
      this.config.on("update", load, { signal })
      this.agent.ctx.on("cwd", load, { signal })
      this.#dispose.push(() => lifetime.abort())
      void load().catch((error: unknown) => this.logger.error(error))
      return manager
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
      const ret = await promptCollection()
      ret.register({
        default: true,
        name: "config",
        text: async () => await this.config.prompt(),
      })
      return ret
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

  cleanup(): Promise<void> {
    return (this.#cleanup ??= Promise.resolve().then(() => this.#disposeResources()))
  }

  async #disposeResources(): Promise<void> {
    const errors: unknown[] = []
    const attempt = async (fn: () => void | Promise<void>) => {
      try {
        await fn()
      } catch (error) {
        errors.push(error)
        this.logger.error(error)
      }
    }

    await attempt(() => this.exit())
    this.logger.detach("tui")
    await attempt(() => this.#agent?.stop({ reason: "CLI exiting" }))
    await this.#plugins?.loading.catch(() => {})
    await attempt(async () => {
      const mcp = await this.#cache.get("mcp")?.catch(() => undefined)
      await mcp?.close()
    })
    await attempt(() => this.#agent?.dispose())
    await attempt(async () => {
      const session = this.#agent?.session ?? (await this.#cache.get("session"))
      await session?.close()
    })
    await attempt(() => this.#plugins?.dispose())
    await attempt(() => this.flush())
    await Promise.all(this.#dispose.map(attempt))
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, "CLI cleanup failed")
  }
}
