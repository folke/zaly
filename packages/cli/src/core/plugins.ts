import type { McpRegistration } from "@zaly/ai/mcp"
import type { AppState } from "@zaly/plugin"
import type { Plugin, PluginHost, PluginHostEvents } from "@zaly/plugin/host"
import type { Vim } from "@zaly/tui/vim"
import type { CliContext } from "./ctx.ts"
import type { HealthCheck } from "./doctor.ts"
import type { Span } from "./timings.ts"

import { loadPlugin } from "@zaly/plugin/host"
import { Emitter, prettyPath } from "@zaly/shared"

export type PluginLoadOptions = {
  state?: AppState
  span?: Span
  vim?: () => Vim | undefined
}

export class PluginManager {
  #ctx: CliContext
  #plugins: Plugin[] = []
  #mcp = new Set<McpRegistration>()
  #loadRequested = false
  #loading = Promise.resolve()
  #events = new Emitter<PluginHostEvents>()
  #ac = new AbortController()

  constructor(ctx: CliContext) {
    this.#ctx = ctx
    ctx.events.on("agent", (event) => this.#events.emit("agent", event))
  }

  get plugins(): readonly Plugin[] {
    return this.#plugins
  }

  get mcpServers(): readonly McpRegistration[] {
    return [...this.#mcp]
  }

  registerMcpServer(reg: McpRegistration): () => void {
    const previous = this.mcpServers.findLast(({ id }) => id === reg.id)
    if (previous)
      this.#ctx.logger
        .child("plugins")
        .warn(`MCP server ${reg.id}: ${reg.source} overrides ${previous.source}`)
    const scope = reg.plugin
      ? (this.#ctx.config.resources.owner(reg.plugin)?.scope ?? "user")
      : (reg.scope ?? "user")
    const entry = { ...reg, scope }
    this.#mcp.add(entry)
    void this.#ctx.events.emit("mcp-change")
    return () => {
      if (this.#mcp.delete(entry)) void this.#ctx.events.emit("mcp-change")
    }
  }

  async dispose(plugins = [...this.#plugins]): Promise<void> {
    this.#ac.abort()
    this.#plugins = []
    for (const plugin of plugins) {
      try {
        // oxlint-disable-next-line no-await-in-loop
        await plugin.dispose()
      } catch (error) {
        this.#ctx.logger
          .child("plugins")
          .error(`Failed to dispose plugin \`${plugin.path}\`:`, error)
      }
    }
  }

  get loading(): Promise<void> {
    return this.#loading
  }

  get health(): HealthCheck[] {
    return this.#plugins.map((p) => p.health).filter((check): check is HealthCheck => !!check)
  }

  async load(opts: PluginLoadOptions = {}): Promise<number> {
    const trigger = this.#loadRequested ? "reload" : "startup"
    this.#loadRequested = true
    const run = () => this.#load(opts, trigger)
    this.#loading = this.#loading.then(run, run)
    await this.#loading

    void this.#ctx.events.emit("plugins", { plugins: this.#plugins })
    return this.#plugins.length
  }

  async #load(opts: PluginLoadOptions, trigger: "startup" | "reload"): Promise<void> {
    await this.dispose()

    // --no-plugins
    if (this.#ctx.flags.plugins === false) return

    this.#ac = new AbortController()
    const ac = this.#ac

    const ctx = this.#ctx
    if (ctx.exiting) return
    const t = opts.span ?? ctx.timings

    const paths = [...(await t.span("resources", () => ctx.config.resources.plugins()))]
    if (ctx.flags.plugin && !paths.includes(ctx.flags.plugin)) paths.push(ctx.flags.plugin)

    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (ctx.exiting || !paths.length) return

    const host = await t.span("host", async (): Promise<PluginHost> => ({
      get agent() {
        return ctx.$agent
      },
      append: async (w) => {
        const { widget } = await import("@zaly/tui/widgets/widget")
        const { bubble } = await import("../app/widgets/bubble.ts")
        ctx.renderer?.stream.append(() => {
          const node = widget(w)({})
          return w.bubble === false ? node : bubble({ style: w.bubble }, node)
        })
      },
      config: ctx.config,
      dialog: ctx.$dialog,
      events: this.#events,
      log: ctx,
      logger: ctx.logger.child("plugin"),
      model: await ctx.models(),
      notify: ctx.notify,
      pick: ctx.pick,
      prompts: await ctx.prompts(),
      registerMcpServer: (reg) => this.registerMcpServer(reg),
      renderer: ctx.renderer,
      state: opts.state,
      switchSession: (session, o) =>
        import("../core/session.ts").then(({ switchSession }) => switchSession(session, ctx, o)),
      themes: await ctx.themes(),
      tools: await ctx.tools(),
      get vim() {
        return opts.vim?.()
      },
      widgets: ctx.widgets,
    }))

    const results = await t.span("load plugins", (tt) =>
      ctx.timings.all(
        paths.map((path) => () => tt.span(prettyPath(path), () => loadPlugin(path, host)))
      )
    )
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    if (ctx.exiting) {
      await this.dispose(results.flatMap((result) => (result.ok ? [result.plugin] : [])))
      return
    }

    for (const result of results) {
      if (result.ok) this.#plugins.push(result.plugin)
      else
        ctx.notify(`Failed to load plugin **${result.plugin.name}**:\n${result.error.message}`, {
          level: "error",
          title: `Plugin ${result.plugin.name}`,
        })
    }

    const sessionReady = () =>
      this.#events.emit(
        "session:ready",
        trigger === "reload"
          ? { signal: ac.signal, trigger }
          : { action: ctx.agent.session.head ? "resume" : "new", signal: ac.signal, trigger }
      )
    if (ctx.$agent) void sessionReady()
    else ctx.events.once("agent", sessionReady, { signal: ac.signal })
  }
}
