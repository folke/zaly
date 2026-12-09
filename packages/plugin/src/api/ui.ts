import type { Action, KeyBinding, Theme } from "@zaly/tui"
import type { NotifProps } from "@zaly/tui/services/notifier"
import type { PickOpts } from "@zaly/tui/services/picker"
import type { ConfirmProps, InputProps } from "@zaly/tui/services/prompt"
import type { Overlay } from "@zaly/tui/widgets/overlay"
import type { Option } from "@zaly/tui/widgets/select"
import type { Plugin } from "../host/plugin.ts"
import type { CustomWidget } from "../types.ts"

import { ThemesApi } from "./themes.ts"

export class UiApi {
  #plugin: Plugin
  #themesApi?: ThemesApi

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get interactive() {
    return !!this.#host.renderer
  }

  get #host() {
    return this.#plugin.host
  }

  get themes(): ThemesApi {
    return (this.#themesApi ??= new ThemesApi(this.#plugin))
  }

  get theme(): Theme {
    this.#plugin.assertLoaded()
    return this.#plugin.host.themes.active
  }

  set theme(theme: Theme) {
    this.#plugin.assertActive()
    this.#plugin.host.themes.active = theme
  }

  async pick<T extends Option = Option>(opts: PickOpts<T>): Promise<T | undefined> {
    return this.#host.pick(opts)
  }

  async input(opts: string | InputProps): Promise<string | undefined> {
    return this.#host.input(opts)
  }

  async confirm(opts: string | ConfirmProps): Promise<boolean | undefined> {
    return this.#host.confirm(opts)
  }

  notify(msg: string, opts?: NotifProps): Overlay | void {
    return this.#host.notify(msg, { title: `Plugin ${this.#plugin.name}`, ...opts })
  }

  bind(binding: KeyBinding): () => void {
    this.#plugin.assertActive()
    if (!this.#host.renderer) return () => {}
    const off = this.#host.renderer.bind(binding)
    this.#plugin.cleanup(off)
    return off
  }

  registerActions(...action: Action[]): () => void {
    this.#plugin.assertActive()
    if (!this.#host.renderer) return () => {}
    const off = this.#host.renderer.actions.register(action)
    this.#plugin.cleanup(off)
    return off
  }

  registerWidget(widget: CustomWidget): () => void {
    this.#plugin.assertActive()
    const off = this.#host.widgets.register(widget)
    this.#plugin.cleanup(off)
    return off
  }
}
