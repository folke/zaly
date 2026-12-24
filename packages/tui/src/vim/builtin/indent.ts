import type { VimOperator } from "../types.ts"

import { rememberRedo } from "../editing/history.ts"
import { cursorColumn } from "../positions.ts"

function shift(right: boolean): VimOperator {
  return (range, ctx) => {
    const buffer = ctx.buf
    const before = buffer.cursor
    const first = range.start.line
    const last =
      range.end.line - Number(range.end.column === 0 && range.end.line > first && !range.finalEmpty)
    const tab = ctx.view.tabWidth
    const width = ctx.vim.opt.shiftWidth || tab
    const amount = ctx.mode === "visual" ? ctx.count : 1
    const cursor = buffer.offsetAt({ column: 0, line: first })
    const column = cursorColumn(ctx)
    const edits: { start: number; end: number; text: string }[] = []
    for (let line = first; line <= last; line++) {
      const start = buffer.offsetAt({ column: 0, line })
      const end = buffer.text.indexOf("\n", start)
      const text = buffer.text.slice(start, end === -1 ? buffer.length : end)
      if (!text.length) continue
      const indent = text.match(/^[ \t]*/)![0]
      let columns = 0
      for (const character of indent) columns += character === "\t" ? tab - (columns % tab) : 1
      let next = columns + (right ? 1 : -1) * width * amount
      if (ctx.vim.opt.shiftRound) {
        const steps = amount - Number(!right && columns % width !== 0)
        next = (Math.floor(columns / width) + (right ? steps : -steps)) * width
      }
      next = Math.max(0, next)
      const replacement = ctx.vim.opt.expandTab
        ? " ".repeat(next)
        : "\t".repeat(Math.floor(next / tab)) + " ".repeat(next % tab)
      if (replacement !== indent)
        edits.push({ end: start + indent.length, start, text: replacement })
    }
    for (const edit of edits.toReversed()) buffer.setRange(edit.start, edit.end, edit.text)
    if (edits.length) rememberRedo(buffer, before)
    return {
      position: buffer.positionAt(ctx.view.logicalMotion(cursor, 0, column).position),
      record: true,
    }
  }
}

export const indentRight = shift(true)
export const indentLeft = shift(false)
