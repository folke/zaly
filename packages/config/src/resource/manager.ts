import type { ConfigManager, ConfigManagerOpts } from "../config.ts"
import type { ConfigFile } from "../file.ts"
import type { ConfigScope } from "../types.ts"
import type { PluginPack, ResourceType } from "./resource.ts"

import { normPath } from "@zaly/shared"
import { zalyPaths } from "@zaly/shared/paths"
import { pluginRef } from "../plugin/uri.ts"
import { RESOURCE_TYPES, ResourcePack, ResourceProvider } from "./resource.ts"

export type ResourcePackFilter = { scope?: ConfigScope; plugin?: boolean }

/** Resources are sorted from highest to lowest precedence. */
export class ResourceManager extends ResourceProvider {
  #packs: ResourcePack[] = []
  #disabled: Set<ResourceType>
  #config: ConfigManager

  constructor(config: ConfigManager, opts?: ConfigManagerOpts) {
    super()
    this.#config = config
    this.#disabled = new Set(opts?.disabled)

    // Project resources have the highest precedence
    if (config.trusted) this.#add(config.project, config.paths.env.data, config.paths.dotAgents)

    // User resources have the lowest precedence
    this.#add(config.user, zalyPaths.env.data, ["~/.agents"])
  }

  #add(config: ConfigFile, data: string, dotAgents?: string[]) {
    const user = this.#config.user
    this.#packs.push(new ResourcePack(config.dir, user, config.scope))
    for (const uri of config.$.packs ?? []) {
      const plugin = pluginRef(uri, {
        cwd: config.dir,
        data,
        scope: config.scope,
      })
      const pack = new ResourcePack(plugin, user, config.scope)
      this.#packs.push(pack)
    }

    // Add any skills from dotAgents paths
    if (!this.#disabled.has("skills")) {
      for (const dir of dotAgents ?? []) {
        this.#packs.push(
          new ResourcePack(dir, user, config.scope, {
            disabled: RESOURCE_TYPES.filter((t) => t !== "skills"),
          })
        )
      }
    }
    this.refresh()
  }

  list(filter: { plugin: true; scope?: ConfigScope }): PluginPack[]
  list(filter?: ResourcePackFilter): ResourcePack[]
  list(filter?: ResourcePackFilter): ResourcePack[] {
    return this.#packs.filter((res) => {
      if (!filter) return true
      if (filter.scope && res.scope !== filter.scope) return false
      if (filter.plugin !== undefined && res.isPlugin() !== filter.plugin) return false
      return true
    })
  }

  owner(path: string): ResourcePack | undefined {
    const file = normPath(path)
    let owner: ResourcePack | undefined
    for (const pack of this.#packs) {
      if (file.startsWith(`${pack.dir}/`) && (!owner || pack.dir.length > owner.dir.length))
        owner = pack
    }
    return owner
  }

  async get(type: ResourceType, scope?: ConfigScope): Promise<string[]> {
    if (this.#disabled.has(type)) return []
    const ret = await Promise.all(this.list({ scope }).map(async (res) => res.get(type)))
    return ret.flat()
  }

  override refresh() {
    this.#packs.forEach((res) => res.refresh())
  }
}
