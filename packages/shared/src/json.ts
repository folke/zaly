import type { Logger } from "./logger.ts"
import type { PropPath, PropValue } from "./prop.ts"
import type { MaybePromise } from "./types.ts"

import { chmod, readFile, stat } from "node:fs/promises"
import { dirname } from "pathe"
import { normPath, prettyPath } from "./path.ts"
import { propGet, propSet } from "./prop.ts"
import { atomicWriteFile, safeStringify, withError, withLock } from "./utils.ts"

export type JsonObject = { [Key in string]: JsonValue }
export type JsonArray = JsonValue[] | readonly JsonValue[]
export type JsonPrimitive = string | number | boolean | null | undefined
export type JsonValue = JsonPrimitive | JsonObject | JsonArray

/** Reviver type for JSON.parse.
 *  - `this`: The value of the containing object at the time the reviver is called.
 *  - `key`: The key of the property being processed.
 *  - `value`: The value of the property being processed, after any transformations by previous reviver calls.
 *
 *  The reviver can return a transformed value to replace the original, or `undefined` to delete the property.
 * */
export type JsonReviver = (this: unknown, key: string, value: unknown) => unknown

export async function readJson<T extends JsonObject = JsonObject>(
  path: string,
  reviver?: JsonReviver
): Promise<T> {
  const text = await readFile(path, "utf8")
  const ret = JSON.parse(text, reviver)
  if (typeof ret !== "object" || ret === null)
    throw new Error(`Expected JSON object at ${path}, got ${typeof ret}`)
  return ret
}

/**
 * Write JSON to `path` with two guarantees:
 *
 * 1. Locked across processes via `proper-lockfile` so concurrent writers
 *    (UI + manual edit + second zaly instance) don't lose updates when
 *    using the updater form.
 * 2. Atomic on disk via tmp-file + rename — a crashed process never
 *    leaves a half-written file behind. Readers see old-or-new, never
 *    partial.
 */
export async function writeJson<T extends JsonObject = JsonObject>(
  path: string,
  data: T | ((prev?: T) => T),
  opts: { mode?: number } = {}
): Promise<T> {
  return await withLock(path, async () => {
    const value = typeof data === "function" ? data(await safeReadJson<T>(path)) : data
    await persistJson(path, value, opts)
    return value
  })
}

async function persistJson(path: string, value: JsonObject, opts: { mode?: number }) {
  const text = safeStringify(value, undefined, 2)
  await atomicWriteFile(path, `${text}\n`, opts)
}

export async function safeReadJson<T extends JsonObject = JsonObject>(
  path: string,
  reviver?: JsonReviver
): Promise<T | undefined> {
  return readJson<T>(path, reviver).catch(() => undefined)
}

export async function safeWriteJson<T extends JsonObject = JsonObject>(
  path: string,
  data: T | ((prev?: T) => T)
): Promise<T | undefined> {
  return writeJson(path, data).catch(() => undefined)
}

export type JsonFileOpts<T extends JsonObject = JsonObject, D extends T | undefined = undefined> = {
  default?: D
  /** Reviver for JSON.parse. */
  reviver?: JsonReviver
  validate?: (data: unknown) => MaybePromise<T>
  /** Mode for new writes. On POSIX, refresh also removes existing permissions outside this mode. */
  mode?: number
  logger?: Logger
}

export class JsonFile<T extends JsonObject = JsonObject, D extends T | undefined = undefined> {
  #opts: JsonFileOpts<T, D>
  #data?: T
  #path: string
  #dir: string
  #default?: D
  #loaded = false

  constructor(path: string, opts: JsonFileOpts<T, D> = {}) {
    this.#path = normPath(path)
    this.#dir = dirname(this.#path)
    this.#opts = opts
    this.#default = opts.default
  }

  get path(): string {
    return this.#path
  }

  get dir(): string {
    return this.#dir
  }

  get $(): D extends undefined ? T | undefined : T {
    if (!this.#loaded)
      throw new Error(`JsonFile at \`${this.path}\` not loaded yet; call \`await refresh()\` first`)
    const ret = this.#data ?? this.#default
    return ret as D extends undefined ? T | undefined : T
  }

  protected async read(): Promise<unknown> {
    return readJson(this.path, this.#opts.reviver)
  }

  async refresh(): Promise<this> {
    try {
      this.#data = undefined
      this.#loaded = true
      const s = await stat(this.path).catch(() => undefined)
      if (!s?.isFile()) return this
      const mode = this.#opts.mode
      if (mode !== undefined && process.platform !== "win32") {
        const current = s.mode & 0o777
        const restricted = current & mode
        if (current !== restricted) await chmod(this.path, restricted)
      }
      let data = await withError(
        () => this.read(),
        `Failed to load json file at \`${prettyPath(this.path)}\``
      )
      if (data === undefined) return this
      if (this.#opts.validate) data = await this.#opts.validate(data)
      this.#data = data as T | undefined
      return this
    } catch (error) {
      if (this.#opts.logger) {
        this.#opts.logger.error(error)
        return this
      }
      throw error
    }
  }

  /** Run the updater under the file lock with raw data. Return undefined to reload without writing. */
  async update(data: T | ((prev?: T) => MaybePromise<T | undefined>)): Promise<this> {
    return await withLock(this.#path, async () => {
      let previous: T | undefined
      let value: T | undefined
      if (typeof data === "function") {
        previous = await readJson<T>(this.#path).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
          return undefined
        })
        value = await data(previous)
      } else value = data
      if (value !== undefined) await persistJson(this.#path, value, { mode: this.#opts.mode })
      // Revived or validated values belong in the cache, not on disk.
      if (this.#opts.reviver || this.#opts.validate) return this.refresh()
      this.#data = value ?? previous
      this.#loaded = true
      return this
    })
  }

  get<K extends PropPath<T>>(path: K): PropValue<T, K> | undefined {
    const data = this.$
    return data ? propGet(data, path) : undefined
  }

  async set<K extends PropPath<T>>(path: K, value: PropValue<T, K>): Promise<this> {
    return this.update((prev) => {
      const next = { ...prev } as T
      propSet(next, path, value)
      return next
    })
  }
}

export async function loadJsonFile<
  T extends JsonObject = JsonObject,
  D extends T | undefined = undefined,
>(path: string, opts: JsonFileOpts<T, D> = {}): Promise<JsonFile<T, D>> {
  const ret = new JsonFile<T, D>(path, opts)
  return await ret.refresh()
}
