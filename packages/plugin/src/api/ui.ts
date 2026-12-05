import type { Action, KeyBinding, Renderer, Theme } from "@zaly/tui"
import type { NotifProps } from "@zaly/tui/services/notifier"
import type { PickOpts } from "@zaly/tui/services/picker"
import type { ThemeLoader } from "@zaly/tui/themes"
import type { Overlay } from "@zaly/tui/widgets/overlay"
import type { Option } from "@zaly/tui/widgets/select"
import type { Plugin } from "../plugin.ts"

import { toLoader } from "../plugin.ts"

export class UiApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #host() {
    return this.#plugin.host
  }

  get #renderer(): Renderer {
    return this.#host.renderer
  }

  async pick<T extends Option = Option>(opts: PickOpts<T>): Promise<T | undefined> {
    return this.#host.pick(opts)
  }

  notify(msg: string, opts?: NotifProps): Overlay {
    return this.#host.notify(msg, { title: `Plugin ${this.#plugin.name}`, ...opts })
  }

  bind(binding: KeyBinding): () => void {
    this.#plugin.assertActive()
    const off = this.#renderer.bind(binding)
    this.#plugin.cleanup(off)
    return off
  }

  registerActions(...action: Action[]): () => void {
    this.#plugin.assertActive()
    const off = this.#renderer.actions.register(action)
    this.#plugin.cleanup(off)
    return off
  }

  get theme(): Theme {
    return this.#host.themes.active
  }

  set theme(t: Theme) {
    this.#host.themes.active = t
  }

  async themes(): Promise<Theme[]> {
    this.#plugin.assertLoaded()
    return this.#host.themes.list()
  }

  async loadTheme(id: string): Promise<Theme> {
    this.#plugin.assertLoaded()
    return this.#host.themes.load(id)
  }

  async registerTheme(name: string, theme: Partial<Theme> | ThemeLoader) {
    this.#plugin.assertActive()
    const { themeRegistry } = await import("@zaly/tui/themes")
    this.#plugin.assertActive()
    this.#plugin.cleanup(themeRegistry.register(name, toLoader(theme)))
  }
}
