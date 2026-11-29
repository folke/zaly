import type { MetaPart, TextPart } from "@zaly/ai"

import { defineTool, AiError } from "@zaly/ai"
import { Type } from "typebox"

/**
 * Web search via Brave's LLM Context API.
 *
 * Returns extracted snippets pre-chunked from each source page rather
 * than just titles + URLs, so the model gets grounding content in one
 * call without a follow-up `fetch`. Each result lands as one TextPart
 * (snippets joined per-source) preceded by a `<source>` MetaPart with
 * URL / title / age metadata.
 *
 * Authentication: reads `BRAVE_API_KEY` from the environment. Tools
 * don't get config-injected today, so the env var is the simplest
 * surface — same convention `fetch`-style tools use elsewhere.
 *
 * Endpoint: `https://api.search.brave.com/res/v1/llm/context`. Docs:
 * https://api.search.brave.com/app/documentation/llm-context/get-started
 */

const ENDPOINT = "https://api.search.brave.com/res/v1/llm/context"
const DEFAULT_MAX_TOKENS = 2048

interface BraveSourceMeta {
  title?: string
  hostname?: string
  age?: string[] | null
}

interface BraveResult {
  url: string
  title?: string
  snippets?: string[]
}

interface BraveResponse {
  grounding?: {
    generic?: BraveResult[]
  }
  sources?: Record<string, BraveSourceMeta>
}

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const searchTool = defineTool({
  name: "search",
  desc:
    "Web search optimised for agents. Returns extracted snippets from each " +
    "source page (not just titles + URLs), so you get grounding content in " +
    "one call. Use for fact-finding, current events, documentation lookups, " +
    "and anything beyond your knowledge cutoff.",
  parallel: true,
  // oxlint-disable-next-line sort-keys -- semantic param order
  params: Type.Object({
    query: Type.String({
      description: "The search query. 1–400 characters, max 50 words.",
      maxLength: 400,
      minLength: 1,
    }),
    count: Type.Optional(
      Type.Integer({
        default: 10,
        description: "Maximum number of source URLs in the response.",
        maximum: 50,
        minimum: 1,
      })
    ),
    maxTokens: Type.Optional(
      Type.Integer({
        default: DEFAULT_MAX_TOKENS,
        description: "Approximate token budget for excerpts. Increase for deeper research.",
        maximum: 32_768,
        minimum: 1024,
      })
    ),
    freshness: Type.Optional(
      Type.Union([Type.Literal("pd"), Type.Literal("pw"), Type.Literal("pm"), Type.Literal("py")], {
        description:
          "Restrict to recent pages. `pd` = past 24h, `pw` = past week, " +
          "`pm` = past month, `py` = past year. Omit for no filter.",
      })
    ),
    country: Type.Optional(
      Type.String({
        default: "us",
        description: "Two-letter country code for region-specific results.",
      })
    ),
  }),

  async call(args, ctx): Promise<(MetaPart | TextPart)[]> {
    const apiKey = process.env.BRAVE_API_KEY
    if (!apiKey || apiKey === "") {
      throw new AiError({
        code: "MISSING_API_KEY",
        message:
          "search requires BRAVE_API_KEY in the environment. Get a key at " +
          "https://api.search.brave.com/.",
      })
    }

    const url = new URL(ENDPOINT)
    url.searchParams.set("q", args.query)
    const count = args.count ?? 10
    // Brave's count is the candidate pool, not the number of returned sources.
    url.searchParams.set("count", String(Math.max(20, count)))
    url.searchParams.set("maximum_number_of_urls", String(count))
    url.searchParams.set("maximum_number_of_tokens", String(args.maxTokens ?? DEFAULT_MAX_TOKENS))
    url.searchParams.set("country", args.country ?? "us")
    if (args.freshness !== undefined) url.searchParams.set("freshness", args.freshness)

    const t0 = Date.now()
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        "x-subscription-token": apiKey,
      },
      signal: ctx.signal,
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
    const results = [...unique.values()].slice(0, count)
    const sources = json.sources ?? {}
    const durationMs = Date.now() - t0

    const parts: (MetaPart | TextPart)[] = [
      {
        data: { count: results.length, durationMs, query: args.query },
        tag: "search",
        type: "meta",
      },
    ]

    if (results.length === 0) {
      parts.push({ text: "No results found.", type: "text" })
      return parts
    }

    for (const r of results) {
      const meta = sources[r.url] ?? {}
      const header: Record<string, unknown> = { url: r.url }
      const title = r.title ?? meta.title
      if (title) header.title = title
      // `age` arrives as a 3-tuple [pretty, ISO, relative]; keep the
      // ISO form (index 1) when available — most useful for the model.
      if (meta.age && meta.age.length > 0) header.age = meta.age[1] ?? meta.age[0]

      parts.push({ data: header, tag: "source", type: "meta" })

      const seen = new Set<string>()
      const body: string[] = []
      for (const snippet of r.snippets ?? []) {
        const text = snippet.trim()
        const key = text.replace(/\s+/g, " ")
        if (!key || seen.has(key)) continue
        seen.add(key)
        body.push(text)
      }
      if (body.length > 0) parts.push({ text: body.join("\n\n"), type: "text" })
    }

    return parts
  },
})
