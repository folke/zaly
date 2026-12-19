import type { JsonObject } from "./json.ts"
import type { Logger } from "./logger.ts"

import { JsonFile } from "./json.ts"

/** Private, literal credential storage. Values are never interpreted as expressions. */
export class Secrets<T extends JsonObject = JsonObject> extends JsonFile<T, T> {
  constructor(path: string, opts: { logger?: Logger } = {}) {
    super(path, { ...opts, default: {} as T, mode: 0o600 })
  }

  static async load<T extends JsonObject = JsonObject>(
    path: string,
    opts: { logger?: Logger } = {}
  ) {
    return new Secrets<T>(path, opts).refresh()
  }

  async delete(name: string): Promise<void> {
    await this.update((prev) => {
      const next = { ...prev } as T
      delete next[name]
      return next
    })
  }
}

export class MissingEnvError extends Error {
  constructor(readonly variable: string) {
    super(`Missing environment variable ${variable}`)
    this.name = "MissingEnvError"
  }
}

export type ResolveEnvOptions = {
  variables?: NodeJS.ProcessEnv
  /** Leave missing references unchanged instead of throwing. */
  strict?: boolean
  onMissing?: (name: string, reference: string) => void
}

/** Expand references once. The replacement values are literal, not new expressions. */
export function resolveEnv(value: string, opts: ResolveEnvOptions = {}): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (reference, braced, bare) => {
      const name: string = braced ?? bare
      const resolved = (opts.variables ?? process.env)[name]
      if (resolved !== undefined) return resolved
      opts.onMissing?.(name, reference)
      if (opts.strict !== false) throw new MissingEnvError(name)
      return reference
    }
  )
}

export type ResolveSecretOptions = {
  bash?: boolean | string[]
  /** Enable environment interpolation. Defaults to true. */
  env?: boolean
  variables?: NodeJS.ProcessEnv
  processEnv?: NodeJS.ProcessEnv
  cwd?: string
  signal?: AbortSignal
  timeout?: number
  /** Optional caller-owned cache; scope it to the execution environment and lifetime. */
  cache?: Map<string, Promise<string | undefined>>
}

/** Execute an explicit leading ! command, or interpolate environment references once. */
export async function resolveSecret(
  value: string,
  opts: ResolveSecretOptions = {}
): Promise<string | undefined> {
  opts.signal?.throwIfAborted()
  const expression = value.trim()
  if (!expression) return
  if (!expression.startsWith("!"))
    return opts.env === false ? expression : resolveEnv(expression, opts)
  if (opts.bash === false) return
  const cached = opts.cache?.get(expression)
  if (cached) return cached
  const run = async () => {
    const [{ Spawn }, { TextStream }] = await Promise.all([
      import("./process/spawn.ts"),
      import("./process/stream.ts"),
    ])
    opts.signal?.throwIfAborted()
    const result = await new Spawn(expression.slice(1), [], {
      bash: opts.bash ?? true,
      cwd: opts.cwd,
      env: opts.processEnv,
      maxBuffer: 1024 * 1024,
      signal: opts.signal,
      stderr: false,
      stdout: new TextStream(),
      timeout: opts.timeout ?? 30_000,
    }).result
    opts.signal?.throwIfAborted()
    if (result.code !== 0 || result.killed) throw new Error("Secret command failed")
    const output = result.stdout.trim()
    return output === "" ? undefined : output
  }
  const pending = run()
  opts.cache?.set(expression, pending)
  try {
    const result = await pending
    if (!result) opts.cache?.delete(expression)
    return result
  } catch {
    opts.cache?.delete(expression)
    opts.signal?.throwIfAborted()
    throw new Error("Secret command failed")
  }
}
