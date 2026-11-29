import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { tavilySearchBackend } from "../src/search/tavily.ts"

const req = { country: "be", limit: 10, query: "Bun mocks documentation" }
let previousKey: string | undefined

beforeEach(() => {
  previousKey = process.env.TAVILY_API_KEY
  process.env.TAVILY_API_KEY = "test-key"
})
afterEach(() => {
  vi.restoreAllMocks()
  if (previousKey === undefined) delete process.env.TAVILY_API_KEY
  else process.env.TAVILY_API_KEY = previousKey
})

test("requests Basic search and normalizes Tavily chunks and dates", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      Response.json({
        results: [
          {
            content: "First chunk [...] Second chunk",
            published_date: "2026-01-01",
            title: "Docs",
            url: "https://example.com/docs",
          },
          { url: "https://example.com/other" },
        ],
      })
    )
  const signal = new AbortController().signal
  const sources = await tavilySearchBackend.search(req, signal)
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe("https://api.tavily.com/search")
  expect(init).toMatchObject({
    headers: { authorization: "Bearer test-key" },
    method: "POST",
    signal,
  })
  expect(JSON.parse(init?.body as string)).toEqual({
    country: "belgium",
    include_published_date: true,
    max_results: 10,
    query: req.query,
    search_depth: "basic",
  })
  expect(sources).toEqual([
    {
      age: "2026-01-01",
      snippets: ["First chunk", "Second chunk"],
      title: "Docs",
      url: "https://example.com/docs",
    },
    { snippets: [], url: "https://example.com/other" },
  ])
})

test("maps freshness, caps result count, and omits unsupported country hints", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ results: [] }))
  await tavilySearchBackend.search({ ...req, country: "zz", freshness: "week", limit: 50 })
  const body = JSON.parse(fetch.mock.calls[0]?.[1]?.body as string)
  expect(body).toMatchObject({ max_results: 20, time_range: "week" })
  expect(body).not.toHaveProperty("country")
})

test("reports a missing key without sending a request", async () => {
  delete process.env.TAVILY_API_KEY
  const fetch = vi.spyOn(globalThis, "fetch")
  await expect(tavilySearchBackend.search(req)).rejects.toMatchObject({ code: "MISSING_API_KEY" })
  expect(fetch).not.toHaveBeenCalled()
})
