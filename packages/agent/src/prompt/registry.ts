import type { Model } from "@zaly/ai"
import type { MaybePromise } from "@zaly/shared"
import type { Session } from "../session/session.ts"

import { BaseCollection } from "@zaly/shared/collection"
import { createRegistry } from "@zaly/shared/registry"

export interface PromptCtx {
  model: Model
  cwd: string
  session: Session
  trusted: boolean
}

export type PromptLoader = (ctx: PromptCtx) => MaybePromise<string>
export type Prompt<T extends string | PromptLoader = string | PromptLoader> = {
  name: string
  text: T
  /** If true, this prompt will be included in the default set of prompts. */
  default?: boolean
}
export type { PromptCollection }

const builtin = {
  "AGENTS.md": (ctx) => import("./markdown.ts").then((m) => m.agentsMdPrompt(ctx)),
  "MEMORY.md": (ctx) => import("./markdown.ts").then((m) => m.memoryMdPrompt(ctx)),
  agent: () => import("./agent.ts").then((m) => m.agentPrompt),
  docs: () => import("./docs.ts").then((m) => m.prompt()),
  env: (ctx) => import("./env.ts").then((m) => m.prompt(ctx)),
  model: (ctx) => import("./model.ts").then((m) => m.prompt(ctx)),
  session: (ctx) => import("./session.ts").then((m) => m.prompt(ctx)),
} as const satisfies Record<string, PromptLoader>

export type BuiltinPrompt = keyof typeof builtin
export type AnyPrompt = BuiltinPrompt | (string & {})

export const promptRegistry = createRegistry<PromptLoader>("prompt").from(builtin)

class PromptCollection extends BaseCollection<AnyPrompt[], Prompt[], Prompt> {
  list(): Prompt[] {
    const ret = new Map<string, Prompt>()
    for (const k of promptRegistry.keys())
      ret.set(k, {
        name: k,
        text: (ctx) => promptRegistry.load(k, ctx),
      })
    for (const r of this.registered) ret.set(r.name, r)
    return [...ret.values()]
  }

  resolve(prompts?: string[]): Prompt[] {
    const all = new Map(this.list().map((p) => [p.name, p]))
    const ret: Prompt[] = []
    for (const p of prompts ?? this.active) {
      const def = all.get(p)
      if (def) ret.push(def)
    }
    return ret
  }

  missing(prompts?: string[]): string[] {
    const all = new Set(this.list().map((p) => p.name))
    return (prompts ?? this.active).filter((p) => !all.has(p))
  }

  async render(ctx: PromptCtx & { prompts?: string[] }): Promise<Prompt<string>[]> {
    const ret = await Promise.all(
      this.resolve(ctx.prompts).map(async (def) => ({
        name: def.name,
        text: typeof def.text === "string" ? def.text : await def.text(ctx),
      }))
    )
    return ret.map((p) => ({ name: p.name, text: p.text.trim() })).filter((p) => p.text.length > 0)
  }

  override register(def: Prompt): () => void {
    const ret = super.register(def)
    const active = this.active
    if (def.default !== false && !active.includes(def.name)) this.active = [...active, def.name]
    return ret
  }
}

export async function promptCollection(): Promise<PromptCollection> {
  return new PromptCollection([
    "agent",
    "env",
    "docs",
    "model",
    "AGENTS.md",
    "MEMORY.md",
    "session",
  ])
}
