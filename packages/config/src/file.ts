import type { Logger } from "@zaly/shared/logger"
import type { EnvPaths } from "@zaly/shared/paths"
import type { Config, ConfigScope } from "./types.ts"

import { homePath, normPath } from "@zaly/shared"
import { JsonFile } from "@zaly/shared/json"
import { readFile } from "node:fs/promises"
import { settingsReviver } from "./reviver.ts"
import { merge } from "./utils.ts"

type ConfigPatch = Config | ((prev?: Config) => Config)

export class ConfigFile<T extends ConfigScope = ConfigScope> extends JsonFile<Config, Config> {
  #scope: T
  #user?: ConfigFile<"user">
  #permissionError?: Error
  #paths: EnvPaths

  public constructor(paths: EnvPaths, scope: T, logger: Logger, user?: ConfigFile<"user">) {
    super(normPath(paths.config, "config.json"), {
      default: {},
      logger: logger.child(`config:${scope}`),
      reader: scope === "user" ? undefined : (op) => this.#reader(op),
      reviver: settingsReviver,
      schema: "https://zaly.dev/schemas/config.schema.json",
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
    if (this.trusted) return readFile(this.path, "utf8")
    if (op === "update") throw new Error(`Trust the project before updating ${this.path}`)
    return undefined
  }

  get paths(): EnvPaths {
    return this.#paths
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

  get scope(): T {
    return this.#scope
  }

  get trusted(): boolean {
    return this.#scope === "user" || this.#user?.$.resources?.[homePath(this.dir)]?.enabled === true
  }

  override async refresh(): Promise<this> {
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

  override async update(patch: ConfigPatch): Promise<this> {
    const update = typeof patch === "function" ? patch : (prev?: Config) => merge({}, patch, prev)
    const { migrateConfig } = await import("./schemas/config.ts")
    return super.update((prev) => {
      migrateConfig(prev)
      return update(prev)
    })
  }
}
