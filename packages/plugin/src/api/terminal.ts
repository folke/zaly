import type { Plugin } from "../host/plugin.ts"

/** Set the terminal title or request a notification from the terminal emulator. */
export class TerminalApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  /** Set the terminal window or tab title. No-op in headless mode. */
  setTitle(title: string): void {
    this.#plugin.assertActive()
    this.#plugin.host.renderer?.terminal.setTitle(title)
  }

  /**
   * Request a desktop notification from the terminal emulator, not an in-app
   * toast. The emulator may ignore it. No-op in headless mode.
   */
  notify(message: string): void {
    this.#plugin.assertActive()
    this.#plugin.host.renderer?.terminal.notify(message)
  }
}
