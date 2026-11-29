import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { firecrawlSearchBackend } from "../src/search/firecrawl.ts"

const req = { country: "be", limit: 10, maxChars: 2048, query: "Bun mocks documentation" }
let previousKey: string | undefined

beforeEach(() => {
  previousKey = process.env.FIRECRAWL_API_KEY
  process.env.FIRECRAWL_API_KEY = "test-key"
})
afterEach(() => {
  vi.restoreAllMocks()
  if (previousKey === undefined) delete process.env.FIRECRAWL_API_KEY
  else process.env.FIRECRAWL_API_KEY = previousKey
})

test("requests web results without scraping and preserves highlighted Markdown", async () => {
  const description = "## Example\n\n```ts\nmock.module('./lib', factory)\n```"
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      data: {
        web: [
          { description, title: "Docs", url: "https://example.com/docs" },
          { url: "https://example.com/other" },
        ],
      },
      success: true,
    })
  )
  const signal = new AbortController().signal
  const sources = await firecrawlSearchBackend.search(req, signal)
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe("https://api.firecrawl.dev/v2/search")
  expect(init).toMatchObject({
    headers: { authorization: "Bearer test-key" },
    method: "POST",
    signal,
  })
  expect(JSON.parse(init?.body as string)).toEqual({
    country: "BE",
    limit: 10,
    query: req.query,
    sources: [{ type: "web" }],
  })
  expect(sources).toEqual([
    { snippets: [description], title: "Docs", url: "https://example.com/docs" },
    { snippets: [], url: "https://example.com/other" },
  ])
})

test("maps explicit freshness to Firecrawl's relative date filter", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ success: true }))
  await expect(
    firecrawlSearchBackend.search({ ...req, freshness: "week", limit: 3 })
  ).resolves.toEqual([])
  expect(JSON.parse(fetch.mock.calls[0]?.[1]?.body as string)).toMatchObject({
    limit: 3,
    tbs: "qdr:w",
  })
})

test("reports a missing key without sending a request", async () => {
  delete process.env.FIRECRAWL_API_KEY
  const fetch = vi.spyOn(globalThis, "fetch")
  await expect(firecrawlSearchBackend.search(req)).rejects.toMatchObject({
    code: "MISSING_API_KEY",
  })
  expect(fetch).not.toHaveBeenCalled()
})

test("reports rate limits as retryable search failures", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(undefined, { status: 429 }))
  await expect(firecrawlSearchBackend.search(req)).rejects.toMatchObject({
    code: "SEARCH_FAILED",
    data: { status: 429 },
    retryable: true,
  })
})
