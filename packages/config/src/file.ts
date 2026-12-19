import type { Logger } from "@zaly/shared/logger"
import type { Config, ConfigScope } from "./types.ts"

import { normPath } from "@zaly/shared"
import { JsonFile } from "@zaly/shared/json"
import { readFile } from "node:fs/promises"
import { settingsReviver } from "./reviver.ts"
import { merge } from "./utils.ts"

type ConfigPatch = Config | ((prev?: Config) => Config)

export class ConfigFile<T extends ConfigScope = ConfigScope> extends JsonFile<Config, Config> {
  #scope: T
  #permissionError?: Error
  #trusted?: () => boolean

  public constructor(dir: string, scope: T, logger: Logger, trusted?: () => boolean) {
    super(normPath(dir, "config.json"), {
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
    this.#scope = scope
    this.#trusted = trusted
  }

  async #reader(op: "read" | "update"): Promise<string | undefined> {
    if (this.#trusted?.() ?? true) return readFile(this.path, "utf8")
    if (op === "update") throw new Error(`Trust the project before updating ${this.path}`)
    return undefined
  }

  static async load<T extends ConfigScope>(
    dir: string,
    scope: T,
    logger: Logger,
    trusted?: () => boolean
  ): Promise<ConfigFile<T>> {
    const file = new ConfigFile<T>(dir, scope, logger, trusted)
    return await file.refresh()
  }

  get scope(): T {
    return this.#scope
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
