import type { Logger } from "./logger.ts"
import type { PropPath, PropValue } from "./prop.ts"
import type { MaybePromise } from "./types.ts"

import { chmod, readFile, stat } from "node:fs/promises"
import { dirname } from "pathe"
import { normPath, prettyPath } from "./path.ts"
import { propGet, propSet } from "./prop.ts"
import { atomicWriteFile, safeStringify, withError, withLock } from "./utils.ts"

function sortKeys(_key: string, value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value
  return Object.fromEntries(
    Object.entries(value).toSorted(([a], [b]) => {
      if (a === b) return 0
      if (a === "$schema") return -1
      if (b === "$schema") return 1
      return a < b ? -1 : 1
    })
  )
}

export type JsonObject = { [Key in string]: JsonValue }
export type JsonArray = JsonValue[] | readonly JsonValue[]
export type JsonPrimitive = string | number | boolean | null | undefined
export type JsonValue = JsonPrimitive | JsonObject | JsonArray
export type JsonReader = (path: string) => MaybePromise<string | undefined>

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
  opts: { reviver?: JsonReviver; reader?: JsonReader } = {}
): Promise<T | undefined> {
  const reader = opts.reader ?? ((p) => readFile(p, "utf8"))
  const text = await reader(path)
  if (text === undefined) return undefined
  const ret = JSON.parse(text, opts.reviver)
  if (typeof ret !== "object" || ret === null)
    throw new Error(`Expected JSON object at ${path}, got ${typeof ret}`)
  return ret
}

export type JsonFileOpts<T extends JsonObject = JsonObject, D extends T | undefined = undefined> = {
  default?: D
  /** Reviver for JSON.parse. */
  reviver?: JsonReviver
  validate?: (data: unknown) => MaybePromise<T>
  /** Schema URL written as `$schema` on every write. Does not fetch or validate the schema. */
  schema?: string
  /** Mode for new writes. On POSIX, refresh also removes existing permissions outside this mode. */
  mode?: number
  logger?: Logger
  reader?: (op: "read" | "update") => MaybePromise<string | undefined>
  onWrite?: (data: string) => MaybePromise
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

  async #read(op: "read" | "update", opts: { revive?: boolean } = {}) {
    const reader = this.#opts.reader ? () => this.#opts.reader!(op) : undefined
    return readJson<T>(this.path, {
      reader,
      reviver: opts.revive ? this.#opts.reviver : undefined,
    })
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
        () => this.#read("read", { revive: true }),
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
        previous = await this.#read("update").catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
          return undefined
        })
        value = await data(previous)
      } else value = data
      if (value !== undefined) {
        const schema = this.#opts.schema
        if (schema !== undefined) value = { ...value, $schema: schema }
        const text = `${safeStringify(value, sortKeys, 2)}\n`
        if (this.#opts.validate) await this.#opts.validate(JSON.parse(text, this.#opts.reviver))
        await atomicWriteFile(this.#path, text, { mode: this.#opts.mode })
        await this.#opts.onWrite?.(text)
      }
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
