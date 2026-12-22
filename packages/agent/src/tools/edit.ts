import type { ToolContext } from "@zaly/ai"
import type { EOL } from "@zaly/shared/text"
import type { Static } from "typebox"
import type { FileMeta } from "./read.ts"

import { AiError, defineTool, Type } from "@zaly/ai"
import { normPath } from "@zaly/shared"
import { countLines, countNewlines, detectEol, normalizeEol } from "@zaly/shared/text"
import { readFile, stat, writeFile } from "node:fs/promises"

export type EditTool = typeof editTool
export type EditToolMeta = FileMeta & {
  /** Added lines */
  adds?: number
  /** Deleted lines */
  dels?: number
  /** File content before any edit was applied. */
  original: string
} & (
    | {
        /** Full post-edit content, including legacy session snapshots. */
        content: string
        patch?: never
      }
    | {
        /** Single-file, zero-context unified patch against the exact original content. */
        patch: string
        content?: never
      }
  )

function editSpec() {
  const multi = Type.Optional(
    Type.Boolean({
      description: "Replace all non-overlapping matches. Defaults to false (require one match).",
    })
  )

  return Type.Union([
    Type.Object(
      {
        multi,
        newText: Type.String({ description: "Literal replacement text." }),
        oldText: Type.String({ description: "Exact text to find." }),
      },
      { additionalProperties: false }
    ),
    Type.Object(
      {
        flags: Type.Optional(
          Type.String({
            description:
              "Optional JavaScript regex flags: i, m, s, u, or v. Use multi instead of g.",
          })
        ),
        multi,
        pattern: Type.String({
          description:
            "JavaScript regex source without slash delimiters, matched against the file as-is. Must match non-empty text.",
        }),
        replacement: Type.String({
          description: "Replacement text. Supports $$, $&, $1–$99, and $<name>.",
        }),
      },
      { additionalProperties: false }
    ),
  ])
}

type EditSpec = Static<ReturnType<typeof editSpec>>
type Match = { start: number; end: number; newText: string; editIndex: number }
type ChangedRange = { offset: number; limit: number }
type EditResult = {
  ok: true
  path: string
  bytes: number
  lines: number
  edits: number
  matchCounts?: number[]
  changedRanges?: ChangedRange[]
  omittedRanges?: number
}

const MAX_CHANGED_RANGES = 20

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const editTool = defineTool({
  name: "edit",
  desc:
    "Apply exact-text or JavaScript regex replacements to a file. All matches are resolved " +
    "against the original content and must not overlap. Each edit must match once unless " +
    "it sets multi: true. If any edit is invalid or fails to match, nothing is written. " +
    "Batches with regex or multi edits return match counts in edit order and up to 20 changed line ranges " +
    "in the updated file, using 1-based offset and limit for targeted reads.",
  params: () =>
    // oxlint-disable-next-line sort-keys -- semantic param order
    Type.Object({
      path: Type.String({ description: "Path to the file. Absolute or cwd-relative." }),
      edits: Type.Array(editSpec(), { description: "Edits to apply together.", minItems: 1 }),
    }),

  async preflight(args, ctx: ToolContext) {
    const path = normPath(ctx.cwd, args.path)
    await ctx.permissions?.write(path)
    await ctx.permissions?.read(path)
  },

  async call(args, ctx: ToolContext): Promise<{ result: EditResult; meta: EditToolMeta }> {
    const path = normPath(ctx.cwd, args.path)
    const original = await readFile(path, "utf8").catch((error: unknown) => {
      throw new AiError({
        cause: error,
        code: "FILE_NOT_FOUND",
        message: `cannot edit ${path}: file not found`,
      })
    })

    const reportRanges = args.edits.some((edit) => "pattern" in edit || edit.multi === true)
    const { matchCounts, ranges, updated } = applyEdits(original, args.edits, path, reportRanges)
    const lines = countLines(updated)
    const report = reportRanges
      ? { matchCounts, ...rangeReport(original === updated ? [] : ranges, lines) }
      : {}
    const { formatPatch, structuredPatch } = await import("diff")
    const diff = structuredPatch("original", "modified", original, updated, undefined, undefined, {
      context: 0,
    })
    let adds = 0
    let dels = 0
    for (const hunk of diff.hunks) {
      for (const line of hunk.lines) {
        if (line.startsWith("+")) adds++
        else if (line.startsWith("-")) dels++
      }
    }
    const patch = formatPatch(diff)
    const snapshot = patch.length < updated.length ? { patch } : { content: updated }
    ctx.signal?.throwIfAborted()
    await writeFile(path, updated, "utf8")
    const fstat = await stat(path)
    const meta: EditToolMeta = {
      ...snapshot,
      adds,
      dels,
      kind: "edit",
      mtime: fstat.mtimeMs,
      original,
      path,
    }

    return {
      meta,
      result: {
        ...report,
        bytes: Buffer.byteLength(updated, "utf8"),
        edits: args.edits.length,
        lines,
        ok: true,
        path,
      },
    }
  },
})

function applyEdits(
  original: string,
  edits: readonly EditSpec[],
  path: string,
  reportRanges: boolean
) {
  const eol = detectEol({ path, text: original })
  const matches: Match[] = []
  const matchCounts: number[] = []
  for (const [editIndex, edit] of edits.entries()) {
    const before = matches.length
    if ("pattern" in edit) {
      matchPattern(original, edit, matches, { editIndex, eol, path })
    } else {
      const oldText = normalizeEol(edit.oldText, { eol })
      if (oldText === "") {
        throw new AiError({
          code: "EMPTY_OLD_TEXT",
          data: { editIndex },
          message: `edit #${editIndex}: oldText is empty (use \`write\` to create or fully replace a file)`,
        })
      }
      const start = original.indexOf(oldText)
      if (start === -1) throw notFound("oldText", path, editIndex, oldText)
      if (!edit.multi && original.includes(oldText, start + 1)) {
        let occurrences = 1
        for (
          let next = original.indexOf(oldText, start + 1);
          next !== -1;
          next = original.indexOf(oldText, next + 1)
        )
          occurrences++
        throw notUnique("oldText", path, editIndex, occurrences)
      }
      const newText = normalizeEol(edit.newText, { eol })
      for (let next = start; next !== -1; next = original.indexOf(oldText, next + oldText.length)) {
        matches.push({ editIndex, end: next + oldText.length, newText, start: next })
        if (!edit.multi) break
      }
    }
    matchCounts.push(matches.length - before)
  }

  matches.sort((a, b) => a.start - b.start)
  const out: string[] = []
  const ranges: ChangedRange[] = []
  let line = 1
  let cursor = 0
  for (const [i, match] of matches.entries()) {
    if (match.start < cursor) {
      throw new AiError({
        code: "OVERLAP",
        data: { a: matches[i - 1], b: match },
        message: `edits overlap in ${path}. Combine overlapping changes into a single edit.`,
      })
    }
    const prefix = original.slice(cursor, match.start)
    out.push(prefix, match.newText)
    if (reportRanges) {
      line += countNewlines(prefix)
      const addedLines = countNewlines(match.newText)
      const oldText = original.slice(match.start, match.end)
      if (oldText !== match.newText) {
        const endsAtLineBoundary = match.newText.endsWith("\n") && oldText.endsWith("\n")
        const limit = Math.max(1, addedLines + Number(!endsAtLineBoundary))
        ranges.push({ limit, offset: line })
      }
      line += addedLines
    }
    cursor = match.end
  }
  out.push(original.slice(cursor))
  return { matchCounts, ranges, updated: out.join("") }
}

function matchPattern(
  original: string,
  edit: Extract<EditSpec, { pattern: string }>,
  matches: Match[],
  { editIndex, eol, path }: { editIndex: number; eol: EOL; path: string }
) {
  const flags = edit.flags ?? ""
  if (!/^[imsuv]*$/.test(flags)) {
    throw new AiError({
      code: "INVALID_PATTERN_FLAGS",
      data: { editIndex },
      message: `edit #${editIndex}: supported flags are i, m, s, u and v; use multi instead of g`,
    })
  }
  let regex: RegExp
  try {
    regex = new RegExp(edit.pattern, `${flags}g`)
  } catch (error) {
    throw new AiError({
      cause: error,
      code: "INVALID_PATTERN",
      data: { editIndex },
      message: `edit #${editIndex}: invalid JavaScript regex or flags`,
    })
  }

  let first: RegExpMatchArray | undefined
  let occurrences = 0
  const add = (match: RegExpMatchArray) => {
    const start = match.index!
    matches.push({
      editIndex,
      end: start + match[0].length,
      newText: normalizeEol(expandReplacement(edit.replacement, match), { eol }),
      start,
    })
  }
  for (const match of original.matchAll(regex)) {
    if (!match[0].length) {
      throw new AiError({
        code: "EMPTY_PATTERN_MATCH",
        data: { editIndex },
        message: `edit #${editIndex}: pattern matched empty text; match the text to replace`,
      })
    }
    occurrences++
    if (edit.multi) add(match)
    else first ??= match
  }
  if (!occurrences) throw notFound("pattern", path, editIndex, edit.pattern)
  if (!edit.multi && occurrences > 1) throw notUnique("pattern", path, editIndex, occurrences)
  if (first) add(first)
}

function expandReplacement(replacement: string, match: RegExpMatchArray): string {
  return replacement.replace(/\$(\$|&|\d{1,2}|<[^>]*>)/g, (token, ref: string) => {
    if (ref === "$") return "$"
    if (ref === "&") return match[0]
    if (ref.startsWith("<")) return match.groups ? (match.groups[ref.slice(1, -1)] ?? "") : token
    const index = Number(ref)
    if (index > 0 && index < match.length) return match[index] ?? ""
    const first = Number(ref[0])
    if (ref.length === 2 && first > 0 && first < match.length) return (match[first] ?? "") + ref[1]
    return token
  })
}

function notFound(kind: "oldText" | "pattern", path: string, editIndex: number, text: string) {
  return new AiError({
    code: "NOT_FOUND",
    data: { editIndex, path, snippet: preview(text) },
    message: `edit #${editIndex}: ${kind} not found in ${path}`,
  })
}

function notUnique(
  kind: "oldText" | "pattern",
  path: string,
  editIndex: number,
  occurrences: number
) {
  const hint =
    kind === "pattern"
      ? "Narrow the pattern or set multi: true."
      : "Add surrounding context to make it unique, or set multi: true."
  return new AiError({
    code: "NOT_UNIQUE",
    data: { editIndex, occurrences, path },
    message: `edit #${editIndex}: ${kind} matches multiple locations in ${path}. ${hint}`,
  })
}

function rangeReport(
  ranges: ChangedRange[],
  lines: number
): Pick<EditResult, "changedRanges" | "omittedRanges"> {
  const merged: ChangedRange[] = []
  if (lines > 0) {
    for (const range of ranges) {
      // A deletion at EOF points to the last surviving line, not a phantom line.
      const offset = Math.min(range.offset, lines)
      const end = Math.min(range.offset + range.limit, lines + 1)
      const previous = merged.at(-1)
      if (previous && offset <= previous.offset + previous.limit) {
        previous.limit = Math.max(previous.limit, end - previous.offset)
      } else {
        merged.push({ limit: end - offset, offset })
      }
    }
  }
  return {
    changedRanges: merged.slice(0, MAX_CHANGED_RANGES),
    ...(merged.length > MAX_CHANGED_RANGES
      ? { omittedRanges: merged.length - MAX_CHANGED_RANGES }
      : {}),
  }
}

function preview(text: string): string {
  const trimmed = text.trim().replaceAll(/\s+/g, " ")
  return trimmed.length > 80 ? `${trimmed.slice(0, 79)}…` : trimmed
}
