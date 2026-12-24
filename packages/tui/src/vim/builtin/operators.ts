import type { VimOperator } from "../types.ts"
import type { OffsetRange, OffsetContext, Operator } from "./adapters.ts"

import { joinFragments, textFragment } from "../../input/document.ts"
import { lineRange, lineColumn } from "../positions.ts"
import { operator } from "./adapters.ts"

function captureRange(range: OffsetRange, ctx: OffsetContext): void {
  let fragment = ctx.buf.extract(range.start, range.end)
  if (range.linewise && range.finalEmpty) fragment = joinFragments(fragment, textFragment("\n"))
  ctx.yank({ fragment, linewise: range.linewise ?? false, text: ctx.view.fragmentText(fragment) })
}

const operators: Record<string, Operator> = {
  change(range, ctx) {
    captureRange(range, ctx)
    if (range.linewise) {
      const indent = ctx.buf.text.slice(range.start).match(/^[ \t]*/)?.[0] ?? ""
      const keepNewline =
        range.end < ctx.buf.length ||
        (range.end > range.start && ctx.buf.text.endsWith("\n") && !range.finalEmpty)
      ctx.buf.replaceRange(range.start, range.end, indent + (keepNewline ? "\n" : ""))
      return { cursor: range.start + indent.length, mode: "insert" }
    }
    ctx.buf.deleteRange(range.start, range.end)
    return { mode: "insert" }
  },
  delete(range, ctx) {
    if (range.start === range.end && !range.linewise) return
    const column = ctx.buf.positionAt(ctx.cursor).column
    const first = lineRange(ctx.buf.text, range.start)
    const last = lineRange(ctx.buf.text, range.end)
    const wholeLines =
      !range.linewise &&
      ctx.mode !== "visual" &&
      first.start !== last.start &&
      /^[ \t]*$/.test(ctx.buf.text.slice(first.start, range.start)) &&
      /^[ \t\n]*$/.test(ctx.buf.text.slice(range.end, last.end))
    if (wholeLines)
      range = {
        end: last.end,
        finalEmpty: last.start === ctx.buf.length && ctx.buf.text.endsWith("\n"),
        linewise: true,
        start: first.start,
      }
    captureRange(range, ctx)
    // Deleting the final unterminated line also removes its preceding separator.
    const start =
      range.linewise &&
      range.end === ctx.buf.text.length &&
      range.start > 0 &&
      (!ctx.buf.text.endsWith("\n") || range.finalEmpty)
        ? range.start - 1
        : range.start
    ctx.buf.deleteRange(start, range.end)
    const cursor = Math.min(range.start, ctx.buf.text.length)
    return {
      cursor:
        range.linewise &&
        (ctx.column !== 0 || (cursor === ctx.buf.length && ctx.buf.positionAt(cursor).column > 0))
          ? lineColumn(ctx.buf, Math.max(0, cursor - Number(cursor === ctx.buf.length)), column)
          : cursor,
    }
  },
  select() {
    return { mode: "visual" }
  },
  yank(range, ctx) {
    captureRange(range, ctx)
    return {
      cursor:
        range.linewise && ctx.mode !== "visual"
          ? lineColumn(ctx.buf, range.start, ctx.column ?? ctx.buf.positionAt(ctx.cursor).column)
          : range.start,
    }
  },
}
export const change = operator(operators.change)
export const deleteText = operator(operators.delete)
const yankOperator = operator(operators.yank)
export const yank: VimOperator = (range, ctx) => {
  const result = yankOperator(range, ctx)
  ctx.view.highlight(range, { duration: 200 })
  return result
}
