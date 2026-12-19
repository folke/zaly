import type { ResolveSecretOptions } from "@zaly/shared/secrets"
import type { Search, SearchOptions, SearchProvider } from "./types.ts"

import { AiError } from "@zaly/ai"
import { toError } from "@zaly/shared"
import { createRegistry } from "@zaly/shared/registry"
import { resolveSecret } from "@zaly/shared/secrets"
import { braveSearchBackend } from "./brave.ts"
import { exaSearchBackend } from "./exa.ts"
import { firecrawlSearchBackend } from "./firecrawl.ts"
import { tavilySearchBackend } from "./tavily.ts"

// oxlint-disable-next-line sort-keys -- registration order sets auto-selection priority
export const searchRegistry = createRegistry<() => SearchProvider>("search backend").from({
  exa: () => exaSearchBackend,
  brave: () => braveSearchBackend,
  tavily: () => tavilySearchBackend,
  firecrawl: () => firecrawlSearchBackend,
})

const builtin = new Set(searchRegistry.keys())

export async function loadSearch(
  opts: { search?: SearchOptions; secrets?: ResolveSecretOptions } = {}
): Promise<Search> {
  const provider = opts.search?.provider ?? "auto"
  const apiKeys = typeof opts.search?.apiKey === "object" ? opts.search.apiKey : {}
  if (provider !== "auto" && typeof opts.search?.apiKey === "string")
    apiKeys[provider] = opts.search.apiKey

  const load = async (name: string, resolve = true): Promise<Search> => {
    const backend = searchRegistry.load(name)
    const ret: Search = { ...backend, available: false, name, provider: backend }
    try {
      const configured = apiKeys[name]
      if (configured) {
        const key = resolve ? await resolveSecret(configured, opts.secrets) : configured
        if (key) ret.apiKey = { key, source: "config" }
      } else {
        for (const variable of backend.env ?? []) {
          const key = (opts.secrets?.variables ?? process.env)[variable]
          if (key) {
            ret.apiKey = { details: variable, key, source: "env" }
            break
          }
        }
      }
      ret.available = ret.apiKey !== undefined || backend.needApiKey === false
    } catch (error) {
      opts.secrets?.signal?.throwIfAborted()
      ret.error = toError(error)
    }
    return ret
  }

  const help = async () =>
    formatHelp(await Promise.all([...searchRegistry.keys()].map((name) => load(name, false))), {
      apiKey: opts.search?.apiKey,
      provider,
    })

  if (provider === "auto") {
    for (const name of searchRegistry.keys()) {
      // oxlint-disable-next-line no-await-in-loop
      const search = await load(name)
      // auto selection of keyless providers is only allowed for installed plugins (non-builtin)
      if (search.available && (!builtin.has(search.name) || search.apiKey)) return search
    }
  } else if (!searchRegistry.has(provider)) {
    throw new AiError({
      code: "UNKNOWN_SEARCH_PROVIDER",
      message: `Unknown search provider ${JSON.stringify(provider)}\n${await help()}`,
    })
  } else {
    const search = await load(provider)
    if (search.available) return search
    throw new AiError({
      code: "MISSING_API_KEY",
      message: `Search backend \`${provider}\` is configured, but \`apiKey\` is not set.\n${await help()}`,
    })
  }

  throw new AiError({
    code: "MISSING_SEARCH_PROVIDER",
    message: `No search provider is configured.\n${await help()}`,
  })
}

function formatHelp(providers: Search[], opts: SearchOptions): string {
  const ret: string[] = []
  ret.push("Search providers:")
  const names = ["auto", ...searchRegistry.keys()]
  ret.push(`- set \`config.search.provider\` to one of ${names.map((n) => `\`${n}\``).join(", ")}`)
  for (const s of providers) {
    if (s.available) {
      let source: undefined | string
      if (s.apiKey?.source === "config")
        source =
          typeof opts.apiKey === "string"
            ? "config.search.apiKey"
            : `config.search.apiKey.${s.name}`
      else if (s.apiKey?.source === "env") source = `$${s.apiKey.details}`
      source = source ? `\`${source}\`` : "no API key"
      ret.push(`- [x] **${s.name}**: with ${source} (ready)`)
    } else {
      const methods: string[] = [
        "config.search.apiKey",
        `config.search.apiKey.${s.name}`,
        ...(s.provider.env?.map((e) => `$${e}`) ?? []),
      ]
      ret.push(`- [ ] **${s.name}**: set ${methods.join(" or ")}`)
    }
    if (s.error) ret.push(`  - error: ${s.error.message}`)
  }
  return ret.join("\n")
}
