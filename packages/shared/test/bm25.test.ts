import { bm25 } from "@zaly/shared/bm25"
import { expect, test } from "vitest"

test("BM25 gives rarer terms more weight and ignores missing or repeated query terms", () => {
  const score = bm25([
    ["common", "rare"],
    ["common", "other"],
    ["common", "another"],
  ])
  const [rare, common, other] = score(["common", "rare"])
  expect(rare).toBeGreaterThan(common!)
  expect(common).toBe(other)
  expect(score(["common", "rare", "rare", "missing"])).toEqual([rare, common, other])
  expect(score([])).toEqual([0, 0, 0])
  expect(bm25([])(["rare"])).toEqual([])
})

test("BM25 normalizes for document length", () => {
  const [short, long, missing] = bm25([["term"], ["term", "a", "b"], []])(["term"])
  expect(short).toBeGreaterThan(long!)
  expect(long).toBeGreaterThan(0)
  expect(missing).toBe(0)
})
