/** Build a BM25 scorer over tokenized documents. Scores follow the input document order. */
export function bm25(
  documents: readonly (readonly string[])[]
): (query: Iterable<string>) => number[] {
  const index = new Map<string, { doc: number; count: number }[]>()
  const average = documents.reduce((sum, doc) => sum + doc.length, 0) / documents.length || 1
  const k1 = 1.2
  const b = 0.75
  const lengths = documents.map(({ length }) => k1 * (1 - b + b * (length / average)))
  for (const [doc, tokens] of documents.entries()) {
    const counts = new Map<string, number>()
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
    for (const [token, count] of counts) {
      let postings = index.get(token)
      if (!postings) index.set(token, (postings = []))
      postings.push({ count, doc })
    }
  }
  return (query) => {
    const scores = documents.map(() => 0)
    for (const token of new Set(query)) {
      const postings = index.get(token)
      if (!postings) continue
      const idf = Math.log1p((documents.length - postings.length + 0.5) / (postings.length + 0.5))
      for (const { count, doc } of postings) {
        scores[doc]! += idf * ((count * (k1 + 1)) / (count + lengths[doc]!))
      }
    }
    return scores
  }
}
