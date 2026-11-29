import type { SearchBackend, SearchRequest, SearchSource } from "./types.ts"

import { AiError } from "@zaly/ai"

const ENDPOINT = "https://api.firecrawl.dev/v2/search"
const ENV_KEY = "FIRECRAWL_API_KEY"
const FRESHNESS = { day: "qdr:d", month: "qdr:m", week: "qdr:w", year: "qdr:y" } satisfies Record<
  NonNullable<SearchRequest["freshness"]>,
  string
>

type FirecrawlResponse = {
  success: boolean
  data?: { web?: { url: string; title?: string; description?: string }[] }
}

export const firecrawlSearchBackend: SearchBackend = { envKey: ENV_KEY, search: searchFirecrawl }

async function searchFirecrawl(req: SearchRequest, signal?: AbortSignal): Promise<SearchSource[]> {
  const apiKey = process.env[ENV_KEY]
  if (!apiKey) {
    throw new AiError({
      code: "MISSING_API_KEY",
      message: `The firecrawl search backend requires ${ENV_KEY} in the environment. Get a key at https://www.firecrawl.dev/.`,
    })
  }

  const res = await fetch(ENDPOINT, {
    body: JSON.stringify({
      country: req.country.toUpperCase(),
      limit: req.limit,
      query: req.query,
      sources: [{ type: "web" }],
      tbs: req.freshness === undefined ? undefined : FRESHNESS[req.freshness],
    }),
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    method: "POST",
    signal,
  })

  if (!res.ok) {
    throw new AiError({
      code: "SEARCH_FAILED",
      data: { status: res.status, statusText: res.statusText },
      message: `Firecrawl search failed (${res.status} ${res.statusText}).`,
      retryable: res.status >= 500 || res.status === 429,
    })
  }

  const json = (await res.json()) as FirecrawlResponse
  if (!json.success) {
    throw new AiError({
      code: "SEARCH_FAILED",
      message: "Firecrawl reported an unsuccessful search.",
    })
  }
  return (json.data?.web ?? []).map((result) => ({
    snippets: result.description ? [result.description] : [],
    title: result.title,
    url: result.url,
  }))
}
