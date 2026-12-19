import { afterEach, expect, test } from "vitest"
import { loadSearch } from "../src/search/registry.ts"

const original = process.env.EXA_API_KEY
afterEach(() => {
  if (original === undefined) delete process.env.EXA_API_KEY
  else process.env.EXA_API_KEY = original
})

test("search resolves its configured secret without provider authentication", async () => {
  const search = await loadSearch({
    search: { provider: "exa", apiKey: "$KEY" },
    secrets: { variables: { KEY: "!literal-not-a-command" } },
  })
  expect(search.apiKey).toEqual({ key: "!literal-not-a-command", source: "config" })
})

test("search falls back to its provider environment when no secret is configured", async () => {
  process.env.EXA_API_KEY = "from-env"
  const search = await loadSearch({ search: { provider: "exa" } })
  expect(search.apiKey).toEqual({
    details: "EXA_API_KEY",
    key: "from-env",
    source: "env",
  })
})

test("search supports explicit bash secrets and does not expand their output", async () => {
  const search = await loadSearch({
    search: { provider: "exa", apiKey: "!printf '%s' '$LITERAL'" },
  })
  expect(search.apiKey).toEqual({ key: "$LITERAL", source: "config" })
})
