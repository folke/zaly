import type { VimContext, VimOperator, VimResult } from "../types.ts"

import { rememberRedo } from "../editing/history.ts"

/** Comment leaders from Neovim's clean 'comments' setting. Closing leaders stay intact. */
function comment(line: string, spaces: boolean): { end: number; open: boolean } {
  const leader = line.match(/^[ \t]*(?:\/\/|\/\*|\*\/|\*|XCOMM|%|(?:>[ \t]*)+|#(?=[ \t]|$))/)
  const close = line.lastIndexOf("*/")
  const open = line.lastIndexOf("/*")
  const active =
    line.includes("//") ||
    open > close ||
    (!!leader && !leader[0].trimStart().startsWith("*/") && close === -1)
  if (!leader || leader[0].trimStart().startsWith("*/")) return { end: 0, open: active }
  let end = spaces ? leader[0].length : leader[0].trimEnd().length
  if (spaces) end += line.slice(end).match(/^[ \t]*/)![0].length
  return { end, open: active }
}

function joining(spaces: boolean): VimOperator {
  return (range, ctx) => {
    const buffer = ctx.buf
    const before = buffer.cursor
    const first = range.start.line
    let last =
      ctx.mode === "visual"
        ? Math.max(ctx.anchor?.line ?? first, ctx.cursor.line)
        : range.end.line -
          Number(range.end.column === 0 && range.end.line > first && !range.finalEmpty)
    if (ctx.mode === "visual") last = Math.max(last, first + 1)
    if (last >= buffer.lines.length) return { position: range.start }
    const start = buffer.offsetAt({ column: 0, line: first })
    const edits: { start: number; end: number; text: string }[] = []
    let size = 0
    let cursor = start
    let previous = ""
    let previousComment = false
    for (let row = first; row <= last; row++) {
      const at = buffer.offsetAt({ column: 0, line: row })
      const end = buffer.text.indexOf("\n", at)
      const line = buffer.text.slice(at, end === -1 ? buffer.length : end)
      const leader = comment(line, spaces)
      let skip = row > first && previousComment ? leader.end : 0
      if (row > first && spaces) skip += line.slice(skip).match(/^[ \t]*/)![0].length
      const text = line.slice(skip)
      let separator = ""
      if (
        row > first &&
        spaces &&
        text.length &&
        !text.startsWith(")") &&
        size &&
        !previous.endsWith("\t")
      ) {
        if (!previous.endsWith(" ")) separator = " "
        const lastCharacter = previous.endsWith(" ") ? previous.at(-2) : previous.at(-1)
        if (ctx.vim.opt.joinSpaces && lastCharacter && ".!?".includes(lastCharacter))
          separator += " "
      }
      if (row > first) {
        cursor = start + size
        edits.push({ end: at + skip, start: at - 1, text: separator })
      }
      size += separator.length + text.length
      previous = text
      previousComment = leader.open
    }
    for (const edit of edits.toReversed()) buffer.setRange(edit.start, edit.end, edit.text)
    if (edits.length) rememberRedo(buffer, before)
    return { position: buffer.positionAt(cursor), record: true }
  }
}

export const joinLines = joining(true)
export const joinRaw = joining(false)

function lines(ctx: VimContext): VimResult {
  if (ctx.cursor.line === ctx.buf.lines.length - 1 && ctx.count <= 2) return
  const last = Math.min(ctx.buf.lines.length - 1, ctx.cursor.line + Math.max(2, ctx.count) - 1)
  const end = ctx.buf.offsetAt({ column: 0, line: last })
  const newline = ctx.buf.text.indexOf("\n", end)
  return {
    range: {
      end: ctx.buf.positionAt(newline === -1 ? ctx.buf.length : newline + 1),
      finalEmpty: last === ctx.buf.lines.length - 1 && ctx.buf.text.endsWith("\n"),
      linewise: true,
      start: { column: 0, line: ctx.cursor.line },
    },
  }
}

export function join(ctx: VimContext, spaces = true): void {
  ctx.api.operator(ctx.view, spaces ? joinLines : joinRaw, lines)
}
