import type { Agent } from "@zaly/agent"
import type { ConfigManager } from "@zaly/config"
import type { Plugin } from "@zaly/plugin"
import type { WidgetCollection } from "@zaly/plugin/widgets"
import type { ActionDef, Actions, Node, Renderer, SignalStore } from "@zaly/tui"
import type { Input } from "@zaly/tui/widgets/input"
import type { CliContext } from "../core/ctx.ts"
import type { AppState } from "../types.ts"
import type { Composer } from "./composer.ts"

import { createRef, createRenderer, createStore, effect, memo, signal, toAccessor } from "@zaly/tui"
import { Notifier } from "@zaly/tui/services/notifier"
import { Picker } from "@zaly/tui/services/picker"
import { Prompt } from "@zaly/tui/services/prompt"
import { agentState, loadAgent } from "../core/agent.ts"
import { watchGitBranch } from "./git.ts"
import { appUi, autocompleteOverlay } from "./widgets/ui.ts"

/**
 * App = the long-lived glue between Agent and Renderer. Startup is
 * split into three phases so the UI paints before the agent loads:
 *
 *   A. sync           createRenderer → mount UI → first paint
 *   B. session+agent  loadSession → replay history; buildAgent → wire
 *
 * Phase A returns from `App.start` immediately. Phase B runs in the
 * background; the composer's `busy` signal gates submit until Phase B
 * completes, so typing during load is fine but Enter is a no-op.
 */
export class App {
  #ctx: CliContext
  #renderer!: Renderer
  #input!: Input
  plugins: Plugin[] = []

  #agent?: Agent
  readonly #gitController = new AbortController()
  #notifier!: Notifier
  #picker!: Picker
  #prompt!: Prompt
  #composer!: Composer
  #widgets!: WidgetCollection
  #loading = true
  // Logs added during the loading phase are sticky until the agent is ready,
  // so that the user can see them (will be at the bottom of the stream)
  #stickyLogs: Node[] = []

  #state: SignalStore<AppState>
  #working = signal(0)

  private constructor(ctx: CliContext) {
    this.#ctx = ctx
    this.#state = createStore<AppState>(
      {
        busy: true,
        cwd: ctx.config.paths.cwd,
        footer: structuredClone(ctx.config.$.ui.footer),
        loading: true,
        scroll: { below: 0, offset: 0, total: 0 },
        status: "loading",
      },
      { equals: { usage: false } }
    )
    this.ctx.events.on(
      "config",
      ({ config }) => (this.#state.footer = structuredClone(config.$.ui.footer))
    )
  }

  notify: Notifier["notify"] = (msg, opts) => this.#notifier.notify(msg, opts)
  pick: Picker["pick"] = (options) =>
    this.#picker.pick({
      maxHeight: this.$.ui.listHeight,
      ...options,
    })

  get config(): ConfigManager {
    return this.#ctx.config
  }

  get prompt(): Prompt {
    return this.#prompt
  }

  get $() {
    return this.#ctx.config.$
  }

  get renderer(): Renderer {
    return this.#renderer
  }

  get picker(): Picker {
    return this.#picker
  }

  get agent(): Agent {
    if (!this.#agent) throw new Error("Agent not initialized")
    return this.#agent
  }

  get state(): AppState {
    return this.#state
  }

  get composer(): Composer {
    return this.#composer
  }

  get widgets(): WidgetCollection {
    return this.#widgets
  }

  get actions(): Actions {
    return this.#renderer.actions
  }

  get ctx(): CliContext {
    return this.#ctx
  }

  /** True if bootstrapping is complete and the app is interactive. */
  get ready(): boolean {
    return !this.#loading && this.#agent !== undefined
  }

  static async start(ctx: CliContext): Promise<App> {
    const app = new App(ctx)
    await app.#initRenderer()
    process.on("SIGINT", () => ctx.exit(130))
    process.on("SIGTERM", () => ctx.exit(143))
    process.once("exit", () => app.#renderer.stop())
    ctx.events.on("exit", () => app.#gitController.abort())
    void app.#initSessionAndAgent().catch((error) => app.#handleInitError(error))
    return app
  }

  isExiting(): boolean {
    return this.#ctx.exiting
  }

  async yank(text: string) {
    const { clipboard } = await import("@zaly/tui/clipboard")
    const ok = await this.ctx.logger.try(() => clipboard.write(text))
    if (ok)
      this.#notifier.notify(`Copied ${text.length} characters to clipboard`, {
        level: "info",
        timeout: 2000,
        title: "Clipboard",
      })
  }

  /** Phase A — synchronous UI. No agent, no session. */
  async #initRenderer(): Promise<void> {
    const [{ box }, { createComposer }] = await Promise.all([
      import("@zaly/tui/widgets/box"),
      import("./composer.ts"),
    ])
    const mode = this.ctx.flags.mode ?? this.$.ui.mode

    const themes = await this.#ctx.themes()

    this.#renderer = await createRenderer({
      altScreen: mode === "fullscreen",
      defaultStyle: { bg: "bg", fg: "fg" },
      fixedFooterHeight: 5,
      hookSignals: false,
      images: toAccessor(() => this.$.ui.images),
      logger: this.#ctx.logger.child("renderer"),
      mouse: mode === "fullscreen",
      reporter: {
        stacktrace: this.#ctx.flags.debug,
        wrap: (node) => {
          const n = box({ padding: [1, 0, 0, 0], sticky: this.#loading }, node)
          if (this.#loading) this.#stickyLogs.push(n)
          return n
        },
      },
      theme: themes.active,
      transparent: this.$.ui.transparent,
    })
    this.#ctx.renderer = this.#renderer

    themes.on("active", ({ active }) => (this.#renderer.theme = active))
    this.#renderer.on("system-theme", ({ theme }) => {
      if (themes.active.id === theme.id) themes.active = theme
    })

    this.#renderer.selection.on("selection", async ({ text }) => {
      if (!this.$.ui.copyOnSelect) return
      if (text.trim() === "") return
      await this.yank(text)
    })

    this.#renderer.stream.on("scroll", ({ offset, total, below }) => {
      this.#state.scroll = { below, offset, total }
    })

    void this.initActions()

    this.#notifier = new Notifier(this.#renderer.overlay)

    await this.#ctx.flush()
    this.#ctx.notify = this.notify
    // this.#ctx.logger.detach("cli")

    this.#composer = createComposer(this)
    this.#widgets = await this.#ctx.widgets()
    this.#renderer.ui.add(() =>
      appUi({ app: this, composer: this.#composer, widgets: this.#widgets })
    )
    this.#input = this.#composer.input

    this.#picker = new Picker(this.#renderer.overlay, this.#input)
    this.#ctx.pick = this.#picker.pick.bind(this.#picker)

    this.#prompt = new Prompt(this.renderer.overlay, this.#input)
    this.#ctx.prompt = this.#prompt.open.bind(this.#prompt)

    effect(() => {
      if (this.#prompt.isOpen()) this.#picker.suspend()
      else this.#picker.resume()
    })

    this.#renderer.overlay.add(() =>
      autocompleteOverlay({
        actions: this.#renderer.actions,
        app: this,
        composer: createRef(this.#input),
        enabled: memo(() => !this.#picker.isOpen() && !this.#prompt.isOpen()),
      })
    )

    effect(() => {
      this.#state.loading = this.#state.busy || this.#working.get() > 0
    })
    effect(() => {
      if (this.#state.loading) this.#renderer.terminal.setProgress("loading")
      else this.#renderer.terminal.setProgress()
    })

    this.#renderer.start()
    void watchGitBranch(
      this.config.paths.cwd,
      (branch) => {
        this.#state.gitBranch = branch
      },
      this.#gitController.signal
    )

    // Replay logs that were captured during startup, before the renderer was ready.
    try {
      for (const log of this.#ctx.startupLogs) this.#renderer.logger.$log(log.level, ...log.msg)
    } catch (error) {
      this.#ctx.logger.error("Error replaying logs:", error)
    }

    await this.#renderer.render()
  }

  async initActions(): Promise<void> {
    const { appActions } = await import("./actions.ts")
    this.#renderer.actions.register(appActions({ app: this }), { default: false })

    const keymap: Record<string, ActionDef> = {}
    for (const [id, pattern] of Object.entries(this.#ctx.config.$.keymap ?? {})) {
      const keys = typeof pattern === "string" ? [pattern] : pattern
      keymap[id] = { keys }
    }
    this.#renderer.actions.register(keymap, { default: false })
  }

  /** Show loading indicator until the returned disposable is disposed, or until the returned promise resolves. */
  withLoading(): Disposable
  withLoading<T>(fn: () => T): Promise<Awaited<T>>
  withLoading<T>(fn?: () => T): Disposable | Promise<Awaited<T>> {
    this.#working.set((n) => n + 1)

    let loading = true
    const done = () => {
      if (loading) this.#working.set((n) => n - 1)
      loading = false
    }

    if (!fn) return { [Symbol.dispose]: () => done() }

    return (async () => {
      try {
        return await fn()
      } finally {
        done()
      }
    })() as Promise<Awaited<T>>
  }

  #handleInitError(error: unknown): void {
    this.#ctx.logger.child("app").error(error)
    this.#state.busy = false
    this.#state.status = "error"
    this.#notifier.notify(error instanceof Error ? error.message : String(error), {
      level: "error",
    })
  }

  /** Phase B — load session first (cheap), paint replay, then build
   *  the agent (heavy). The user sees their conversation history
   *  before model resolution finishes. */
  async #initSessionAndAgent(): Promise<void> {
    await this.ctx.timings.span("startup", async (t) => {
      if (!this.ctx.timings.parallel) {
        const session = await t.span("session", () => this.ctx.session())
        await t.span("plugins", () => this.ctx.plugins.load(t))
        await t.span("agent", () => this.initAgent())
        await t.span("replay", () =>
          import("./replay.ts").then(({ replay }) => replay(session, this))
        )
        return
      }

      const session = t.span("session", () => this.ctx.session())
      const plugins = t.span("plugins", (tt) => this.ctx.plugins.load(tt))

      const agent = session.then(() => t.span("agent", () => this.initAgent()))

      const history = Promise.all([session, plugins]).then(([s]) =>
        t.span("replay", () => import("./replay.ts").then(({ replay }) => replay(s, this)))
      )

      await Promise.all([agent, history])
    })

    if (this.ctx.flags.debug) console.debug(this.ctx.timings.format())

    // Hand control to the status signal
    this.#loading = false
    this.#state.busy = false
    this.#state.status = "ready"
    for (const node of this.#stickyLogs) node.state.sticky = false
    this.#stickyLogs = []
  }

  async initAgent(): Promise<void> {
    const { agent } = await loadAgent(this.ctx, {
      allow: async (req) => {
        const { allow } = await import("./permissions.ts")
        return await allow(req, this)
      },
    })
    if (this.isExiting()) {
      await agent.dispose()
      return
    }
    this.#agent = agent
    agentState(agent, this.#state)

    agent.ctx.on("session", async ({ session }) => {
      const { replay } = await import("./replay.ts")
      if (this.isExiting()) return
      this.renderer.stream.reset()
      await replay(session, this)
    })

    await this.loadResources()
    if (this.isExiting()) return
    await this.#ctx.loadModel(undefined, { notify: true })

    void import("./stream.ts").then(({ attachStream }) => attachStream(this))
  }

  async reload(): Promise<void> {
    await this.#ctx.loadConfig(true)
    this.#ctx.config.resources.refresh()
    this.#renderer.transparent = this.$.ui.transparent
    this.#agent?.ctx.invalidate("permissions")
    await this.loadResources()
    await this.#ctx.plugins.load()
    this.#notifier.notify("Plugins & resources **reloaded**.")
  }

  async loadResources(): Promise<void> {
    if (this.isExiting()) return
    const { pluginUpdates, installMissing } = await import("./plugins.ts")
    const installed = await installMissing(this)
    if (this.isExiting()) return
    if (!installed) void pluginUpdates(this)
    if (this.isExiting()) return
    await Promise.all([
      import("./skills.ts").then(({ loadSkills }) => loadSkills(this)),
      import("./commands.ts").then(({ loadCommands }) => loadCommands(this)),
      import("./resources.ts").then(({ notifyProjectResources }) => notifyProjectResources(this)),
    ])
  }
}
