import type { Globber } from "@zaly/shared/glob"
import type { Stats } from "node:fs"
import type { ConfigFile } from "../file.ts"
import type { PluginRef } from "../plugin/uri.ts"
import type { ConfigScope, ResourceFilter } from "../types.ts"

import { homePath, normPath } from "@zaly/shared"
import { globber } from "@zaly/shared/glob"
import { stat } from "node:fs/promises"
import { join } from "pathe"

export type ResourceType = (typeof RESOURCE_TYPES)[number]

export const RESOURCE_TYPES = ["plugins", "skills", "commands", "themes"] as const

const globs = {
  commands: "*.md",
  plugins: ["*.{ts,js,mts,mjs}", "*/index.{ts,js,mts,mjs}"],
  skills: "**/SKILL.md",
  themes: "*.json",
} as const satisfies Record<ResourceType, string | string[]>

async function expand(res: string, type: ResourceType) {
  const s = await stat(res).catch(() => undefined)
  if (!s) return []
  if (!s.isDirectory()) return [res]
  const { glob } = await import("@zaly/shared/glob")
  const cwd = normPath(res)
  const ret = await Array.fromAsync(
    glob(globs[type], {
      cwd,
      exclude: ["node_modules", ".git", "dist", "build"],
      follow: false,
      hidden: true,
      ignore: false,
      type: "file",
    })
  )
  return ret.map((path) => join(cwd, path))
}

export abstract class ResourceProvider {
  abstract get(type: ResourceType): Promise<string[]>
  abstract refresh(): void

  async themes() {
    return this.get("themes")
  }

  async commands() {
    return this.get("commands")
  }

  async skills() {
    return this.get("skills")
  }

  async plugins() {
    return this.get("plugins")
  }
}

export class ResourceMatcher {
  #rules: { match: Globber; enabled: boolean }[]
  #initial: boolean

  constructor(rules?: readonly string[], opts: { default?: boolean } = {}) {
    this.#initial =
      rules === undefined ? (opts.default ?? true) : (rules[0]?.startsWith("!") ?? false)
    this.#rules = (rules ?? []).map((rule) => ({
      enabled: !rule.startsWith("!"),
      match: globber([rule.startsWith("!") ? rule.slice(1) : rule]),
    }))
  }

  match(path: string): boolean {
    const paths = [path]
    for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1))
      paths.push(path.slice(0, slash))
    let enabled = this.#initial
    for (const rule of this.#rules) if (paths.some(rule.match)) enabled = rule.enabled
    return enabled
  }
}

export type ResourcePackOpts = {
  config: ConfigFile
  dir: string
  plugin?: PluginRef
}

export type PluginPack = ResourcePack & { plugin: PluginRef }

export class ResourcePack extends ResourceProvider {
  #config: ConfigFile
  #dir: string
  #stat?: Stats | false
  #resources = new Map<ResourceType, string[]>()
  #matchers = new Map<ResourceType, ResourceMatcher>()
  #plugin?: PluginRef
  #disabled: Set<ResourceType>
  #scope: ConfigScope

  constructor(
    ref: string | PluginRef,
    config: ConfigFile,
    scope: ConfigScope,
    opts: { disabled?: ResourceType[] } = {}
  ) {
    super()
    this.#scope = scope
    this.#config = config
    this.#dir = normPath(typeof ref === "string" ? ref : ref.dir)
    this.#plugin = typeof ref === "string" ? undefined : ref
    this.#disabled = new Set(opts.disabled)
  }

  get filter(): ResourceFilter {
    const ret = this.#config.$.resources?.[this.id] ?? {}
    if (this.scope === "user") return ret
    const filter = { ...ret, enabled: ret.enabled ?? false }
    return filter
  }

  matcher(type: ResourceType) {
    let matcher = this.#matchers.get(type)
    if (!matcher) {
      matcher = new ResourceMatcher(this.filter[type], {
        default: this.scope === "user" || this.isPlugin(),
      })
      this.#matchers.set(type, matcher)
    }
    return matcher
  }

  async updateFilter(filter: ResourceFilter) {
    await this.#config.set(["resources", this.id], filter)
    this.refresh()
  }

  get id() {
    const dir = homePath(this.#dir)
    if (this.#plugin && this.scope === "user") return this.#plugin.uri
    if (this.scope === "user" && this.#dir === this.#config.dir) return "."
    return dir
  }

  get enabled() {
    return this.filter.enabled ?? true
  }

  get plugin(): PluginRef | undefined {
    return this.#plugin
  }

  get scope(): ConfigScope {
    return this.#scope
  }

  get dir(): string {
    return this.#dir
  }

  async get(type: ResourceType) {
    let ret = this.#resources.get(type)
    if (!ret) this.#resources.set(type, (ret = await this.#get(type)))
    return ret
  }

  async all(type: ResourceType): Promise<Map<string, boolean>> {
    const all = await this.#get(type, false)
    return new Map(
      all.map((path) => [
        path,
        this.matcher(type).match(path.slice(this.dir.length + type.length + 2)),
      ])
    )
  }

  async #get(type: ResourceType, filter = true) {
    if (this.#disabled.has(type)) return []
    if (filter && !this.enabled) return []
    if (!(await this.exists())) return []
    const ret = await expand(join(this.dir, type), type)
    if (!filter) return ret
    return ret.filter((path) =>
      this.matcher(type).match(path.slice(this.dir.length + type.length + 2))
    )
  }

  async exists() {
    this.#stat ??= await stat(this.dir).catch(() => false)
    return this.#stat !== false && this.#stat.isDirectory()
  }

  refresh() {
    this.#stat = undefined
    this.#resources.clear()
    this.#matchers.clear()
  }

  isPlugin() {
    return !!this.#plugin
  }
}
