import type { Globber } from "@zaly/shared/glob"

import { globber } from "@zaly/shared/glob"

export type McpResourceFilter = {
  enabled?: boolean
  include?: string[]
  exclude?: string[]
}

export class McpResourceMatcher {
  #include?: Globber
  #exclude?: Globber

  constructor(opts: McpResourceFilter = {}) {
    this.#include = opts.include ? globber(opts.include) : undefined
    this.#exclude = opts.exclude ? globber(opts.exclude) : undefined
  }

  match(rel: string) {
    if (this.#exclude?.(rel)) return false
    if (this.#include) return this.#include(rel)
    return true
  }
}
