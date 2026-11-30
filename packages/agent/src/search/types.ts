import type { ApiKey } from "@zaly/ai"

export const SEARCH_FRESHNESS = ["day", "week", "month", "year"] as const

export type SearchOptions = {
  /** Name of a registered search provider. */
  provider: string
  apiKey?: string | Record<string, string>
}

export type SearchProvider = {
  /** Environment variables used for authentication, if applicable. */
  env?: string[]
  search: (request: SearchRequest, signal?: AbortSignal) => Promise<SearchSource[]>
  needApiKey?: boolean
}

export type SearchRequest = {
  apiKey?: string
  query: string
  /** Maximum number of sources to return. */
  limit: number
  /** Maximum number of characters to return for each source. */
  maxChars: number
  freshness?: (typeof SEARCH_FRESHNESS)[number]
  country: string
}

export type SearchSource = {
  url: string
  title?: string
  age?: string
  snippets: string[]
}

export type Search = Omit<SearchProvider, "available"> & {
  provider: SearchProvider
  name: string
  apiKey?: ApiKey
  available: boolean
  error?: Error
}
