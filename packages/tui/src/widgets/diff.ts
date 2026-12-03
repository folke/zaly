import type { RenderCtx } from "../core/ctx.ts"
import type { Accessor, Reactive } from "../core/reactive.ts"
import type { Layout, State } from "../core/state.ts"
import type { WrapMode } from "../layout/text.ts"

import { splitAnsi, stringWidth, wrapAnsi } from "@zaly/shared/ansi"
import { applyPatch, diffArrays, parsePatch } from "diff"
import { basename, extname } from "pathe"
// oxlint-disable no-nested-ternary
// oxlint-disable typescript/no-unnecessary-condition
import { Node } from "../core/node.ts"
import { createAsync, memo, unwrap, useContext } from "../core/reactive.ts"
import { RenderContext } from "../core/render.ts"
import { calcLayout, expandTabs } from "../layout/text.ts"
import { codeToAnsi } from "../shiki/shiki.ts"
import { shikiTheme } from "../shiki/theme.ts"

export type DiffState = {
  /** Pre-state file content. Plain string or reactive accessor —
   *  pass a signal to live-update the diff as either side changes. */
  original: Reactive<string>
  /** Optional file path. Drives the default `lang` (extension or
   *  basename — shiki recognises both `.ts` and `Dockerfile`-style
   *  names) and `title` when those aren't set explicitly. */
  path?: Reactive<string>
  /** Language for syntax highlighting (any shiki-bundled name or
   *  alias). Defaults from `path` when set. */
  lang?: string
  /** Lines of surrounding context per hunk. Default: 3. */
  context?: number
  wrap?: WrapMode
} & (
  | {
      /** Full post-state content. Mutually exclusive with `patch`. */
      modified: Reactive<string>
      patch?: never
    }
  | {
      /** Single-file unified patch, applied before highlighting. Empty means unchanged. */
      patch: Reactive<string>
      modified?: never
    }
)

const NO_NEWLINE = String.raw`\ No newline at end of file`

type DiffLine = { text: string; terminated: boolean }

type DiffOpts = {
  original: DiffLine[]
  originalHi: string[]
  modified: DiffLine[]
  modifiedHi: string[]
  context: number
  ctx: RenderCtx
}

/**
 * Show a unified diff between two file contents with syntax-highlighted
 * rows. Added rows carry a green backdrop and `+` prefix; removed rows
 * carry a red backdrop and `-` prefix; context rows show both line
 * numbers with a neutral gutter.
 *
 * Both sides are highlighted as complete files (via shiki) before the
 * diff is assembled, so context around an edit tokenizes the way it
 * would in the actual file — multi-line strings, block comments, etc.
 * don't get truncated by the hunk window.
 */
export class Diff extends Node<DiffState> {
  #input: Accessor<{ original: string; modified: string }>
  #lang: Accessor<string | undefined>
  #highlighted: Accessor<{ original: string; modified: string }>

  constructor(state: DiffState) {
    super({ wrap: "word", ...state })

    this.#input = memo(() => {
      const original = unwrap(this.state.original)
      const patch = unwrap(this.state.patch)
      let modified = unwrap(this.state.modified)
      if ((patch === undefined) === (modified === undefined)) {
        throw new Error("Diff requires exactly one of modified or patch")
      }
      if (patch === "") modified = original
      else if (patch !== undefined) {
        const patches = parsePatch(patch)
        if (patches.length !== 1 || !patches[0].oldFileName || !patches[0].newFileName) {
          throw new Error("Diff requires a single-file unified patch")
        }
        const applied = applyPatch(original, patches[0], { autoConvertLineEndings: false })
        if (applied === false) throw new Error("Diff patch does not apply to the original content")
        modified = applied
      }
      return { modified: this.#norm(modified!), original: this.#norm(original) }
    })

    this.#lang = memo(() => {
      const path = unwrap(this.state.path)
      return this.state.lang ?? (path !== undefined ? langFromPath(path) : undefined)
    })

    const context = useContext(RenderContext)
    this.#highlighted = createAsync(
      async () => {
        const lang = this.#lang()
        const input = this.input
        if (!lang) return input
        const theme = context ? shikiTheme(context.style().theme) : undefined
        const [original, modified] = await Promise.all([
          codeToAnsi(input.original, lang, { theme }),
          codeToAnsi(input.modified, lang, { theme }),
        ])
        return { modified, original }
      },
      {
        initialValue: this.input,
      }
    )
  }

  #norm(s: string): string {
    return s.replaceAll("\r\n", "\n").replaceAll("\r", "")
  }

  get input(): { original: string; modified: string } {
    return this.#input()
  }

  protected async _render(ctx: RenderCtx): Promise<string[]> {
    const highlighted = this.#highlighted()
    const input = this.input
    const layout = this.layout()
    const width = Math.min(ctx.width, layout.width)

    const original = splitLines(input.original)
    const modified = splitLines(input.modified)
    const opts: DiffOpts = {
      context: this.state.context ?? 3,
      ctx: { ...ctx, width },
      modified,
      // Expand display tabs before any cell-based splitting, wrapping, or padding.
      // Keep the original lines unchanged so whitespace-only edits remain visible.
      modifiedHi: splitAnsi(expandTabs(highlighted.modified)).slice(0, modified.length),
      original,
      originalHi: splitAnsi(expandTabs(highlighted.original)).slice(0, original.length),
    }

    this.state.wrap ??= "word"
    return await buildDiffRows(opts)
  }

  override layout(): Layout {
    const input = this.input
    const original = calcLayout(input.original, { wrap: this.state.wrap })
    const modified = calcLayout(input.modified, { wrap: this.state.wrap })
    const numWidth = Math.max(
      1,
      splitLines(input.original).length,
      splitLines(input.modified).length
    ).toString().length
    const markerWidth = [input.original, input.modified].some((s) => s !== "" && !s.endsWith("\n"))
      ? stringWidth(NO_NEWLINE)
      : 0
    const padding = numWidth * 2 + 4 + 4
    return {
      minWidth: Math.max(original.minWidth, modified.minWidth) + padding,
      width: Math.max(original.width, modified.width, markerWidth) + padding,
    }
  }
}

/**
 * Factory for `Diff`. Pass either full `modified` content or a single-file
 * unified `patch`; both render through the same full-file highlighting path.
 *
 * ```ts
 * diff({
 *   original: "function foo() {}\n",
 *   modified: "function foo(x) {}\n",
 *   path: "foo.ts",
 * })
 * ```
 */
export function diff(state: State<DiffState>): Diff {
  return new Diff(state)
}

// ---------- internals ----------

function splitLines(text: string): DiffLine[] {
  if (text === "") return []
  const terminated = text.endsWith("\n")
  const lines = text.split("\n")
  if (terminated) lines.pop()
  return lines.map((line, i) => ({ terminated: i < lines.length - 1 || terminated, text: line }))
}

type DiffRow = { terminated: boolean } & (
  | { type: "context"; origNum: number; newNum: number; content: string }
  | { type: "remove"; origNum: number; content: string }
  | { type: "add"; newNum: number; content: string }
)

async function buildDiffRows(opts: DiffOpts): Promise<string[]> {
  const context = opts.context
  const segments = diffArrays(opts.original, opts.modified, {
    comparator: (a, b) => a.text === b.text && a.terminated === b.terminated,
  })
  const {
    original: origLines,
    modified: modLines,
    originalHi: origHi,
    modifiedHi: modHi,
    ctx,
  } = opts

  // Annotate each line in the diff with its kind + (orig, mod) indices.
  // The flattened list is the row-order the diff would print without
  // any hunking; we compute hunks (with surrounding context) on top.
  interface Annotated {
    kind: "equal" | "remove" | "add"
    origIdx?: number
    modIdx?: number
  }
  const ann: Annotated[] = []
  let oI = 0
  let mI = 0
  for (const seg of segments) {
    if (seg.added) {
      for (const _ of seg.value) ann.push({ kind: "add", modIdx: mI++ })
    } else if (seg.removed) {
      for (const _ of seg.value) ann.push({ kind: "remove", origIdx: oI++ })
    } else {
      for (const _ of seg.value) ann.push({ kind: "equal", modIdx: mI++, origIdx: oI++ })
    }
  }

  // Find hunks: ranges around each non-equal line, expanded by `context`,
  // merged when adjacent ranges touch.
  const ranges: { start: number; end: number }[] = []
  for (let i = 0; i < ann.length; i++) {
    if (ann[i].kind === "equal") continue
    const start = Math.max(0, i - context)
    const end = Math.min(ann.length - 1, i + context)
    const last = ranges.at(-1)
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end)
    else ranges.push({ end, start })
  }
  if (ranges.length === 0) return [] // nothing changed

  // Emit rows for each hunk. (Between hunks we just skip the equal
  // lines — a `…` divider is a future polish.)
  const rows: DiffRow[] = []
  for (const r of ranges) {
    for (let i = r.start; i <= r.end; i++) {
      const a = ann[i]
      if (a.kind === "equal") {
        rows.push({
          content: modHi[a.modIdx!] ?? origHi[a.origIdx!] ?? "",
          newNum: a.modIdx! + 1,
          origNum: a.origIdx! + 1,
          terminated: modLines[a.modIdx!].terminated,
          type: "context",
        })
      } else if (a.kind === "remove") {
        rows.push({
          content: origHi[a.origIdx!] ?? "",
          origNum: a.origIdx! + 1,
          terminated: origLines[a.origIdx!].terminated,
          type: "remove",
        })
      } else {
        rows.push({
          content: modHi[a.modIdx!] ?? "",
          newNum: a.modIdx! + 1,
          terminated: modLines[a.modIdx!].terminated,
          type: "add",
        })
      }
    }
  }

  return renderRows(ctx, rows, origLines.length, modLines.length)
}

function renderRows(
  ctx: RenderCtx,
  rows: DiffRow[],
  origTotal: number,
  modTotal: number
): string[] {
  const numWidth = Math.max(String(origTotal).length, String(modTotal).length, 1)
  const s = ctx.style

  // Two-column gutter: original line number | new line number | space.
  // - Context rows show both numbers.
  // - Remove rows show only the original number; new column blank.
  // - Add rows show only the new number; original column blank.
  // Wrapped continuation lines reuse the row style but emit a blank
  // gutter so the line number isn't repeated per visual row.
  const gutterWidth = numWidth * 2 + 4 // "<orig> <new> "
  const contentWidth = Math.max(0, ctx.width - gutterWidth)
  const blankGutter = " ".repeat(gutterWidth - 2) + s.dim("↪ ")

  const styles = {
    add: "diffAdd",
    context: "diffContext",
    remove: "diffDel",
  } as const

  const out: string[] = []
  for (const r of rows) {
    const origStr = r.type === "add" ? "" : String(r.origNum)
    const newStr = r.type === "remove" ? "" : String(r.newNum)

    const gutterStyle = s[`${styles[r.type]}Num`] ?? ((x: string) => x)
    const gutter = gutterStyle(` ${pad(origStr, numWidth)}  ${pad(newStr, numWidth)} `)

    const prefix = r.type === "add" ? " + " : r.type === "remove" ? " - " : "   "
    const innerWidth = Math.max(0, contentWidth - stringWidth(prefix) - 1)

    // Hard-wrap the content. Char-wrap (vs. word-wrap) keeps code
    // diffs honest — splitting by word boundaries would shift columns
    // mid-line and make alignment confusing.
    const wrapped =
      innerWidth > 0 && stringWidth(r.content) > innerWidth
        ? splitAnsi(wrapAnsi(r.content, innerWidth, { mode: "word" }))
        : [r.content]

    const rowStyle = s.bg(styles[r.type])
    for (let i = 0; i < wrapped.length; i++) {
      const wline = wrapped[i]
      const pw = Math.max(0, innerWidth - stringWidth(wline) + 1)
      const bodyLine = (i === 0 ? prefix : "   ") + wline + " ".repeat(pw)
      const styledBody = rowStyle?.(bodyLine) ?? bodyLine
      out.push((i === 0 ? gutter : gutterStyle(blankGutter)) + styledBody)
    }
    if (!r.terminated) {
      const marker = wrapAnsi(NO_NEWLINE, Math.max(1, contentWidth), { mode: "word" })
      for (const line of splitAnsi(marker)) out.push(" ".repeat(gutterWidth) + s.dim(line))
    }
  }
  return out
}

function pad(s: string, width: number): string {
  return s.length >= width ? s : " ".repeat(width - s.length) + s
}

/** Resolve a file path to a shiki language identifier. Falls back from
 *  extension to basename — shiki natively recognises `dockerfile`,
 *  `makefile`, `cmakelists.txt`, etc. */
function langFromPath(path: string): string | undefined {
  const ext = extname(path).slice(1).toLowerCase()
  if (ext) return ext
  const base = basename(path).toLowerCase()
  return base || undefined
}
