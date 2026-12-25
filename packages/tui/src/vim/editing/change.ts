import type { BufferFragment, BufferSnapshot, TextBuffer } from "../../input/buffer.ts"
import type { BufferView } from "../../input/view.ts"
import type { VimContext, VimMap, VimOperator, VimPutTransform } from "../types.ts"

import { graphemes } from "../../input/buffer.ts"
import { documentText, sliceFragment } from "../../input/document.ts"

/** A semantic recipe: counts/selection extent and payload, never keystrokes or buffer offsets. */
export type ReplacementChange = {
  kind: "replace"
  character: string
  program?: Extract<ChangeTarget, { kind: "visual-program" }>
  target:
    | { kind: "characters"; count: number }
    | { kind: "visual"; linewise: boolean; rows: number; columns: number }
}

type Action = Exclude<VimMap["mapping"], string>
export type VisualExtent = Extract<ReplacementChange["target"], { kind: "visual" }>
export type ChangeTarget =
  | { kind: "lines" }
  | { kind: "mapped"; apply: Action; answers?: string[] }
  | VisualExtent
  | {
      kind: "visual-program"
      extent: VisualExtent
      entry: Action
      answers?: string[]
      steps: { target: ChangeTarget; count: number; explicit: boolean }[]
    }
export type InsertEdit = {
  trimWhitespace?: boolean
  before: number
  remove: number
  fragment: BufferFragment
  cursor: number
}
export type OperatorChange = {
  kind: "operator"
  apply: VimOperator
  target: ChangeTarget
  count: number
  explicit: boolean
  register: string
  insertion?: InsertEdit
}
export type InsertChange = {
  autoindentOnly?: boolean
  kind: "insert"
  explicit?: boolean
  entry?: Action
  answers?: string[]
  separate?: boolean
  above?: boolean
  count: number
  insertion?: InsertEdit
}
export type PutChange = {
  kind: "put"
  following: boolean
  transform?: VimPutTransform
  register: string
  count: number
  visual?: Extract<ChangeTarget, { kind: "visual" | "visual-program" }>
}
export type VimChange = ReplacementChange | OperatorChange | InsertChange | PutChange
/** Semantic changes are shared by views of one Vim instance. */
export type VimChanges = { last?: VimChange }

function units(snapshot: Pick<BufferSnapshot, "lines">) {
  const result: { at: number; end: number; value: unknown; id?: number }[] = []
  let at = 0
  for (const [row, line] of snapshot.lines.entries()) {
    if (row) result.push({ at, end: ++at, value: "\n" })
    for (const part of line) {
      if (part.type === "object") result.push({ at, end: ++at, id: part.id, value: part.data })
      else
        for (const piece of graphemes.segment(part.text)) {
          const end = at + piece.segment.length
          result.push({ at, end, value: piece.segment })
          at = end
        }
    }
  }
  return result
}

export function insertionEdit(
  before: BufferSnapshot,
  after: BufferSnapshot,
  anchor: number,
  boundPrefix = false
): InsertEdit | undefined {
  const a = units(before)
  const b = units(after)
  const same = (i: number, j: number) => a[i].value === b[j].value && a[i].id === b[j].id
  let first = 0
  const prefixLimit = boundPrefix ? anchor : Infinity
  while (first < a.length && first < b.length && a[first].at < prefixLimit && same(first, first))
    first++
  let tail = 0
  while (
    tail < a.length - first &&
    tail < b.length - first &&
    same(a.length - 1 - tail, b.length - 1 - tail)
  )
    tail++
  if (first === a.length && first === b.length) return
  const start = a.at(first)?.at ?? documentText(before.lines).length
  const finish = b.at(b.length - tail)?.at ?? documentText(after.lines).length
  const anchorUnits = a.filter((u) => u.end <= anchor).length
  return {
    before: first - anchorUnits,
    cursor: b.filter((u) => u.end <= after.cursor).length - first,
    fragment: sliceFragment(after.lines, start, finish),
    remove: a.length - first - tail,
  }
}

export function moveUnits(buffer: TextBuffer, from: number, count: number): number {
  for (let n = 0; n < Math.abs(count); n++)
    from = count < 0 ? buffer.before(from) : buffer.after(from)
  return from
}

export function applyInsertion(
  buffer: TextBuffer,
  edit: InsertEdit,
  anchor = buffer.cursor,
  view?: BufferView
): void {
  const start = moveUnits(buffer, anchor, edit.before)
  let end = moveUnits(buffer, start, edit.remove)
  if (edit.trimWhitespace && view?.autoIndent)
    end += buffer.text.slice(end).match(/^[ \t]*/)![0].length
  buffer.replaceFragment(start, end, edit.fragment)
  buffer.cursor = moveUnits(buffer, start, edit.cursor)
}

export function visualExtent(ctx: VimContext, anchor = ctx.offset): VisualExtent | undefined {
  const selection = ctx.buf.selection
  if (!selection) return
  const start = Math.min(selection.anchor, selection.head)
  const end = Math.max(selection.anchor, selection.head)
  const first = ctx.buf.positionAt(start).line
  const last = ctx.linewise
    ? Math.max(ctx.cursor.line, ctx.buf.positionAt(anchor).line)
    : ctx.buf.positionAt(ctx.buf.before(end)).line
  const rows = last - first + 1
  const from = rows === 1 ? start : ctx.buf.offsetAt({ column: 0, line: last })
  const to = end > from && ctx.buf.text[end - 1] === "\n" ? end - 1 : end
  return {
    columns: ctx.linewise ? 0 : [...graphemes.segment(ctx.buf.text.slice(from, to))].length,
    kind: "visual",
    linewise: ctx.linewise,
    rows,
  }
}

export function replaceCharacters(
  ctx: VimContext,
  character: string,
  visualAnchor?: number
): ReplacementChange | undefined {
  const buffer = ctx.buf
  const selection = ctx.mode === "visual" ? buffer.selection : undefined
  const start = selection ? Math.min(selection.anchor, selection.head) : ctx.offset
  let end = selection ? Math.max(selection.anchor, selection.head) : start
  let text = ""
  let cursor = start
  let target: ReplacementChange["target"]
  if (selection) {
    target = visualExtent(ctx, visualAnchor)!
    const replacement = character === "\n" ? "\r" : character
    for (let at = start; at < end; at = buffer.after(at))
      text += buffer.text[at] === "\n" ? "\n" : replacement
    // Like other Visual edits, undo restores the start, not the active endpoint.
    buffer.cursor = start
  } else {
    for (let n = 0; n < ctx.count; n++) {
      if (end === buffer.length || buffer.text[end] === "\n") return
      end = buffer.after(end)
    }
    target = { count: ctx.count, kind: "characters" }
    if (character === "\n") {
      const line = buffer.text.slice(0, start).lastIndexOf("\n") + 1
      const indent = buffer.text.slice(line).match(/^[ \t]*/)?.[0] ?? ""
      text = `\n${indent}`
      cursor = start + text.length - Number(indent.length > 0)
    } else {
      text = character.repeat(ctx.count)
      cursor = start + text.length - character.length
    }
  }
  buffer.transaction(() => {
    buffer.replaceRange(start, end, text)
    buffer.cursor = cursor
  })
  return { character, kind: "replace", target }
}
