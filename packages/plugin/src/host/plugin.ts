import type { MaybePromise } from "@zaly/shared"
import type { Logger } from "@zaly/shared/logger"
import type { PluginApi } from "../api/api.ts"
import type { PluginHost } from "./types.ts"

import { normPath, toError } from "@zaly/shared"
// oxlint-disable-next-line no-restricted-imports
import { basename, parse } from "node:path"

export type PluginLoadResult =
  | { ok: true; plugin: Plugin }
  | { ok: false; error: Error; plugin: Plugin }
export type { Plugin }

export function loadPlugin(path: string, host: PluginHost): Promise<PluginLoadResult> {
  return Plugin.load(path, host)
}

class Plugin {
  #cleanup: (() => MaybePromise)[] = []
  #disposal?: Promise<void>
  #activation?: Promise<boolean>
  #exiting = false
  #path: string
  #api!: PluginApi
  #ac = new AbortController()
  #host: PluginHost
  #logger: Logger

  protected constructor(path: string, host: PluginHost) {
    this.#path = normPath(path)
    this.#host = host
    this.#logger = host.logger.child({ name: `plugin:${this.path}`, plugin: this.path })
  }

  static async load(path: string, host: PluginHost): Promise<PluginLoadResult> {
    const plugin = new Plugin(path, host)
    const { getPluginLoader } = await import("./loader.ts")
    const { PluginApi } = await import("../api/api.ts")
    plugin.#api = new PluginApi(plugin)
    const activation = Promise.withResolvers<boolean>()
    plugin.#activation = activation.promise
    try {
      const loader = await getPluginLoader(plugin.path, () => {
        host.notify(
          "Reload may reuse cached code. Restart zaly to pick up changes, or use `.ts` or `.mts` for the plugin entry and its local helpers.",
          { level: "warn", title: `Plugin ${plugin.name}` }
        )
      })
      await loader(plugin.api)
      activation.resolve(true)
      return { ok: true, plugin }
    } catch (error) {
      activation.resolve(false)
      await plugin.dispose().catch((cleanupError: unknown) => plugin.logger.error(cleanupError))
      return { error: toError(error), ok: false, plugin }
    } finally {
      plugin.#activation = undefined
    }
  }

  get name() {
    const p = parse(this.path)
    return p.name === "index" ? basename(p.dir) : p.name
  }

  /** Throws if the plugin is not loaded. */
  assertLoaded() {
    if (!this.running) throw new Error(`Plugin ${this.#path} is not loaded`)
  }

  /** Throws if the plugin is not loaded or is exiting. */
  assertActive(): void {
    this.assertLoaded()
    if (this.#exiting) throw new Error(`Plugin ${this.#path} is exiting`)
  }

  /** The pending plugin factory, if activation is still in progress. */
  get activating(): Promise<boolean> | undefined {
    return this.#activation
  }

  get exiting(): boolean {
    return this.#exiting
  }

  get running() {
    return !this.#ac.signal.aborted
  }

  get logger() {
    return this.#logger
  }

  get path() {
    return this.#path
  }

  get host() {
    this.assertLoaded()
    return this.#host
  }

  get config() {
    this.assertLoaded()
    return this.#host.config
  }

  get signal() {
    return this.#ac.signal
  }

  get agent() {
    return this.#host.agent
  }

  get ctx() {
    return this.host.agent?.ctx
  }

  cleanup<T extends () => MaybePromise>(fn: T): T {
    this.assertLoaded()
    this.#cleanup.push(fn)
    return fn
  }

  dispose(): Promise<void> {
    this.#exiting = true
    return (this.#disposal ??= Promise.resolve().then(() => this.#dispose()))
  }

  async #dispose(): Promise<void> {
    const errors: unknown[] = []
    try {
      // LIFO so within-plugin override chains unwind correctly.
      while (this.#cleanup.length > 0) {
        try {
          // oxlint-disable-next-line no-await-in-loop
          await this.#cleanup.pop()!()
        } catch (error) {
          errors.push(error)
        }
      }
    } finally {
      this.#ac.abort()
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, `Failed to dispose plugin ${this.path}`)
  }

  get api(): PluginApi {
    this.assertLoaded()
    return this.#api
  }
}
