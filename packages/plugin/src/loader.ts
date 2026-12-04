import type { Jiti } from "jiti"
import type { PluginApi } from "./api/api.ts"

import { normPath } from "@zaly/shared"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

export type PluginLoader = (api: PluginApi) => Promise<void> | void

let $jiti: Promise<Jiti> | undefined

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

function virtualModules(): Record<string, unknown> {
  const require = createRequire(import.meta.url)
  const cache = new Map<string, unknown>()
  return new Proxy(
    {},
    {
      get: (_, id) => {
        if (!isHostModule(id)) return undefined
        if (!hostPackages.has(packageName(id))) {
          throw new Error(
            `${JSON.stringify(id)} is not available as a host module to plugins. Supported packages: ${[...hostPackages].join(", ")}.`
          )
        }
        if (!cache.has(id)) {
          try {
            cache.set(id, require(fileURLToPath(import.meta.resolve(id))))
          } catch (error) {
            throw new Error(`Could not load host module ${JSON.stringify(id)}.`, { cause: error })
          }
        }
        return cache.get(id)
      },
      has: (_, id) => isHostModule(id),
    }
  )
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
  return jiti.import(path, { default: true })
}

export async function getPluginLoader(path: string): Promise<PluginLoader> {
  path = normPath(path)
  const mod = await loadJiti(path)
  if (typeof mod !== "function")
    throw new Error(`Plugin module ${path} does not export a default function`)
  return mod as PluginLoader
}
