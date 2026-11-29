import type { SearchBackend, SearchRequest, SearchSource } from "./types.ts"

import { AiError } from "@zaly/ai"
import { CHARS_PER_TOKEN } from "../context/tokens.ts"

const ENDPOINT = "https://api.search.brave.com/res/v1/llm/context"
const ENV_KEY = "BRAVE_API_KEY"

export const braveSearchBackend = {
  envKey: ENV_KEY,
  search: searchBrave,
} satisfies SearchBackend

const FRESHNESS = { day: "pd", month: "pm", week: "pw", year: "py" } satisfies Record<
  NonNullable<SearchRequest["freshness"]>,
  string
>

type BraveSourceMeta = {
  title?: string
  age?: string[] | null
}

type BraveResult = {
  url: string
  title?: string
  snippets?: string[]
}

type BraveResponse = {
  grounding?: {
    generic?: BraveResult[]
  }
  sources?: Record<string, BraveSourceMeta>
}

export async function searchBrave(
  req: SearchRequest,
  signal?: AbortSignal
): Promise<SearchSource[]> {
  const apiKey = process.env[ENV_KEY]
  if (!apiKey) {
    throw new AiError({
      code: "MISSING_API_KEY",
      message:
        `The brave search backend requires ${ENV_KEY} in the environment. Get a key at ` +
        "https://api.search.brave.com/.",
    })
  }

  const tokensPerUrl = Math.min(8192, Math.max(512, Math.ceil(req.maxChars / CHARS_PER_TOKEN)))
  const maxTokens = Math.min(32_768, Math.max(1024, tokensPerUrl * req.limit))
  const url = new URL(ENDPOINT)
  url.searchParams.set("q", req.query)
  // Brave's count is the candidate pool, not the number of returned sources.
  url.searchParams.set("count", String(Math.max(20, req.limit)))
  url.searchParams.set("maximum_number_of_urls", String(req.limit))
  url.searchParams.set("maximum_number_of_tokens", String(maxTokens))
  url.searchParams.set("maximum_number_of_tokens_per_url", String(tokensPerUrl))
  url.searchParams.set("country", req.country)
  if (req.freshness !== undefined) url.searchParams.set("freshness", FRESHNESS[req.freshness])

  const res = await fetch(url, {
    headers: {
      accept: "application/json",
      "x-subscription-token": apiKey,
    },
    signal,
  })

  if (!res.ok) {
    const body = await res.text().catch(() => "")
    throw new AiError({
      code: "SEARCH_FAILED",
      data: { status: res.status, statusText: res.statusText },
      message: `Brave search failed (${res.status} ${res.statusText}): ${body.slice(0, 200)}`,
      retryable: res.status >= 500 || res.status === 429,
    })
  }

  const json = (await res.json()) as BraveResponse
  const unique = new Map<string, BraveResult>()
  for (const result of json.grounding?.generic ?? []) {
    const previous = unique.get(result.url)
    if (previous) {
      previous.title ??= result.title
      previous.snippets = [...(previous.snippets ?? []), ...(result.snippets ?? [])]
    } else {
      unique.set(result.url, { ...result })
    }
  }

  return [...unique.values()].map((result) => {
    const meta = json.sources?.[result.url]
    return {
      // Brave returns [pretty, ISO, relative]. Prefer the machine-readable form.
      age: meta?.age?.[1] ?? meta?.age?.[0],
      snippets: result.snippets ?? [],
      title: result.title ?? meta?.title,
      url: result.url,
    }
  })
}
