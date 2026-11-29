import type { SearchBackend, SearchRequest, SearchSource } from "./types.ts"

import { AiError } from "@zaly/ai"

const ENDPOINT = "https://api.exa.ai/search"
const ENV_KEY = "EXA_API_KEY"
const DAY_MS = 86_400_000
const DAYS = { day: 1, month: 31, week: 7, year: 365 } satisfies Record<
  NonNullable<SearchRequest["freshness"]>,
  number
>

type ExaResponse = {
  results: {
    url: string
    title?: string | null
    publishedDate?: string | null
    highlights?: string[]
  }[]
}

export const exaSearchBackend: SearchBackend = { envKey: ENV_KEY, search: searchExa }

async function searchExa(req: SearchRequest, signal?: AbortSignal): Promise<SearchSource[]> {
  const apiKey = process.env[ENV_KEY]
  if (!apiKey) {
    throw new AiError({
      code: "MISSING_API_KEY",
      message: `The exa search backend requires ${ENV_KEY} in the environment. Get a key at https://dashboard.exa.ai/.`,
    })
  }

  const res = await fetch(ENDPOINT, {
    body: JSON.stringify({
      contents: { highlights: { maxCharacters: req.maxChars } },
      numResults: req.limit === 10 ? undefined : req.limit,
      query: req.query,
      startPublishedDate:
        req.freshness === undefined
          ? undefined
          : new Date(Date.now() - DAYS[req.freshness] * DAY_MS).toISOString(),
      type: "lite",
      userLocation: req.country.toUpperCase(),
    }),
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    method: "POST",
    signal,
  })

  if (!res.ok) {
    throw new AiError({
      code: "SEARCH_FAILED",
      data: { status: res.status, statusText: res.statusText },
      message: `Exa search failed (${res.status} ${res.statusText}).`,
      retryable: res.status >= 500 || res.status === 429,
    })
  }

  const json = (await res.json()) as ExaResponse
  return json.results.map((result) => ({
    age: result.publishedDate ?? undefined,
    snippets: result.highlights ?? [],
    title: result.title ?? undefined,
    url: result.url,
  }))
}
