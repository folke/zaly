import type { ModelsJson } from "@zaly/ai"
import type { Logger } from "@zaly/shared/logger"
import type { ProjectPaths } from "@zaly/shared/paths"
import type { ResourceType } from "./resource/resource.ts"
import type { Config, ResolvedConfig, State } from "./types.ts"

import { validatePermissionPaths } from "@zaly/agent"
import { Emitter, normPath, prettyPath } from "@zaly/shared"
import { JsonFile } from "@zaly/shared/json"
import { zalyPaths } from "@zaly/shared/paths"
import { dirname } from "pathe"
import { defaultSettings } from "./defaults.ts"
import { ConfigFile } from "./file.ts"
import { ResourceManager } from "./resource/manager.ts"
import { merge } from "./utils.ts"

type ConfigPatch = Config | ((prev?: Config) => Config)

export type ConfigManagerOpts = {
  cwd?: string
  disabled?: ResourceType[]
  /** Settings to override coming from CLI flags. */
  settings?: Config
  logger: Logger
}

export type ConfigEvents = {
  refresh: { config: ResolvedConfig }
  update: { patch: ConfigPatch; scope: "user" | "project" }
}

export class ConfigManager extends Emitter<ConfigEvents> {
  #opts: ConfigManagerOpts
  #cwd: string
  #config?: ResolvedConfig
  #user: ConfigFile<"user">
  #project: ConfigFile<"project">
  #paths: ProjectPaths
  #resources?: ResourceManager
  #state: JsonFile<State, State>
  #models: JsonFile<ModelsJson, ModelsJson>
  #loaded = false

  constructor(opts: ConfigManagerOpts) {
    super()
    this.#opts = opts
    this.#cwd = normPath(opts.cwd)
    this.#paths = zalyPaths.project(this.#cwd)
    this.#state = new JsonFile(zalyPaths.state, {
      default: {},
      logger: this.#opts.logger.child("state"),
      schema: "https://zaly.dev/schemas/state.schema.json",
      validate: (data) =>
        import("./schemas/state.ts").then(({ validateState }) => validateState(data)),
    })
    this.#models = new JsonFile(zalyPaths.models, {
      default: {} as ModelsJson,
      logger: this.#opts.logger.child("models"),
      schema: "https://zaly.dev/schemas/models.schema.json",
      validate: (data) =>
        import("./schemas/models.ts").then(({ validateModels }) => validateModels(data)),
    })
    this.#user = new ConfigFile(zalyPaths.env, "user", this.#opts.logger)
    this.#project = new ConfigFile(this.#paths.env, "project", this.#opts.logger, this.#user)
  }

  static async load(opts: ConfigManagerOpts): Promise<ConfigManager> {
    const manager = new ConfigManager(opts)
    return manager.refresh()
  }

  get config(): ResolvedConfig {
    if (this.#config) return this.#config
    const config: ResolvedConfig = merge(
      {},
      this.#opts.settings,
      this.#project.$,
      this.#user.$,
      defaultSettings
    )
    const projectBase = dirname(this.#project.dir)
    const layers = [
      this.#opts.settings?.permissions,
      this.#project.$.permissions,
      this.#user.$.permissions,
    ]
    validatePermissionPaths(this.#opts.settings?.permissions)
    const permissions: ResolvedConfig["permissions"] = { preset: config.permissions.preset }
    for (const kind of ["bash", "read", "write", "network"] as const) {
      const scoped = layers.flatMap((rules) => (rules?.[kind] ? [rules[kind]] : []))
      if (!scoped.length) continue
      permissions[kind] = {}
      for (const effect of ["allow", "deny"] as const) {
        if (!scoped.some((rules) => rules[effect] !== undefined)) continue
        permissions[kind][effect] = [
          ...new Set(
            scoped.flatMap((rules) =>
              (rules[effect] ?? []).map((path) =>
                kind === "network" || path === "*" ? path : normPath(projectBase, path)
              )
            )
          ),
        ]
      }
    }
    return (this.#config = { ...config, permissions })
  }

  get state(): JsonFile<State, State> {
    return this.#state
  }

  get $(): ResolvedConfig {
    return this.config
  }

  get resources(): ResourceManager {
    return (this.#resources ??= new ResourceManager(this, this.#opts))
  }

  get paths(): ProjectPaths {
    return this.#paths
  }

  get user(): ConfigFile<"user"> {
    return this.#user
  }

  get project(): ConfigFile<"project"> {
    return this.#project
  }

  get models(): JsonFile<ModelsJson, ModelsJson> {
    return this.#models
  }

  async update(patch: ConfigPatch, scope: "user" | "project" = "user"): Promise<void> {
    const file = scope === "user" ? this.#user : this.#project
    await file.update(patch)
    this.#config = undefined
    this.#resources = undefined
    void this.emit("update", { patch, scope })
  }

  async refresh(): Promise<this> {
    if (this.#loaded) {
      this.#paths = zalyPaths.project(this.#cwd)
      // Reload project config if the project path has changed (e.g., a new .zaly was created in a parent directory)
      if (this.#project.paths.config !== this.#paths.env.config)
        this.#project = new ConfigFile(this.#paths.env, "project", this.#opts.logger, this.#user)
    }
    await this.#user.refresh()
    await Promise.all([this.#project.refresh(), this.#models.refresh(), this.#state.refresh()])
    this.#config = undefined
    this.#resources = undefined
    if (this.#loaded) await this.emit("refresh", { config: this.config })
    this.#loaded = true
    return this
  }

  async prompt() {
    const prompt = ["## Config"]
    const add = (key: string, path?: string | string[]) => {
      if (!path) return
      const paths = (Array.isArray(path) ? path : [path]).map((p) => prettyPath(p))
      if (paths.length === 0) return
      const value = Array.isArray(path) ? JSON.stringify(paths) : paths[0]
      prompt.push(`- ${key}: ${value}`)
    }

    add("user config", zalyPaths.env.config)
    add("project config", this.paths.env.config)
    add("configured plugins", this.$.plugins)
    const resources = await Promise.all([
      this.resources.commands(),
      this.resources.plugins(),
      this.resources.skills(),
    ])
    add("loaded commands", resources[0])
    add("loaded plugins", resources[1])
    add("loaded skills", resources[2])
    prompt.push(`- See docs/config/resources.md for details on resource packs and plugins.`)
    return prompt.join("\n")
  }
}

export async function loadConfig(opts: ConfigManagerOpts): Promise<ConfigManager> {
  return ConfigManager.load(opts)
}
