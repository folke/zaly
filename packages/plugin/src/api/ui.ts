import type { Tool } from "@zaly/ai"
import type { ArgsOpts } from "@zaly/shared/args"
import type { ActionSpec, KeyBinding, Theme } from "@zaly/tui"
import type { ConfirmProps, InputProps } from "@zaly/tui/services/dialog"
import type { NotifHandle, NotifProps } from "@zaly/tui/services/notifier"
import type { PickOpts } from "@zaly/tui/services/picker"
import type { Overlay, OverlayState } from "@zaly/tui/widgets/overlay"
import type { Option } from "@zaly/tui/widgets/select"
import type { TextContent } from "@zaly/tui/widgets/text"
import type { NodeOf, WidgetFactory } from "@zaly/tui/widgets/widget"
import type { Plugin } from "../host/plugin.ts"
import type {
  AppState,
  CustomWidgets,
  SessionNodeWidget,
  StreamView,
  StreamWidget,
  ToolWidget,
} from "../types.ts"

import { defaultSettings } from "@zaly/config"
import { readonly } from "@zaly/shared"
import { TerminalApi } from "./terminal.ts"
import { ThemesApi } from "./themes.ts"

/** Access terminal UI services and register plugin UI extensions. */
export class UiApi {
  #plugin: Plugin
  #themesApi?: ThemesApi
  #terminalApi?: TerminalApi
  #overlays = new Set<Overlay>()

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
    plugin.cleanup(() => {
      for (const overlay of this.#overlays) overlay.close()
    })
  }

  /** Whether the host has a terminal renderer. Check before opening a picker or prompt. */
  get interactive() {
    return !!this.#host.renderer
  }

  get #host() {
    return this.#plugin.host
  }

  /** Access the theme catalog to list, load, or register themes. */
  get themes(): ThemesApi {
    return (this.#themesApi ??= new ThemesApi(this.#plugin))
  }

  /** Set the terminal title or request a notification from the terminal emulator. */
  get terminal(): TerminalApi {
    return (this.#terminalApi ??= new TerminalApi(this.#plugin))
  }

  /** The current shared UI theme. */
  get theme(): Theme {
    this.#plugin.assertLoaded()
    return this.#plugin.host.themes.active
  }

  /** Apply a shared UI theme. Requires an active plugin and is not rolled back on unload. */
  set theme(theme: Theme) {
    this.#plugin.assertActive()
    this.#plugin.host.themes.active = theme
  }

  get state(): Readonly<AppState> {
    this.#plugin.assertLoaded()
    let state = this.#plugin.host.state
    if (!state) {
      // Non-interactive, so fall back to a non-reactive partial state
      const status = this.#plugin.host.agent?.status ?? "loading"
      const busy = status !== "idle" && status !== "paused"
      state = {
        busy,
        cwd: this.#plugin.api.agent.cwd,
        scroll: { below: 0, offset: 0, total: 0 },
        startup: { ready: {} },
        status,
        view: this.#host.config.$.ui.viewCycle[0],
        views: structuredClone(this.#host.config.$.ui.views),
        working: busy,
      }
    }
    return readonly(state)
  }

  /** Open a picker and return the selected option, or `undefined` if dismissed. */
  async pick<T extends Option = Option>(opts: PickOpts<T>): Promise<T | undefined> {
    return this.#host.pick(opts)
  }

  /** Prompt for text. Returns `undefined` if dismissed or there is no dialog service. */
  async input(opts: string | InputProps): Promise<string | undefined> {
    return this.#host.dialog?.input(opts)
  }

  /** Return `true` for yes, `false` for no, or `undefined` if dismissed or unavailable. */
  async confirm(opts: string | ConfirmProps): Promise<boolean | undefined> {
    return this.#host.dialog?.confirm(opts)
  }

  get view(): StreamView & { name: string } {
    this.#plugin.assertLoaded()
    for (const name of [this.state.view, this.#host.config.$.ui.viewCycle[0]]) {
      const view = this.state.views[name]
      if (view) return { ...view, name }
    }
    return { ...defaultSettings.ui.views.preview, name: "preview" }
  }

  set view(value: string | (StreamView & { name: string })) {
    this.#plugin.assertActive()
    if (!this.interactive) return
    const state = this.#plugin.host.state
    if (!state) return
    const name = typeof value === "string" ? value : value.name
    if (typeof value !== "string") {
      const { name: _, ...view } = value
      state.views = { ...state.views, [name]: view }
    }
    if (!Object.hasOwn(state.views, name) || !state.views[name])
      throw new Error(`View does not exist: \`${name}\``)
    state.view = name
  }

  /**
   * Open a widget in a dialog overlay. Call `close()` on the returned overlay
   * to remove it and unmount the widget. Open overlays also close on plugin
   * unload. Returns `undefined` without a terminal dialog service.
   */
  overlay<T extends WidgetFactory>(
    w: T,
    opts: Partial<OverlayState> = {}
  ): Overlay<[NodeOf<T>]> | undefined {
    this.#plugin.assertActive()
    const ret = this.#host.dialog?.overlay(w, opts)
    if (ret) {
      this.#overlays.add(ret)
      ret.on("unmount", () => this.#overlays.delete(ret))
    }
    return ret
  }

  /**
   * Append a one-off widget to the transcript, wrapped in a bubble by default.
   * Set `bubble` to a custom style or to `false` to omit the wrapper.
   * The entry is not saved to the session, replayed, or sent to the model.
   * Resolves once the widget is appended, without waiting for it to render.
   * Without a terminal renderer, this is a no-op.
   */
  async append(widget: StreamWidget): Promise<void> {
    if (!this.interactive) return
    this.#plugin.assertActive()
    return this.#host.append(widget)
  }

  /**
   * Execute an action by ID, using the current focus as its target.
   * Returns whether a handler was found, not the handler's result or completion.
   * Requires an active plugin; returns false without a terminal renderer.
   */
  execAction(action: string, args?: Record<string, unknown>): boolean {
    this.#plugin.assertActive()
    return (
      this.#host.renderer?.actions.dispatch(action, {
        args: args ? { $: "", _: [], ...args } : undefined,
        source: "plugin",
      }) ?? false
    )
  }

  /**
   * Send a notification titled `Plugin <name>` unless a title is supplied.
   * Returns a closable notification handle in the UI, or nothing when logged instead.
   */
  notify(msg: TextContent, opts?: NotifProps): NotifHandle | void {
    return this.#host.notify(msg, { title: `Plugin ${this.#plugin.name}`, ...opts })
  }

  /**
   * Register a key binding until plugin unload, returning a function to remove
   * it early. Requires an active plugin. Without a renderer, returns a no-op.
   */
  bind(binding: KeyBinding): () => void {
    this.#plugin.assertActive()
    if (!this.#host.renderer) return () => {}
    const off = this.#host.renderer.bind(binding)
    this.#plugin.cleanup(off)
    return off
  }

  /**
   * Register an action until plugin unload. The handler's arguments are inferred
   * from the action's `args` definition. Requires an active plugin. Without a
   * renderer, returns a no-op.
   *
   * @returns A function that unregisters the action early.
   */
  registerAction<T extends ArgsOpts = ArgsOpts>(action: ActionSpec<T>): () => void {
    this.#plugin.assertActive()
    if (!this.#host.renderer) return () => {}
    const off = this.#host.renderer.actions.register([action])
    this.#plugin.cleanup(off)
    return off
  }

  /**
   * Register a custom renderer for a widget type and kind, even without an
   * attached terminal renderer. Requires an active plugin. The returned
   * function unregisters it early; otherwise it is removed on unload.
   */
  registerWidget<T extends Tool = Tool>(widget: ToolWidget<T>): () => void
  registerWidget<Data extends object>(
    widget: SessionNodeWidget<"custom", Data> | SessionNodeWidget<"state", Data>
  ): () => void
  registerWidget(widget: CustomWidgets): () => void
  registerWidget(widget: CustomWidgets): () => void {
    this.#plugin.assertActive()
    const off = this.#host.widgets.register(widget)
    this.#plugin.cleanup(off)
    return off
  }
}
