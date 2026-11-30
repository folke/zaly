import type { Search, SearchOptions, SearchProvider } from "./types.ts"

import { AiError, AuthManager } from "@zaly/ai"
import { toError } from "@zaly/shared"
import { createRegistry } from "@zaly/shared/registry"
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
  opts: { search?: SearchOptions; auth?: AuthManager } = {}
): Promise<Search> {
  const auth = opts.auth ?? AuthManager.basic()
  const provider = opts.search?.provider ?? "auto"
  const apiKeys = typeof opts.search?.apiKey === "object" ? opts.search.apiKey : {}
  if (provider !== "auto" && typeof opts.search?.apiKey === "string")
    apiKeys[provider] = opts.search.apiKey

  const load = async (name: string, resolve = true): Promise<Search> => {
    const backend = searchRegistry.load(name)
    const ret: Search = { ...backend, available: false, name, provider: backend }
    try {
      ret.apiKey = await auth.getSecret(`search:${name}`, {
        apiKey: apiKeys[name],
        env: backend.env,
        resolve,
      })
      ret.available = ret.apiKey !== undefined || backend.needApiKey === false
    } catch (error) {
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
      else if (s.apiKey?.source === "store") source = `store.search:${s.name}`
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
