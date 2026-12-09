import type { Theme } from "@zaly/tui"
import type { CustomTheme, ThemeCollection } from "@zaly/tui/themes"
import type { Plugin } from "../host/plugin.ts"

export class ThemesApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #themes(): ThemeCollection {
    this.#plugin.assertLoaded()
    return this.#plugin.host.themes
  }

  async load(id: string): Promise<Theme> {
    return this.#themes.load(id)
  }

  async list(): Promise<Theme[]> {
    return this.#themes.list()
  }

  register(theme: CustomTheme): () => void {
    this.#plugin.assertActive()
    return this.#plugin.cleanup(this.#themes.register(theme))
  }
}
