import type { VimContext } from "./types.ts"

import { graphemes } from "../buffer.ts"

/** A semantic recipe: counts/selection extent and payload, never keystrokes or buffer offsets. */
export type ReplacementChange = {
  kind: "replace"
  character: string
  target:
    | { kind: "characters"; count: number }
    | { kind: "visual"; linewise: boolean; rows: number; columns: number }
}

/** Shared by the views of one Vim instance; extended as more edit kinds become repeatable. */
export type VimChanges = { last?: ReplacementChange }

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
    const first = buffer.positionAt(start).line
    const last = ctx.linewise
      ? Math.max(ctx.cursor.line, buffer.positionAt(visualAnchor ?? start).line)
      : buffer.positionAt(buffer.before(end)).line
    const rows = last - first + 1
    const from = rows === 1 ? start : buffer.offsetAt({ column: 0, line: last })
    const to = end > from && buffer.text[end - 1] === "\n" ? end - 1 : end
    target = {
      columns: ctx.linewise ? 0 : [...graphemes.segment(buffer.text.slice(from, to))].length,
      kind: "visual",
      linewise: ctx.linewise,
      rows,
    }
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
