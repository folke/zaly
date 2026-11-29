import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { exaSearchBackend } from "../src/search/exa.ts"

const req = { country: "be", limit: 10, maxChars: 2048, query: "Bun mocks documentation" }

let previousKey: string | undefined
beforeEach(() => {
  previousKey = process.env.EXA_API_KEY
  process.env.EXA_API_KEY = "test-key"
})
afterEach(() => {
  vi.restoreAllMocks()
  if (previousKey === undefined) delete process.env.EXA_API_KEY
  else process.env.EXA_API_KEY = previousKey
})

test("requests Lite highlights and normalizes the results without a date filter by default", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      results: [
        {
          highlights: ["Excerpt"],
          publishedDate: "2026-01-01",
          title: "Docs",
          url: "https://example.com/docs",
        },
        { url: "https://example.com/other" },
      ],
    })
  )
  const signal = new AbortController().signal
  const sources = await exaSearchBackend.search(req, signal)
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe("https://api.exa.ai/search")
  expect(init).toMatchObject({ headers: { "x-api-key": "test-key" }, method: "POST", signal })
  expect(JSON.parse(init?.body as string)).toEqual({
    contents: { highlights: { maxCharacters: req.maxChars } },
    query: req.query,
    type: "lite",
    userLocation: "BE",
  })
  expect(sources).toEqual([
    { age: "2026-01-01", snippets: ["Excerpt"], title: "Docs", url: "https://example.com/docs" },
    { snippets: [], url: "https://example.com/other" },
  ])
})

test("maps explicit freshness to publication date and forwards a non-default result limit", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-29T15:00:00Z"))
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ results: [] }))
  await expect(exaSearchBackend.search({ ...req, freshness: "week", limit: 3 })).resolves.toEqual(
    []
  )
  expect(JSON.parse(fetch.mock.calls[0]?.[1]?.body as string)).toMatchObject({
    contents: { highlights: { maxCharacters: req.maxChars } },
    numResults: 3,
    startPublishedDate: "2026-11-22T15:00:00.000Z",
  })
})

test("reports a missing key without sending a request", async () => {
  delete process.env.EXA_API_KEY
  const fetch = vi.spyOn(globalThis, "fetch")
  await expect(exaSearchBackend.search(req)).rejects.toMatchObject({ code: "MISSING_API_KEY" })
  expect(fetch).not.toHaveBeenCalled()
})
