import type { SearchBackend, SearchRequest, SearchSource } from "./types.ts"

import { AiError } from "@zaly/ai"

const ENDPOINT = "https://api.tavily.com/search"
const ENV_KEY = "TAVILY_API_KEY"
const MAX_RESULTS = 20

// Tavily accepts a fixed enum of English country names, not ISO codes.
const countries = new Set(
  (
    "AD AE AF AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ " +
    "CA CF CG CH CL CM CN CO CR CU CV CY CZ DE DJ DK DO DZ EC EE EG ER ES ET FI FJ FR " +
    "GA GB GE GH GM GN GQ GR GT HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH " +
    "KM KP KR KW KZ LB LI LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MR MT MU MV " +
    "MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PT PY QA RO RS RU RW SA " +
    "SD SE SG SI SK SN SO SS SV SY TD TG TH TJ TM TN TR TT TW TZ UA UG US UY UZ VE VN " +
    "YE ZA ZM ZW"
  ).split(" ")
)
const names = new Intl.DisplayNames("en", { fallback: "none", type: "region" })
const aliases: Partial<Record<string, string>> = {
  BA: "bosnia and herzegovina",
  CG: "congo",
  CZ: "czech republic",
  MM: "myanmar",
  TR: "turkey",
  TT: "trinidad and tobago",
}

function countryName(country: string): string | undefined {
  const code = country.toUpperCase()
  if (!countries.has(code)) return undefined
  return aliases[code] ?? names.of(code)?.toLowerCase()
}

type TavilyResponse = {
  results: {
    url: string
    title?: string | null
    content?: string | null
    published_date?: string | null
  }[]
}

export const tavilySearchBackend: SearchBackend = { envKey: ENV_KEY, search: searchTavily }

async function searchTavily(req: SearchRequest, signal?: AbortSignal): Promise<SearchSource[]> {
  const apiKey = process.env[ENV_KEY]
  if (!apiKey) {
    throw new AiError({
      code: "MISSING_API_KEY",
      message: `The tavily search backend requires ${ENV_KEY} in the environment. Get a key at https://app.tavily.com/.`,
    })
  }

  const res = await fetch(ENDPOINT, {
    body: JSON.stringify({
      country: countryName(req.country),
      include_published_date: true,
      max_results: Math.min(req.limit, MAX_RESULTS),
      query: req.query,
      search_depth: "basic",
      time_range: req.freshness,
    }),
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    method: "POST",
    signal,
  })

  if (!res.ok) {
    throw new AiError({
      code: "SEARCH_FAILED",
      data: { status: res.status, statusText: res.statusText },
      message: `Tavily search failed (${res.status} ${res.statusText}).`,
      retryable: res.status >= 500 || res.status === 429,
    })
  }

  const json = (await res.json()) as TavilyResponse
  return json.results.map((result) => ({
    age: result.published_date ?? undefined,
    snippets:
      result.content
        ?.split(/\s+\[\.\.\.\]\s+/)
        .map((text) => text.trim())
        .filter(Boolean) ?? [],
    title: result.title ?? undefined,
    url: result.url,
  }))
}
