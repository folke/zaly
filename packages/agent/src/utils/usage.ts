import type { Message, TokenCount, Usage } from "@zaly/ai"

/** Sum two Usages. Optional fields are only present in the result
 *  when at least one input had them set, so callers can tell "no
 *  reasoning happened this turn" apart from "0 reasoning tokens." */
export function addUsage(a: Usage, b: Usage): Usage {
  const out: Usage = {
    input: a.input + b.input,
    output: a.output + b.output,
  }
  if (a.cacheRead !== undefined || b.cacheRead !== undefined) {
    out.cacheRead = (a.cacheRead ?? 0) + (b.cacheRead ?? 0)
  }
  if (a.cacheWrite !== undefined || b.cacheWrite !== undefined) {
    out.cacheWrite = (a.cacheWrite ?? 0) + (b.cacheWrite ?? 0)
  }
  if (a.reasoning !== undefined || b.reasoning !== undefined) {
    out.reasoning = (a.reasoning ?? 0) + (b.reasoning ?? 0)
  }
  if (a.cost || b.cost) out.cost = addUsage(a.cost ?? empty(), b.cost ?? empty())
  return out
}

export class TokenUsage implements Usage {
  #last: Usage = empty()
  #total: Usage = empty()
  #modelId?: string

  constructor(messages?: readonly Message[]) {
    for (const m of messages ?? [])
      if (m.role === "assistant" && m.meta?.usage)
        this.add(m.meta.usage, { modelId: m.meta.modelId })
  }

  get cost(): Usage {
    return this.total.cost ?? empty()
  }

  get input(): number {
    return this.last.input
  }

  get output(): number {
    return this.last.output
  }

  get cacheRead(): number {
    return this.last.cacheRead ?? 0
  }

  get cacheWrite(): number {
    return this.last.cacheWrite ?? 0
  }

  get reasoning(): number {
    return this.last.reasoning ?? 0
  }

  add(count: Usage, opts: { current?: boolean; modelId?: string } = {}): void {
    if (opts.current ?? true) {
      this.#last = count
      this.#modelId = opts.modelId
    }
    this.#total = addUsage(this.#total, count)
  }

  resetLast(): void {
    this.#last = empty()
    this.#modelId = undefined
  }

  /** Model ID of the last usage count added **/
  get modelId(): string | undefined {
    return this.#modelId
  }

  get last(): Usage {
    return this.#last
  }

  get total(): Usage {
    return this.#total
  }

  get contextSize(): number {
    return (
      this.last.input + this.last.output + (this.last.cacheRead ?? 0) + (this.last.cacheWrite ?? 0)
    )
  }
}

function empty(): TokenCount {
  return { input: 0, output: 0 }
}
