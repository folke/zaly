import type { AnsiStyle } from "../style/types.ts"
import type { Theme } from "../themes/types.ts"
import type { ShikiRequest, ShikiTheme, ShikiThemeInput, ShikiWorkerTheme } from "./types.ts"

import { hash } from "@zaly/shared"
import { openAnsi } from "../style/ansi.ts"
import { resolveAnsiStyle } from "../style/style.ts"

export const syntaxScopes = [
  ["comment", ["comment"]],
  ["syntaxString", ["string"]],
  ["syntaxNumber", ["constant.numeric"]],
  [
    "syntaxBoolean",
    ["constant.language.boolean", "constant.language.true", "constant.language.false"],
  ],
  ["syntaxFunction", ["entity.name.function", "support.function", "variable.function"]],
  [
    "syntaxField",
    [
      "variable.other.property",
      "variable.other.object.property",
      "support.type.property-name",
      "meta.object-literal.key",
      "entity.other.attribute-name",
    ],
  ],
  ["syntaxConstant", ["constant", "variable.other.constant"]],
  [
    "syntaxSpecial",
    [
      "keyword",
      "storage",
      "entity.name.type",
      "support.type",
      "constant.language",
      "entity.name.tag",
    ],
  ],
  ["syntaxDelimiter", ["punctuation.separator", "punctuation.terminator", "punctuation.accessor"]],
  ["syntaxBracket", ["punctuation.section", "punctuation.definition"]],
] as const

export const DEFAULT_SHIKI_THEME: ShikiTheme = "tokyo-night"

type ResolvedTheme = { key: string; theme: ShikiWorkerTheme }

// Like the style resolver, themes are snapshots: replace the object when colors change.
const cache = new WeakMap<Theme, ResolvedTheme>()

/** Resolve identity and worker data together, without loading Shiki or starting a worker. */
export function resolveShikiTheme(input: ShikiThemeInput = DEFAULT_SHIKI_THEME): ResolvedTheme {
  if (typeof input === "string") return { key: `theme:${input}`, theme: input }
  if (input.shiki && input.shiki !== "auto") return resolveShikiTheme(input.shiki)
  const cached = cache.get(input)
  if (cached) return cached
  const styles: AnsiStyle[] = [
    resolveAnsiStyle({ fg: "fg" }, input),
    ...syntaxScopes.map(([slot]) => resolveAnsiStyle(slot, input)),
  ]
  // Fingerprint only emitted styles, not UI slots, display names, or property order.
  const resolved = { key: `syntax:${hash(styles.map(openAnsi).join("\u0000"))}`, theme: styles }
  cache.set(input, resolved)
  return resolved
}

/** The same identity is used for Markdown streaming prefixes and worker result caching. */
export function shikiKey(req: Pick<ShikiRequest, "code" | "lang" | "theme">): string {
  return hash(JSON.stringify([req.lang, resolveShikiTheme(req.theme).key, req.code]))
}
