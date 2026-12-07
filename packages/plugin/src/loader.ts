import type { Jiti } from "jiti"
import type { PluginApi } from "./api/api.ts"

import { normPath } from "@zaly/shared"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"

export type PluginLoader = (api: PluginApi) => Promise<void> | void

let $jiti: Promise<Jiti> | undefined
let hooksReady: Promise<boolean> | undefined
const loaded = new Set<string>()
const require = createRequire(import.meta.url)
const hostModules = new Map<string, unknown>()
let loadingHostModule = false

const hostPackages = new Set([
  "@zaly/agent",
  "@zaly/config",
  "@zaly/ai",
  "@zaly/plugin",
  "@zaly/shared",
  "@zaly/tui",
  "typebox",
])

function packageName(id: string): string {
  return id
    .split("/")
    .slice(0, id.startsWith("@") ? 2 : 1)
    .join("/")
}

// Reserve @zaly/* so unsupported packages cannot fall back to plugin-local copies.
function isHostModule(id: PropertyKey): id is string {
  return (
    typeof id === "string" &&
    (id.startsWith("@zaly/") || id === "typebox" || id.startsWith("typebox/"))
  )
}

function assertHostModule(id: string): void {
  if (!hostPackages.has(packageName(id))) {
    throw new Error(
      `${JSON.stringify(id)} is not available as a host module to plugins. Supported packages: ${[...hostPackages].join(", ")}.`
    )
  }
}

function hostModule(id: string): unknown {
  assertHostModule(id)
  if (!hostModules.has(id)) {
    const previous = loadingHostModule
    loadingHostModule = true
    try {
      hostModules.set(id, require(fileURLToPath(import.meta.resolve(id))))
    } catch (error) {
      throw new Error(`Could not load host module ${JSON.stringify(id)}.`, { cause: error })
    } finally {
      loadingHostModule = previous
    }
  }
  return hostModules.get(id)
}

function virtualModules(): Record<string, unknown> {
  return new Proxy(
    {},
    {
      get: (_, id) => {
        if (!isHostModule(id)) return undefined
        return hostModule(id)
      },
      has: (_, id) => isHostModule(id),
    }
  )
}

async function installNativeHooks(): Promise<boolean> {
  if (process.versions.bun) {
    const { plugin } = await import("bun")
    const probe = "@zaly/__native_loader_probe__"
    const state = { enabled: true, resolved: false }
    plugin({
      name: "zaly-plugin-host-modules",
      setup(build) {
        build.onResolve({ filter: /^(?:@zaly\/|typebox(?:\/|$))/ }, ({ path }) => {
          if (!state.enabled || loadingHostModule) return
          if (path === probe) {
            state.resolved = true
            return { namespace: "zaly-host", path }
          }
          assertHostModule(path)
          // Native file resolution preserves require.resolve paths and export identity.
          loadingHostModule = true
          try {
            return { path: fileURLToPath(import.meta.resolve(path)) }
          } catch (error) {
            throw new Error(`Could not load host module ${JSON.stringify(path)}.`, { cause: error })
          } finally {
            loadingHostModule = false
          }
        })
        build.onLoad({ filter: /.*/, namespace: "zaly-host" }, ({ path }) => ({
          exports: path === probe ? {} : (hostModule(path) as Record<string, unknown>),
          loader: "object",
        }))
      },
    })
    // Older Bun releases skip runtime onResolve hooks for bare package imports.
    try {
      await import(probe)
    } catch (error) {
      if (state.resolved) throw error
    }
    state.enabled = state.resolved
    return state.resolved
  } else {
    const { registerHooks } = await import("node:module")
    registerHooks({
      resolve(id, context, nextResolve) {
        if (!isHostModule(id)) return nextResolve(id, context)
        assertHostModule(id)
        try {
          const conditions = Array.from(context.conditions, (condition) =>
            condition === "require" ? "import" : condition
          )
          // Node 22's CommonJS hooks require a Set, unlike the array in newer typings.
          const hostConditions = Array.isArray(context.conditions)
            ? conditions
            : new Set(conditions)
          return nextResolve(id, {
            ...context,
            conditions: hostConditions as unknown as typeof context.conditions,
            parentURL: import.meta.url,
          })
        } catch (error) {
          throw new Error(`Could not load host module ${JSON.stringify(id)}.`, { cause: error })
        }
      },
    })
    return true
  }
}

function needsJiti(error: unknown): boolean {
  if (process.versions.bun || !error || typeof error !== "object" || !("code" in error))
    return false
  return (
    error.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ||
    error.code === "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING"
  )
}

async function loadNative(path: string): Promise<unknown> {
  if (!(await (hooksReady ??= installNativeHooks()))) return loadJiti(path)
  if (!process.versions.bun && path.endsWith(".ts")) {
    const { findPackageJSON } = await import("node:module")
    const pkg = findPackageJSON(pathToFileURL(path).href)
    // Jiti previously allowed ESM-style TypeScript in explicitly CommonJS packages.
    if (pkg && (require(pkg) as { type?: string }).type === "commonjs") return loadJiti(path)
  }
  try {
    const mod = await import(pathToFileURL(path).href)
    return mod.default
  } catch (error) {
    if (!needsJiti(error)) throw error
    return loadJiti(path)
  }
}

async function loadJiti(path: string) {
  $jiti ??= import("jiti/static").then(({ createJiti }) =>
    createJiti(import.meta.url, {
      moduleCache: false,
      tryNative: false,
      // Plugin code reloads through Jiti; host runtime modules must retain native identity.
      virtualModules: virtualModules(),
    })
  )
  const jiti = await $jiti
  if (path.endsWith(".mjs")) {
    // Jiti otherwise delegates .mjs to native import, which can return a cached entry.
    const source = await readFile(path, "utf8")
    const mod = (await jiti.evalModule(source, {
      async: true,
      filename: path,
      forceTranspile: true,
    })) as { default?: unknown } | undefined
    return mod?.default
  }
  return jiti.import(path, { default: true })
}

export async function getPluginLoader(path: string): Promise<PluginLoader> {
  path = normPath(path)
  // Native module caches are retained; Jiti reloads plugin code while sharing host exports.
  let mod: unknown
  try {
    mod = await (loaded.has(path) ? loadJiti(path) : loadNative(path))
  } finally {
    // Failed native imports are cached too; a later load must be allowed to recover.
    loaded.add(path)
  }
  if (typeof mod !== "function")
    throw new Error(`Plugin module ${path} does not export a default function`)
  return mod as PluginLoader
}
