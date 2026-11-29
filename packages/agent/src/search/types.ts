export const SEARCH_FRESHNESS = ["day", "week", "month", "year"] as const

export type SearchOptions = {
  /** Name of a registered search backend. */
  backend: string
}

export type SearchBackend = {
  /** Environment variable used for authentication, if applicable. */
  envKey?: string
  search: (request: SearchRequest, signal?: AbortSignal) => Promise<SearchSource[]>
  available?: () => boolean
}

export type SearchRequest = {
  query: string
  limit: number
  freshness?: (typeof SEARCH_FRESHNESS)[number]
  country: string
}

export type SearchSource = {
  url: string
  title?: string
  age?: string
  snippets: string[]
}
