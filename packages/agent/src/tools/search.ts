import type { MetaPart, TextPart } from "@zaly/ai"

import { AiError, defineTool } from "@zaly/ai"
import { Type } from "typebox"
import { estimateText, truncateText } from "../context/tokens.ts"
import { searchRegistry } from "../search/registry.ts"
import { SEARCH_FRESHNESS } from "../search/types.ts"

const DEFAULT_LIMIT = 10
const DEFAULT_COUNTRY = "us"
const MAX_SNIPPET_TOKENS = 2048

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
    limit: Type.Optional(
      Type.Integer({
        default: DEFAULT_LIMIT,
        description: "Maximum number of source URLs in the response.",
        maximum: 50,
        minimum: 1,
      })
    ),
    freshness: Type.Optional(
      Type.Union(
        SEARCH_FRESHNESS.map((value) => Type.Literal(value)),
        {
          description:
            "Restrict to pages from the past day, week, month, or year. Omit for no filter.",
        }
      )
    ),
    country: Type.Optional(
      Type.String({
        default: DEFAULT_COUNTRY,
        description: "Two-letter country code for region-specific results.",
      })
    ),
  }),

  async call(args, ctx): Promise<(MetaPart | TextPart)[]> {
    const name = ctx.search?.backend
    if (!name || !searchRegistry.has(name)) {
      const backends = searchRegistry
        .keys()
        .toSorted()
        .map((id) => {
          const { envKey } = searchRegistry.load(id)
          return envKey ? `${id} (${envKey})` : id
        })
      throw new AiError({
        code: name ? "UNKNOWN_SEARCH_BACKEND" : "MISSING_SEARCH_BACKEND",
        message:
          `${name ? `Unknown search backend ${JSON.stringify(name)}.` : "No search backend configured."} ` +
          `Set search.backend to a registered backend. Available: ${backends.join(", ") || "none"}.`,
      })
    }
    const backend = searchRegistry.load(name)
    const limit = args.limit ?? DEFAULT_LIMIT
    const t0 = Date.now()
    const sources = await backend.search(
      { ...args, country: args.country ?? DEFAULT_COUNTRY, limit },
      ctx.signal
    )
    const results = sources.slice(0, limit)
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

    const seen = new Set<string>()
    const snippets = results.map((result) => uniqueSnippets(result.snippets, seen))
    const excerpts = snippets.map((body) => body.join("\n\n"))
    const shares = shareBudget(excerpts.map(estimateText), MAX_SNIPPET_TOKENS)
    for (const [index, result] of results.entries()) {
      const header: Record<string, unknown> = { url: result.url }
      if (result.title) header.title = result.title
      if (result.age) header.age = result.age
      parts.push({ data: header, tag: "source", type: "meta" })

      const text = fitSnippets(snippets[index], excerpts[index], shares[index])
      if (text) parts.push({ text, type: "text" })
    }

    return parts
  },
})

function uniqueSnippets(snippets: string[], seen: Set<string>): string[] {
  const body: string[] = []
  for (const snippet of snippets) {
    const text = snippet.trim()
    const key = text.replace(/\s+/g, " ")
    if (!key || seen.has(key)) continue
    seen.add(key)
    body.push(text)
  }
  return body
}

function fitSnippets(snippets: string[], excerpt: string, budget: number): string {
  if (estimateText(excerpt) <= budget) return excerpt
  if (budget === 0) return ""

  // If even one token per snippet won't fit, keep the earliest snippets.
  let count = Math.min(snippets.length, budget)
  let separators = estimateText("\n\n".repeat(count - 1))
  while (count + separators > budget) {
    count--
    separators = estimateText("\n\n".repeat(count - 1))
  }
  const kept = snippets.slice(0, count)
  const shares = shareBudget(kept.map(estimateText), budget - separators)
  return kept.map((text, index) => truncateText(text, shares[index])).join("\n\n")
}

function shareBudget(costs: number[], budget: number): number[] {
  const sorted = costs.toSorted((a, b) => a - b)
  // Pay for short excerpts in full before splitting the rest among longer ones.
  for (const [settled, smallest] of sorted.entries()) {
    const remaining = sorted.length - settled
    const share = Math.floor(budget / remaining)
    if (smallest <= share) {
      budget -= smallest
      continue
    }

    let extra = budget % remaining
    return costs.map((cost) => {
      if (cost <= share) return cost
      const limit = share + (extra > 0 ? 1 : 0)
      if (extra > 0) extra--
      return limit
    })
  }
  return costs
}
