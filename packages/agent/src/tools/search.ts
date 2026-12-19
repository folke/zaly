import type { MetaPart, TextPart, ToolContext } from "@zaly/ai"

import { defineTool, Type } from "@zaly/ai"
import { loadSearch } from "../search/registry.ts"
import { SEARCH_FRESHNESS } from "../search/types.ts"

export type SearchTool = typeof searchTool

export type SearchToolMeta = {
  provider: string
  count: number
  durationMs: number
  query: string
  results: {
    url: string
    title?: string
    age?: string
    snippet: string
  }[]
}

const DEFAULT_LIMIT = 5
const DEFAULT_COUNTRY = "us"
const MAX_CHARS = 2048

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const searchTool = defineTool({
  name: "search",
  desc:
    "Web search optimised for agents. Returns extracted snippets from each " +
    "source page (not just titles + URLs), so you get grounding content in " +
    "one call. Use for fact-finding, current events, documentation lookups, " +
    "and anything beyond your knowledge cutoff.",
  parallel: true,
  params: () =>
    // oxlint-disable-next-line sort-keys -- semantic param order
    Type.Object({
      query: Type.String({
        description: "The search query. 1–400 characters, max 50 words.",
        maxLength: 400,
        minLength: 1,
      }),
      limit: Type.Optional(
        Type.Integer({
          default: DEFAULT_LIMIT,
          description: "Maximum number of source URLs in the response.",
          maximum: 20,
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

  async call(
    args,
    ctx: ToolContext
  ): Promise<{ content: (MetaPart | TextPart)[]; meta: SearchToolMeta }> {
    const backend = await loadSearch({
      search: ctx.search,
      secrets: { bash: ctx.bash, cwd: ctx.cwd, processEnv: ctx.env, signal: ctx.signal },
    })
    ctx.signal?.throwIfAborted()
    const limit = args.limit ?? DEFAULT_LIMIT
    const t0 = Date.now()
    const sources = await backend.search(
      {
        ...args,
        apiKey: backend.apiKey?.key,
        country: args.country ?? DEFAULT_COUNTRY,
        limit,
        maxChars: MAX_CHARS,
      },
      ctx.signal
    )
    const results = sources.slice(0, limit)
    const durationMs = Date.now() - t0
    const summary: Omit<SearchToolMeta, "results"> = {
      count: results.length,
      durationMs,
      provider: backend.name,
      query: args.query,
    }

    const parts: (MetaPart | TextPart)[] = [{ data: summary, tag: "search", type: "meta" }]

    const meta: SearchToolMeta = { ...summary, results: [] }

    if (results.length === 0) {
      parts.push({ text: "No results found.", type: "text" })
      return { content: parts, meta }
    }

    const seen = new Set<string>()
    for (const result of results) {
      const text = fitSnippets(uniqueSnippets(result.snippets, seen), MAX_CHARS)
      const first = text.trimStart().split("\n", 1)[0].trimEnd()
      const header: Record<string, unknown> = { url: result.url }
      if (result.age) header.age = result.age
      if (result.title && !first.includes(result.title)) header.title = result.title
      parts.push({ data: header, tag: "source", type: "meta" })
      if (text) parts.push({ text, type: "text" })

      meta.results.push({
        age: result.age,
        snippet: text,
        title: result.title,
        url: result.url,
      })
    }

    return { content: parts, meta }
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

function fitSnippets(snippets: string[], budget: number): string {
  const separator = "\n\n[…]\n\n"
  const excerpt = snippets.join(separator)
  if (excerpt.length <= budget) return excerpt
  if (budget <= 0) return ""

  // Keep the earliest snippets if one character per snippet plus separators won't fit.
  const count = Math.min(
    snippets.length,
    Math.floor((budget + separator.length) / (1 + separator.length))
  )
  const kept = snippets.slice(0, count)
  const shares = shareBudget(
    kept.map((text) => text.length),
    budget - (count - 1) * separator.length
  )
  return kept
    .map((text, index) => {
      const limit = shares[index]
      if (text.length <= limit) return text
      const prefix = text
        .slice(0, limit - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()
      return `${prefix}…`
    })
    .join(separator)
    .trim()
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
