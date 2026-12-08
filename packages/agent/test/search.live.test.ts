/**
 * Live integration tests for the `search` tool. Opt-in only — skipped
 * unless BOTH:
 *   - `LIVE=1` is set, AND
 *   - `BRAVE_API_KEY` is available.
 *
 * The `LIVE` gate prevents the bare `bun test` runner from silently
 * hitting paid APIs when an env-loaded shell happens to have the key.
 *
 * Cost control: small `limit`, short queries, < 5 requests per run.
 */
import type { MetaPart, TextPart } from "@zaly/ai"
import type { SearchOptions } from "../src/search/types.ts"

import { describe, expect, test, vi } from "vitest"
import { loadSearch, searchRegistry } from "../src/search/registry.ts"
import { searchTool } from "../src/tools/search.ts"

const enabled = process.env.LIVE === "1" && Boolean(process.env.BRAVE_API_KEY)

type Parts = (MetaPart | TextPart)[]

const callSearch = async (
  args: Record<string, unknown>,
  search: SearchOptions = { provider: "brave" }
): Promise<Parts> => {
  const validated = await searchTool.validator.validateParams(args)
  const result = await searchTool.call(validated, { search })
  return result.content
}

describe.skipIf(!enabled)("search: live", () => {
  test("returns a header MetaPart + per-source MetaPart/TextPart pairs", async () => {
    const parts = await callSearch({ query: "tallest mountains in the world", limit: 3 })
    expect(parts.length).toBeGreaterThan(0)

    // First part is the search-level header.
    const header = parts[0]
    expect(header.type).toBe("meta")
    if (header.type !== "meta") throw new Error("type narrow")
    expect(header.tag).toBe("search")
    const headerData = header.data as { count: number; query: string; durationMs: number }
    expect(headerData.query).toBe("tallest mountains in the world")
    expect(headerData.count).toBeGreaterThan(0)
    expect(headerData.durationMs).toBeGreaterThan(0)

    // Subsequent parts come in `<source>` meta + text pairs.
    const sources = parts.filter((p): p is MetaPart => p.type === "meta" && p.tag === "source")
    expect(sources.length).toBeGreaterThan(0)
    for (const s of sources) {
      const data = s.data as { url: string }
      expect(typeof data.url).toBe("string")
      expect(data.url).toMatch(/^https?:\/\//)
    }

    // At least one text part with snippet content.
    const texts = parts.filter((p): p is TextPart => p.type === "text")
    expect(texts.length).toBeGreaterThan(0)
    expect(texts.some((t) => t.text.length > 0)).toBe(true)
  }, 30_000)

  test("respects the limit parameter", async () => {
    const parts = await callSearch({ query: "typescript", limit: 2 })
    const sources = parts.filter((p) => p.type === "meta" && p.tag === "source")
    // The API may return fewer than `limit` if not enough relevant pages
    // exist, but never more.
    expect(sources.length).toBeLessThanOrEqual(2)
  }, 30_000)
})

describe("search: offline (no API call)", () => {
  test.each(["yesterday", "pd"])("rejects unsupported freshness %s", async (freshness) => {
    await expect(searchTool.validator.validateParams({ query: "x", freshness })).rejects.toThrow(
      /❌/
    )
  })

  test("missing query rejected at validation", async () => {
    await expect(searchTool.validator.validateParams({})).rejects.toThrow(/❌/)
  })

  test("validateParams applies search defaults", async () => {
    const v = await searchTool.validator.validateParams({ query: "x" })
    expect(v).toEqual({ query: "x", limit: 5, country: "us" })
  })

  test("caps distinct sources and sends per-URL and aggregate context budgets with filters", async () => {
    const before = process.env.BRAVE_API_KEY
    process.env.BRAVE_API_KEY = "offline-test-key"
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        grounding: {
          generic: [
            { url: "https://example.com/a", title: "A", snippets: ["  First excerpt ", ""] },
            { url: "https://example.com/a", snippets: ["First\nexcerpt", "Second excerpt"] },
            { url: "https://example.com/b", snippets: ["Extra source"] },
          ],
        },
      })
    )
    try {
      const parts = await callSearch({ query: "x", limit: 1, freshness: "week", country: "be" })
      const url = request.mock.calls[0]?.[0]
      if (!(url instanceof URL)) throw new Error("Expected fetch to receive a URL")
      expect(url.searchParams.get("count")).toBe("20")
      expect(url.searchParams.get("maximum_number_of_urls")).toBe("1")
      expect(url.searchParams.get("maximum_number_of_tokens")).toBe("1024")
      expect(url.searchParams.get("maximum_number_of_tokens_per_url")).toBe("512")
      expect(url.searchParams.get("freshness")).toBe("pw")
      expect(url.searchParams.get("country")).toBe("be")
      expect(parts.slice(1)).toEqual([
        { data: { title: "A", url: "https://example.com/a" }, tag: "source", type: "meta" },
        { text: "First excerpt\n\n[…]\n\nSecond excerpt", type: "text" },
      ])
    } finally {
      request.mockRestore()
      if (before === undefined) delete process.env.BRAVE_API_KEY
      else process.env.BRAVE_API_KEY = before
    }
  })

  test("deduplicates across URLs before allocating the snippet budget", async () => {
    const before = process.env.BRAVE_API_KEY
    process.env.BRAVE_API_KEY = "offline-test-key"
    const shared = "shared excerpt ".repeat(700).trimEnd()
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        grounding: {
          generic: [
            { url: "https://example.com/a", snippets: [shared] },
            { url: "https://example.com/b", snippets: [`  ${shared.replaceAll(" ", "\n")}  `] },
            { url: "https://example.com/c", snippets: ["Distinct excerpt"] },
          ],
        },
      })
    )
    try {
      const parts = await callSearch({ query: "x" })
      expect(parts.slice(1)).toEqual([
        { data: { url: "https://example.com/a" }, tag: "source", type: "meta" },
        { text: `${shared.slice(0, 2047).trimEnd()}…`, type: "text" },
        { data: { url: "https://example.com/b" }, tag: "source", type: "meta" },
        { data: { url: "https://example.com/c" }, tag: "source", type: "meta" },
        { text: "Distinct excerpt", type: "text" },
      ])
    } finally {
      request.mockRestore()
      if (before === undefined) delete process.env.BRAVE_API_KEY
      else process.env.BRAVE_API_KEY = before
    }
  })

  test("keeps a fixed budget per source and shares it fairly among snippets", async () => {
    const before = process.env.BRAVE_API_KEY
    process.env.BRAVE_API_KEY = "offline-test-key"
    const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        grounding: {
          generic: [
            { url: "https://example.com/a", snippets: ["a".repeat(8192)] },
            {
              url: "https://example.com/b",
              snippets: ["b".repeat(8192), "intro", "c".repeat(8192)],
            },
            { url: "https://example.com/c", snippets: ["tiny", " tiny "] },
            { url: "https://example.com/d", snippets: [" "] },
          ],
        },
      })
    )
    try {
      const parts = await callSearch({ query: "x" })
      const single = await callSearch({ query: "x", limit: 1 })
      expect(single.slice(1)).toEqual(parts.slice(1, 3))
      expect(parts.slice(1)).toEqual([
        { data: { url: "https://example.com/a" }, tag: "source", type: "meta" },
        { text: `${"a".repeat(2047)}…`, type: "text" },
        { data: { url: "https://example.com/b" }, tag: "source", type: "meta" },
        {
          text: `${"b".repeat(1014)}…\n\n[…]\n\nintro\n\n[…]\n\n${"c".repeat(1013)}…`,
          type: "text",
        },
        { data: { url: "https://example.com/c" }, tag: "source", type: "meta" },
        { text: "tiny", type: "text" },
        { data: { url: "https://example.com/d" }, tag: "source", type: "meta" },
      ])
    } finally {
      request.mockRestore()
      if (before === undefined) delete process.env.BRAVE_API_KEY
      else process.env.BRAVE_API_KEY = before
    }
  })

  test("validateParams coerces string limit to integer", async () => {
    const v = await searchTool.validator.validateParams({ query: "x", limit: "5" })
    expect(v.limit).toBe(5)
  })

  test.each([0, 21])("rejects limit %i outside 1–20", async (limit) => {
    await expect(searchTool.validator.validateParams({ query: "x", limit })).rejects.toThrow(/❌/)
  })

  test("lists available backends when the configured backend is unknown", async () => {
    const request = vi.spyOn(globalThis, "fetch")
    try {
      await expect(callSearch({ query: "x" }, { provider: "unknown" })).rejects.toMatchObject({
        code: "UNKNOWN_SEARCH_PROVIDER",
        message: expect.stringMatching(/Search providers:[\s\S]*\*\*exa\*\*[^\n]*EXA_API_KEY/),
      })
      expect(request).not.toHaveBeenCalled()
    } finally {
      request.mockRestore()
    }
  })

  test("auto prefers Exa, Brave, Tavily, and Firecrawl in order, then a keyless plugin", async () => {
    const keys = ["EXA_API_KEY", "BRAVE_API_KEY", "TAVILY_API_KEY", "FIRECRAWL_API_KEY"]
    const saved = keys.map((key) => process.env[key])
    const plugin = { needApiKey: false, search: async () => [] }
    const unregister = searchRegistry.register("test-keyless", () => plugin)
    try {
      for (const key of keys) delete process.env[key]
      const { content: parts } = await searchTool.call({ query: "x" }, {})
      expect(parts[0]).toMatchObject({ data: { provider: "test-keyless" }, tag: "search" })
      for (const [key, name] of [
        ["FIRECRAWL_API_KEY", "firecrawl"],
        ["TAVILY_API_KEY", "tavily"],
        ["BRAVE_API_KEY", "brave"],
        ["EXA_API_KEY", "exa"],
      ]) {
        process.env[key] = "test-key"
        expect(await loadSearch()).toMatchObject({ name, apiKey: { source: "env" } })
      }
      expect(await loadSearch({ search: { provider: "brave" } })).toMatchObject({ name: "brave" })
    } finally {
      unregister()
      for (const [index, key] of keys.entries()) {
        const previous = saved[index]
        if (previous === undefined) delete process.env[key]
        else process.env[key] = previous
      }
    }
  })

  test("routes an explicit selection to a registered backend", async () => {
    const search = vi.fn(async () => [
      { snippets: ["From the backend"], url: "https://example.com/" },
    ])
    const unregister = searchRegistry.register("test-search", () => ({ needApiKey: false, search }))
    try {
      const parts = await callSearch({ query: "x" }, { provider: "test-search" })
      expect(search).toHaveBeenCalledWith(
        { country: "us", limit: 5, maxChars: 2048, query: "x" },
        undefined
      )
      expect(parts.at(-1)).toEqual({ text: "From the backend", type: "text" })
    } finally {
      unregister()
    }
  })

  test("missing BRAVE_API_KEY surfaces a clear AiError", async () => {
    const before = process.env.BRAVE_API_KEY
    delete process.env.BRAVE_API_KEY
    try {
      await expect(callSearch({ query: "x" })).rejects.toMatchObject({
        code: "MISSING_API_KEY",
        message: expect.stringContaining(
          "Search backend `brave` is configured, but `apiKey` is not set."
        ),
      })
    } finally {
      if (before !== undefined) process.env.BRAVE_API_KEY = before
    }
  })
})
