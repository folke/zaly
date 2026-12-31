// Lightweight string-level utilities for the markdown pipeline. Lives in
// its own file so Bun callers can use them without pulling in `marked`
// (which is the heavy dep in `src/md.ts`).

import type { MdCodeBlockMeta } from "./types.ts"

import { hasAnsi } from "@zaly/shared/ansi"

/** Sentinel stitched into fence info-strings in place of spaces. */
export const FENCE_MARKER = "\u0000"

// Markdown-ish characters. Matches rekal's skip regex.
const MD_RE = /[`*_#[\]\->~|]/
const JSON_RE = /^\s*[{[]/

/**
 * Replace spaces inside every fenced-block info-string with `FENCE_MARKER`
 * so renderers that truncate after the first token (Bun) still surface the
 * full info-string as the first token. Inverse of the decode step done by
 * `parseCodeInfoString`.
 *
 * Closing fences (just ``` with optional trailing whitespace) are left
 * untouched — rewriting their spaces into markers would prevent the
 * parser from recognizing the closer, swallowing the rest of the document
 * as code.
 */
export function encodeFenceInfoStrings(md: string): string {
  return md.replaceAll(/^( {0,3}`{3,})([^\n]*)$/gm, (match, fence: string, info: string) =>
    info.trim() === "" ? match : fence + info.replaceAll(" ", FENCE_MARKER)
  )
}

/**
 * Parse a fenced code-block info-string like `jsx title="src/Hello.js"`.
 * First token → language; `title="..."` / `title='...'` → title. Unknown
 * attrs after the language are ignored.
 *
 * Input may carry `FENCE_MARKER` in place of spaces (from
 * `encodeFenceInfoStrings`); those are decoded before parsing.
 */
export function parseCodeInfoString(info: string | undefined): MdCodeBlockMeta | undefined {
  if (!info) return undefined
  const decoded = info.includes(FENCE_MARKER) ? info.replaceAll(FENCE_MARKER, " ") : info
  const firstSpace = decoded.search(/\s/)
  if (firstSpace === -1) return { language: decoded }
  const language = decoded.slice(0, firstSpace)
  const rest = decoded.slice(firstSpace + 1)
  const titleMatch = /title=(?:"([^"]*)"|'([^']*)')/.exec(rest) as
    | [string, string | undefined, string | undefined]
    | null
  const title = titleMatch === null ? undefined : (titleMatch[1] ?? titleMatch[2])
  const meta: MdCodeBlockMeta = {}
  if (language !== "") meta.language = language
  if (title !== undefined) meta.title = title
  return meta
}

/** Generated SVG raster density, independent of terminal placement size. */
export const SVG_PIXELS_PER_CELL = 24

export type MermaidBlock = { code: string; meta: MdCodeBlockMeta }

/** Collect only closed Mermaid fences; other fenced blocks remain opaque. */
export function replaceMermaid(source: string, replace: (block: MermaidBlock) => string): string {
  if (!source.includes("mermaid")) return source
  const fences =
    /<(pre|code|script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|(?![\s\S]))|<!--[\s\S]*?(?:-->|(?![\s\S]))|^ {0,3}(`{3,}|~{3,})([^\n]*)\r?$|(`+)(?!`)[\s\S]*?(?<!`)\4(?!`)/gim
  let out = ""
  let cursor = 0
  let open: RegExpExecArray | null
  while ((open = fences.exec(source))) {
    // Raw HTML and comments are opaque, just like non-Mermaid fenced blocks.
    if (!open[2]) continue
    const ticks = open[2]
    const start = source.indexOf("\n", fences.lastIndex)
    if (start === -1) break
    const close = new RegExp(`^ {0,3}${ticks[0]}{${ticks.length},}[ \\t]*\\r?$`, "gm")
    close.lastIndex = start + 1
    const end = close.exec(source)
    if (!end) break
    const stop = end.index + end[0].length
    const meta = parseCodeInfoString(open[3]!.trim())
    if (meta?.language === "mermaid") {
      out += source.slice(cursor, open.index)
      out += replace({ code: source.slice(start + 1, end.index).replace(/\r?\n$/, ""), meta })
      cursor = stop
    }
    fences.lastIndex = stop
  }
  return out + source.slice(cursor)
}

/** True when `s` looks like markdown we should render — contains MD
 *  markers and isn't already ANSI-styled. Mirrors rekal's `Formatter.markdown`
 *  skip test so we avoid double-rendering pre-styled strings. */
export function isMarkdown(s: string): boolean {
  return MD_RE.test(s) && !hasAnsi(s) && !JSON_RE.test(s)
}
