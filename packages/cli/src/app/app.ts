import type { Agent } from "@zaly/agent"
import type { ConfigManager, ResolvedConfig, StreamMode, StreamView } from "@zaly/config"
import type { AppStartup, AppState } from "@zaly/plugin"
import type { ActionDef, Actions, Node, SignalStore } from "@zaly/tui"
import type { Renderer } from "@zaly/tui/renderer"
import type { Notifier } from "@zaly/tui/services/notifier"
import type { Picker } from "@zaly/tui/services/picker"
import type { CliContext } from "../core/ctx.ts"
import type { Span } from "../core/timings.ts"
import type { Composer } from "./composer.ts"
import type { AppInput } from "./input.ts"

import { defaultSettings, resolveStreamMode } from "@zaly/config"
import { createStore, effect, memo, signal, toAccessor, untrack } from "@zaly/tui"
import { createRenderer } from "@zaly/tui/renderer"
import { agentState, loadAgent } from "../core/agent.ts"
import { appUi, autocompleteOverlay } from "./widgets/ui.ts"

export type InternalAppState = AppState & {
  footer: ResolvedConfig["ui"]["footer"]
  header: ResolvedConfig["ui"]["header"]
}

/**
 * App = the long-lived glue between Agent and Renderer. Startup is
 * split into three phases so the UI paints before the agent loads:
 *
 *   A. sync           createRenderer → mount UI → first paint
 *   B. session+agent  loadSession → replay history; buildAgent → wire
 *
 * Phase A paints the UI before Phase B runs in the
 * background; the composer's `busy` signal gates submit until Phase B
 * completes, so typing during load is fine but Enter is a no-op.
 */
export class App {
  #ctx: CliContext
  #renderer!: Renderer
  #notifier!: Notifier
  #picker!: Picker
  #inputs?: AppInput
  #composer!: Composer
  // Logs added during the loading phase are sticky until the agent is ready,
  // so that the user can see them (will be at the bottom of the stream)
  #stickyLogs: Node[] = []
  #state: SignalStore<InternalAppState>
  #working = signal(0)

  private constructor(ctx: CliContext) {
    this.#ctx = ctx
    this.#state = createStore<InternalAppState>(
      {
        busy: true,
        cwd: ctx.config.paths.cwd,
        footer: structuredClone(ctx.config.$.ui.footer),
        header: structuredClone(ctx.config.$.ui.header),
        scroll: { below: 0, offset: 0, total: 0 },
        startup: { ready: {} },
        status: "loading",
        view: ctx.$.ui.viewCycle[0],
        views: structuredClone(ctx.$.ui.views),
        working: true,
      },
      { equals: { usage: false } }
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
    return this.#ctx.agent
  }

  get state(): InternalAppState {
    return this.#state
  }

  get vim() {
    return this.#inputs?.vim
  }

  get composer(): Composer {
    return this.#composer
  }

  get actions(): Actions {
    return this.#renderer.actions
  }

  get ctx(): CliContext {
    return this.#ctx
  }

  getMode(type?: Exclude<keyof StreamView, "mode">, key = ""): StreamMode {
    const view =
      this.state.views[this.state.view] ??
      this.state.views[this.$.ui.viewCycle[0]] ??
      defaultSettings.ui.views.preview
    return resolveStreamMode(view, type, key)
  }

  track(k: Partial<AppStartup> | keyof AppStartup["ready"]): void {
    const patch = typeof k === "string" ? { ready: { [k]: performance.now() } } : k
    this.#state.startup = {
      ...this.#state.startup,
      ...patch,
      ready: { ...this.#state.startup.ready, ...patch.ready },
    }
  }

  static async run(ctx: CliContext): Promise<void> {
    const app = new App(ctx)
    await ctx.timings.span("renderer", () => app.#initRenderer())
    const interrupt = () => ctx.exit(130)
    const terminate = () => ctx.exit(143)
    const restoreTerminal = () => app.renderer.stop()
    process.on("SIGINT", interrupt)
    process.on("SIGTERM", terminate)
    process.once("exit", restoreTerminal)
    try {
      const startup = app.#initSessionAndAgent().catch((error) => {
        if (!ctx.exiting) app.#handleInitError(error)
      })
      const code = await ctx.waitExit()
      if (code !== 0) process.exitCode = code
      await startup
    } finally {
      process.off("SIGINT", interrupt)
      process.off("SIGTERM", terminate)
      process.off("exit", restoreTerminal)
    }
  }

  isExiting(): boolean {
    return this.#ctx.exiting
  }

  async yank(text: string, opts: { notify?: boolean } = {}) {
    const ok = await this.ctx.logger.try(async () => {
      const { clipboard } = await import("@zaly/tui/clipboard")
      return clipboard.write(text)
    })
    if (ok && opts.notify !== false)
      this.notify(`Copied ${text.length} characters to clipboard`, {
        level: "info",
        timeout: 2000,
        title: "Clipboard",
      })
  }

  /** Phase A — synchronous UI. No agent, no session. */
  async #initRenderer(): Promise<void> {
    const [{ box }, { createComposer }, { createAppInput }] = await Promise.all([
      import("@zaly/tui/widgets/box"),
      import("./composer.ts"),
      import("./input.ts"),
    ])
    const mode = this.ctx.flags.renderer ?? this.$.ui.renderer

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
          const starting = untrack(() => !this.#state.startup.ready.replay)
          const n = box({ padding: [1, 0, 0, 0], sticky: starting }, node)
          if (starting) this.#stickyLogs.push(n)
          return n
        },
      },
      theme: themes.active,
      transparent: this.$.ui.transparent,
    })
    this.#ctx.renderer = this.#renderer
    this.#renderer.debug = !!this.#ctx.flags.debug

    themes.on("active", ({ active }) => (this.#renderer.theme = active))
    this.#renderer.on("system-theme", ({ theme }) => {
      if (themes.active.id === theme.id) themes.active = theme
    })

    const refresh = () => {
      const ui = this.$.ui
      this.#renderer.transparent = ui.transparent
      if (!ui.views[this.state.view]) this.state.view = ui.viewCycle[0]
      this.#state.views = structuredClone(this.$.ui.views)
    }
    this.ctx.config.on("refresh", refresh)
    this.ctx.config.on("update", refresh)

    this.#renderer.selection.on("selection", async ({ text }) => {
      if (!this.$.ui.copyOnSelect) return
      if (text.trim() === "") return
      await this.yank(text)
    })

    this.#renderer.stream.on("scroll", ({ offset, total, below }) => {
      this.#state.scroll = { below, offset, total }
    })

    void this.initActions()

    const [{ Dialog }, { Notifier }, { Picker }] = await Promise.all([
      import("@zaly/tui/services/dialog"),
      import("@zaly/tui/services/notifier"),
      import("@zaly/tui/services/picker"),
    ])

    this.#notifier = new Notifier(this.#renderer.overlay)

    await this.#ctx.flush()
    if (this.isExiting()) return
    this.#ctx.notify = this.notify

    this.#inputs = await createAppInput(this)
    this.#composer = await createComposer(this)
    this.#renderer.ui.add(() =>
      appUi({ app: this, composer: this.#composer, widgets: this.#ctx.widgets })
    )
    this.#picker = new Picker(this.#renderer.overlay, this.#composer.input)
    this.#ctx.pick = this.#picker.pick.bind(this.#picker)

    this.#ctx.dialog = new Dialog(this.renderer.overlay)

    this.#renderer.overlay.add(() =>
      autocompleteOverlay({
        actions: this.#renderer.actions,
        app: this,
        composer: this.#composer.input,
        enabled: memo(() => !this.#picker.isOpen()),
      })
    )

    effect(() => {
      this.#state.working = this.#state.busy || this.#working.get() > 0
    })
    effect(() => this.#renderer.terminal.setProgress(this.#state.working ? "loading" : undefined))

    this.#renderer.start()

    void import("./git.ts").then(({ watchGitBranch }) => {
      if (this.isExiting()) return
      const ac = new AbortController()
      this.ctx.events.on("exit", () => ac.abort())
      return watchGitBranch(
        this.config.paths.cwd,
        (branch) => (this.#state.gitBranch = branch),
        ac.signal
      )
    })

    // Replay logs that were captured during startup, before the renderer was ready.
    try {
      for (const log of this.#ctx.startupLogs) this.#renderer.logger.$log(log.level, ...log.msg)
    } catch (error) {
      this.#ctx.logger.error("Error replaying logs:", error)
    }

    await this.#renderer.render()
    this.track("ui")
  }

  async initActions(): Promise<void> {
    const { appActions } = await import("./actions.ts")
    this.#renderer.actions.register(appActions({ app: this }), { default: false })

    const keymap: Record<string, ActionDef> = {}
    for (const [id, pattern] of Object.entries(this.#ctx.config.$.keymap ?? {})) {
      if (typeof pattern === "string") keymap[id] = { keys: [pattern] }
      else if (Array.isArray(pattern)) keymap[id] = { keys: pattern }
      else keymap[id] = pattern as Exclude<typeof pattern, string | readonly string[]>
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
    this.notify(error instanceof Error ? error.message : String(error), {
      level: "error",
    })
  }

  loadPlugins(span?: Span): Promise<number> {
    const plugins = this.ctx.plugins
    return plugins.load({
      span,
      state: this.#state,
      vim: () => this.vim,
    })
  }

  /** Phase B — load session first (cheap), paint replay, then build
   *  the agent (heavy). The user sees their conversation history
   *  before model resolution finishes. */
  async #initSessionAndAgent(): Promise<void> {
    await this.ctx.timings.span("startup", async (t) => {
      let serial = Promise.resolve<void>(undefined)

      const run = <T>(name: keyof AppStartup["ready"], fn: (span: Span) => Promise<T>) => {
        const start = async () => {
          if (this.isExiting()) return
          const result = await t.span(name, fn)
          this.track(name)
          return result
        }

        if (this.ctx.timings.parallel) return start()

        const result = serial.then(start)
        serial = result.then(
          () => undefined,
          () => undefined
        )
        return result
      }

      const session = run("session", () => this.ctx.session())
      const plugins = run("plugins", (tt) =>
        this.loadPlugins(tt).then((count) => this.track({ plugins: { count, ms: tt.duration } }))
      )

      // Let both startup tasks finish before propagating either failure.
      await Promise.allSettled([session, plugins])
      const [s] = await Promise.all([session, plugins])

      await run("replay", async () => {
        const { replay } = await import("./replay.ts")
        await replay({ app: this, header: true, session: s })
      })
      await run("agent", () => this.initAgent())
    })

    if (this.isExiting()) return
    if (this.ctx.flags.debug) {
      console.info(`\`\`\`\n${this.ctx.timings.format()}\n\`\`\``)
      console.info(this.#state.startup)
    }

    // Hand control to the status signal
    this.#state.busy = false
    this.#state.status = "ready"
    for (const node of this.#stickyLogs) node.state.sticky = false
    this.#stickyLogs = []

    void this.postStartup().catch((error) => {
      if (!this.isExiting()) this.#handleInitError(error)
    })
  }

  async initAgent(): Promise<void> {
    const { agent } = await loadAgent(this.ctx, {
      allow: async (req) => {
        const { allow } = await import("./permissions.ts")
        return await allow(req, this)
      },
    })
    if (this.isExiting()) return
    agentState(agent, this.#state)

    agent.ctx.on("session", async ({ session }) => {
      const { replay } = await import("./replay.ts")
      if (this.isExiting()) return
      this.renderer.stream.reset()
      await replay({ app: this, header: true, session })
    })

    await this.#ctx.loadModel(undefined, { notify: true })
    if (this.isExiting()) return

    await import("./stream.ts").then(({ attachStream }) => attachStream(this))
  }

  async postStartup(): Promise<void> {
    if (this.isExiting()) return
    await import("./skills.ts").then(({ attachSkills }) => attachSkills(this))
    const { confirmProjectTrust } = await import("./resources.ts")
    const trusted = await confirmProjectTrust(this)
    if (this.isExiting()) return
    await (trusted ? this.reload() : this.loadResources())
    if (!this.isExiting()) await this.#ctx.mcp()
  }

  async reload(): Promise<void> {
    await this.#ctx.config.refresh()
    await this.loadPlugins()
    await this.loadResources()
    this.notify("Plugins & resources **reloaded**.")
  }

  async loadResources(): Promise<void> {
    if (this.isExiting()) return
    const { installMissingPacks } = await import("./packs.ts")
    await installMissingPacks(this)
    if (this.isExiting()) return
    void import("./updates.ts").then(({ checkUpdates }) => checkUpdates(this))
    if (this.isExiting()) return
    await Promise.all([
      import("./commands.ts").then(({ loadCommands }) => loadCommands(this)),
      import("./resources.ts").then(({ notifyProjectResources }) => notifyProjectResources(this)),
    ])
    void this.missing()
  }

  async missing(): Promise<void> {
    const tools = await this.#ctx.tools()
    const missingTools = tools.missing()
    if (missingTools.length) {
      this.notify(
        `The following tools are **missing**: ${missingTools.map((t) => `\`${t}\``).join(", ")}`,
        { level: "warn" }
      )
    }
    const prompts = await this.#ctx.prompts()
    const missingPrompts = prompts.missing()
    if (missingPrompts.length) {
      this.notify(
        `The following prompts are **missing**: ${missingPrompts
          .map((t) => `\`${t}\``)
          .join(", ")}`,
        { level: "warn" }
      )
    }
  }
}
