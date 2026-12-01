import type { ModelsJson } from "@zaly/ai"
import type { Logger } from "@zaly/shared/logger"
import type { EnvPaths, ProjectPaths } from "@zaly/shared/paths"
import type { ResourceType } from "./resource/resource.ts"
import type { Config, ConfigScope, ResolvedConfig, State } from "./types.ts"

import { validatePermissionPaths } from "@zaly/agent"
import { homePath, normPath } from "@zaly/shared"
import { JsonFile, loadJsonFile } from "@zaly/shared/json"
import { zalyPaths } from "@zaly/shared/paths"
import { createHash } from "node:crypto"
import { readFile, realpath } from "node:fs/promises"
import { dirname } from "pathe"
import { defaultSettings } from "./defaults.ts"
import { ResourceManager } from "./resource/manager.ts"
import { ResourceMatcher } from "./resource/resource.ts"
import { settingsReviver } from "./reviver.ts"
import { merge } from "./utils.ts"

type ConfigPatch = Config | ((prev?: Config) => Config)

function configRevision(path: string, bytes: Buffer | string) {
  return createHash("sha256").update(path).update("\0").update(bytes).digest("hex")
}

export class ConfigFile<T extends ConfigScope = ConfigScope> extends JsonFile<Config, Config> {
  #scope: T
  #paths: EnvPaths
  #user?: ConfigFile<"user">
  #revision?: string
  #approved = false
  #permissionError?: Error

  protected constructor(paths: EnvPaths, scope: T, logger: Logger, user?: ConfigFile<"user">) {
    super(normPath(paths.config, "config.json"), {
      default: {},
      logger: logger.child(`config:${scope}`),
      onWrite: scope === "user" ? undefined : (data) => this.#onWrite(data),
      reader: scope === "user" ? undefined : (op) => this.#reader(op),
      reviver: settingsReviver,
      validate: async (data) => {
        const { validateConfig } = await import("./schemas/config.ts")
        try {
          return validateConfig(data)
        } catch (error) {
          if (!data || typeof data !== "object" || !("permissions" in data)) throw error
          this.#permissionError = new Error(
            `Invalid config with permissions in ${this.path}: ${String(error)}`,
            { cause: error }
          )
          throw this.#permissionError
        }
      },
    })
    this.#paths = paths
    this.#scope = scope
    this.#user = user
  }

  async #reader(op: "read" | "update"): Promise<string | undefined> {
    const path = await realpath(this.path)
    const data = await readFile(path, "utf8")
    this.#revision = configRevision(path, data)
    const filter = this.#user?.$.resources?.[homePath(this.dir)]
    this.#approved =
      filter?.configHash === this.#revision &&
      new ResourceMatcher(this.dir, { ...filter, default: false }).match(this.path)
    if (op === "update" && !this.#approved)
      throw new Error(`Review and trust the current project config before updating ${this.path}`)
    return this.#approved ? data : undefined
  }

  static async load<T extends ConfigScope>(
    paths: EnvPaths,
    scope: T,
    logger: Logger,
    user?: ConfigFile<"user">
  ): Promise<ConfigFile<T>> {
    const file = new ConfigFile<T>(paths, scope, logger, user)
    return await file.refresh()
  }

  get paths(): EnvPaths {
    return this.#paths
  }

  get scope(): T {
    return this.#scope
  }

  get revision(): string | undefined {
    return this.#revision
  }

  get approved(): boolean {
    return this.#approved
  }

  override async refresh(): Promise<this> {
    this.#revision = undefined
    this.#approved = false
    this.#permissionError = undefined
    await super.refresh()
    // JsonFile normally logs validation errors and falls back to defaults.
    // Doing that for permissions could discard an explicit deny.
    this.#assertPermissionsValid()
    return this
  }

  #assertPermissionsValid() {
    if (this.#permissionError) throw this.#permissionError
  }

  async #onWrite(data: string) {
    const path = await realpath(this.path)
    const configHash = configRevision(path, data)
    const user = this.#user
    if (!user) throw new Error("Project configuration updates require user settings")
    const key = homePath(this.dir)
    await user.update((raw) => {
      const filter = raw?.resources?.[key]
      const trust = {
        ...filter,
        configHash,
        include: [...new Set([...(filter?.include ?? []), "config.json"])],
      }
      return { ...raw, resources: { ...raw?.resources, [key]: trust } }
    })
  }

  override async update(patch: ConfigPatch): Promise<this> {
    const update = typeof patch === "function" ? patch : (prev?: Config) => merge({}, patch, prev)
    if (this.scope === "user") return super.update(update)
    const user = this.#user
    if (!user) throw new Error("Project configuration updates require user settings")
    await super.update(update)
    if (!this.approved) throw new Error(`Updated project config is not trusted: ${this.path}`)
    return this
  }
}

export type ConfigManagerOpts = {
  cwd?: string
  workspace?: string
  disabled?: ResourceType[]
  /** Settings to override coming from CLI flags. */
  settings?: Config
  logger: Logger
}

export class ConfigManager {
  #opts: ConfigManagerOpts
  #cwd: string
  #config?: ResolvedConfig
  #user!: ConfigFile<"user">
  #project!: ConfigFile<"project">
  #workspace?: ConfigFile<"workspace">
  #paths: ProjectPaths
  #resources?: ResourceManager
  #state!: JsonFile<State, State>
  #models!: JsonFile<ModelsJson, ModelsJson>

  constructor(opts: ConfigManagerOpts) {
    this.#opts = opts
    this.#cwd = normPath(opts.cwd)
    this.#paths = zalyPaths.project(this.#cwd)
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
      { base: projectBase, rules: this.#opts.settings?.permissions },
      { base: projectBase, rules: this.#project.$.permissions },
      { base: this.#user.dir, rules: this.#user.$.permissions },
    ]
    validatePermissionPaths(this.#opts.settings?.permissions)
    const permissions: ResolvedConfig["permissions"] = { preset: config.permissions.preset }
    for (const kind of ["read", "write", "network"] as const) {
      const scoped = layers.flatMap(({ base, rules }) =>
        rules?.[kind] ? [{ base, rules: rules[kind] }] : []
      )
      if (!scoped.length) continue
      permissions[kind] = {}
      for (const effect of ["allow", "deny"] as const) {
        if (!scoped.some(({ rules }) => rules[effect] !== undefined)) continue
        permissions[kind][effect] = [
          ...new Set(
            scoped.flatMap(({ base, rules }) =>
              (rules[effect] ?? []).map((path) =>
                kind === "network" || path === "*" ? path : normPath(base, path)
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

  get workspace(): ConfigFile<"workspace"> | undefined {
    return this.#workspace
  }

  get models(): JsonFile<ModelsJson, ModelsJson> {
    return this.#models
  }

  async update(patch: ConfigPatch, scope: "user" | "project" = "user"): Promise<void> {
    const file = scope === "user" ? this.#user : this.#project
    await file.update(patch)
    this.#config = undefined
    this.#resources = undefined
  }

  async refresh(): Promise<this> {
    this.#user = await ConfigFile.load(zalyPaths.env, "user", this.#opts.logger)
    this.#project = await ConfigFile.load(this.#paths.env, "project", this.#opts.logger, this.#user)
    this.#models = await loadJsonFile(zalyPaths.models, {
      default: {} as ModelsJson,
      logger: this.#opts.logger.child("models"),
      validate: (data) =>
        import("./schemas/models.ts").then(({ validateModels }) => validateModels(data)),
    })
    this.#workspace = undefined
    if (this.#opts.workspace) {
      const wsPaths = zalyPaths.project(this.#opts.workspace)
      if (wsPaths.dotZaly !== this.#paths.dotZaly) {
        this.#workspace = await ConfigFile.load(
          wsPaths.env,
          "workspace",
          this.#opts.logger,
          this.#user
        )
      }
    }
    this.#state = new JsonFile(zalyPaths.state, {
      default: {},
      logger: this.#opts.logger.child("state"),
      validate: (data) =>
        import("./schemas/state.ts").then(({ validateState }) => validateState(data)),
    })
    await this.#state.refresh()
    this.#config = undefined
    this.#resources = undefined
    return this
  }
}

export async function loadConfig(opts: ConfigManagerOpts): Promise<ConfigManager> {
  return ConfigManager.load(opts)
}
