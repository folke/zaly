import type { BufferView } from "@zaly/tui/edit"
import type { VimMap, VimMapOptions, VimMapping, VimMode, VimOpt, VimRegister } from "@zaly/tui/vim"
import type { Plugin } from "../host/plugin.ts"

import { defaultVimOpt } from "@zaly/tui/vim/opt"

export class VimApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #vim() {
    this.#plugin.assertActive()
    return this.#plugin.host.vim
  }

  get opt(): VimOpt {
    return this.#vim?.opt ?? { ...defaultVimOpt }
  }

  get mode(): VimMode | undefined {
    return this.#vim?.mode
  }

  get operator(): Readonly<{ keys: string; desc?: string }> | undefined {
    return this.#vim?.operator
  }

  /** Read a register, consulting the clipboard provider for +. */
  async getRegister(name?: string): Promise<Readonly<VimRegister> | undefined> {
    return this.#vim?.getRegister(name)
  }

  get maps(): readonly VimMap[] {
    return this.#vim?.maps ?? []
  }

  map(keys: string, mapping: VimMapping, opts: VimMapOptions = {}): () => void {
    return this.#plugin.cleanup(this.#vim?.map(keys, mapping, opts) ?? (() => {}))
  }

  get focus(): BufferView | undefined {
    return this.#vim?.focus
  }
}
