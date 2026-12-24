import type { BufferView } from "@zaly/tui"
import type {
  VimMap,
  VimMapOptions,
  VimMapping,
  VimMode,
  VimOptionValues,
  VimRegister,
} from "@zaly/tui/vim"
import type { Plugin } from "../host/plugin.ts"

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

  get opt(): VimOptionValues {
    return (
      this.#vim?.opts ?? {
        expandTab: false,
        joinSpaces: false,
        leader: " ",
        shiftRound: false,
        shiftWidth: 0,
        tabWidth: 4,
        timeoutlen: 1000,
        wrap: "word",
      }
    )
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
