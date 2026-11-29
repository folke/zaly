import type { SearchBackend } from "./types.ts"

import { AiError } from "@zaly/ai"
import { createRegistry } from "@zaly/shared/registry"
import { braveSearchBackend } from "./brave.ts"
import { exaSearchBackend } from "./exa.ts"
import { firecrawlSearchBackend } from "./firecrawl.ts"
import { tavilySearchBackend } from "./tavily.ts"

// oxlint-disable-next-line sort-keys -- registration order sets auto-selection priority
export const searchRegistry = createRegistry<() => SearchBackend>("search backend").from({
  brave: () => braveSearchBackend,
  exa: () => exaSearchBackend,
  tavily: () => tavilySearchBackend,
  firecrawl: () => firecrawlSearchBackend,
})

const builtin = new Set(searchRegistry.keys())

function isAvailable(backend: SearchBackend): boolean {
  if (backend.available) return backend.available()
  if (!backend.envKey) return true
  return !!(backend.envKey && process.env[backend.envKey])
}

export function resolveSearchBackend(name = "auto"): { backend: SearchBackend; name: string } {
  if (name === "auto") {
    for (const b of searchRegistry.keys()) {
      const backend = searchRegistry.load(b)
      const use = !builtin.has(b) || backend.envKey
      if (use && isAvailable(backend)) return { backend, name: b }
    }
  } else if (searchRegistry.has(name)) {
    const backend = searchRegistry.load(name)
    if (!isAvailable(backend)) {
      throw new AiError({
        code: "MISSING_API_KEY",
        message: `Search backend \`${name}\` is configured, but \`${backend.envKey ?? "it's api key"}\` is not set.`,
      })
    }
    return { backend, name }
  }

  const unknown = name !== "auto"
  const backends = searchRegistry
    .keys()
    .toSorted()
    .map((id) => {
      const { envKey } = searchRegistry.load(id)
      const backend = searchRegistry.load(id)
      const available = isAvailable(backend) ? "x" : " "
      return envKey
        ? `- [${available}] \`${id}\`: set \`${envKey}\``
        : `- [${available}] \`${id}\`: select explicitly`
    })
  const reason = unknown
    ? `Unknown search backend ${JSON.stringify(name)}. Choose a backend below in \`search.backend\`, or set it to \`auto\`.`
    : "No search API key is set. Set one of the environment variables below to use `auto`; Use `/config` to explicitly select a search backend."
  throw new AiError({
    code: unknown ? "UNKNOWN_SEARCH_BACKEND" : "MISSING_SEARCH_BACKEND",
    message: `${reason}\n\n**Available search backends**\n\n${backends.join("\n")}`,
  })
}
