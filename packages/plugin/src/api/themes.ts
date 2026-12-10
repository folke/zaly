import type { Theme } from "@zaly/tui"
import type { CustomTheme, ThemeCollection } from "@zaly/tui/themes"
import type { Plugin } from "../host/plugin.ts"

/** Discover, load, and register themes without changing the active UI theme. */
export class ThemesApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #themes(): ThemeCollection {
    this.#plugin.assertLoaded()
    return this.#plugin.host.themes
  }

  /**
   * Resolve a theme by ID, preferring registered themes over configured files
   * and built-ins. Also accepts a `.json` file path. Does not apply the theme.
   */
  async load(id: string): Promise<Theme> {
    return this.#themes.load(id)
  }

  /** List resolved themes from plugin registrations, configured files, and built-ins, once per ID. */
  async list(): Promise<Theme[]> {
    return this.#themes.list()
  }

  /**
   * Make a custom theme available by ID without applying it. Requires an active
   * plugin. The returned function unregisters it early; otherwise it is removed
   * when the plugin unloads.
   */
  register(theme: CustomTheme): () => void {
    this.#plugin.assertActive()
    return this.#plugin.cleanup(this.#themes.register(theme))
  }
}
