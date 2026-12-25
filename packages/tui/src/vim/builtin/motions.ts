import type { VimContext, VimMotionResult } from "../types.ts"
import type { Motion, OffsetContext } from "./adapters.ts"

import { before, after, kind, emptyLine, lineRange, cursorColumn } from "../positions.ts"
import { motion } from "./adapters.ts"
import { change, yank } from "./operators.ts"

function word(
  ctx: OffsetContext,
  direction: "forward" | "back" | "end",
  big = false,
  includeCurrent = false
) {
  const value = ctx.buf.text
  let pos = ctx.cursor
  for (let n = 0; n < ctx.count; n++) {
    const previous = pos
    if (direction === "forward") {
      const type = kind(value, pos, big)
      while (pos < value.length && kind(value, pos, big) === type) {
        pos = after(value, pos)
        if (emptyLine(value, pos)) break
      }
      while (pos < value.length && !kind(value, pos, big) && !emptyLine(value, pos))
        pos = after(value, pos)
      // A final w/W in an operator must not consume the line break after its last word.
      const end = value.indexOf("\n", previous)
      if (
        ctx.operator &&
        n === ctx.count - 1 &&
        value[previous] !== "\n" &&
        end !== -1 &&
        pos > end
      )
        pos = end
    } else if (direction === "back") {
      pos = before(value, pos)
      while (pos > 0 && !kind(value, pos, big) && !emptyLine(value, pos)) pos = before(value, pos)
      if (!emptyLine(value, pos)) {
        const type = kind(value, pos, big)
        while (pos > 0 && kind(value, before(value, pos), big) === type) pos = before(value, pos)
      }
    } else {
      if (!includeCurrent || n > 0) pos = after(value, pos)
      while (pos < value.length && !kind(value, pos, big)) pos = after(value, pos)
      const type = kind(value, pos, big)
      while (
        pos < value.length &&
        after(value, pos) < value.length &&
        kind(value, after(value, pos), big) === type
      )
        pos = after(value, pos)
      pos = Math.min(pos, before(value, value.length))
    }
    if (pos === previous) break
  }
  return { inclusive: direction === "end", position: pos }
}

export function previousWordEnd(ctx: VimContext, big = false): VimMotionResult | undefined {
  const value = ctx.buf.text
  let position = ctx.offset
  search: for (let n = 0; n < ctx.count; n++) {
    if (!position) {
      if (ctx.operator) {
        ctx.buf.cursor = position
        ctx.api.cancel(ctx.view)
        return
      }
      break
    }
    const type = kind(value, position, big)
    position = ctx.buf.before(position)
    if (type)
      while (kind(value, position, big) === type) {
        if (!position) break search
        position = ctx.buf.before(position)
      }
    while (!kind(value, position, big) && !emptyLine(value, position)) {
      if (!position) break search
      position = ctx.buf.before(position)
    }
  }
  return { inclusive: true, position: ctx.buf.positionAt(position) }
}

export function lineBoundary(
  ctx: VimContext,
  step: "next" | "previous" | "first" | "last"
): VimMotionResult | undefined {
  const current = ctx.cursor.line
  let delta = ctx.count - 1
  if (step === "next") delta = ctx.count
  else if (step === "previous") delta = -ctx.count
  const row = Math.max(0, Math.min(ctx.buf.lines.length - 1, current + delta))
  if (step !== "last" && delta !== 0 && row === current) return
  const start = ctx.buf.offsetAt({ column: 0, line: row })
  const newline = ctx.buf.text.indexOf("\n", start)
  const end = newline === -1 ? ctx.buf.length : newline
  const text = ctx.buf.text.slice(start, end)
  if (step === "last") {
    const length = text.replace(/[ \t]+$/, "").length
    return {
      inclusive: true,
      position: ctx.buf.positionAt(length ? ctx.buf.before(start + length) : start),
    }
  }
  const indent = text.match(/^[ \t]*/)?.[0].length ?? 0
  const position = ctx.buf.positionAt(start + indent)
  if (ctx.operator === yank && row < current) ctx.column = indent
  return { linewise: true, position }
}

function vertical(ctx: OffsetContext, delta: -1 | 1) {
  const target = ctx.view.logicalMotion(ctx.cursor, delta * ctx.count, cursorColumn(ctx))
  const row = ctx.buf.positionAt(ctx.cursor).line + delta * ctx.count
  if (ctx.replaying && (row < 0 || row >= ctx.buf.lines.length)) {
    ctx.api.cancel(ctx.view)
    ctx.api.move(ctx.view, ctx.buf.positionAt(target.position))
  }
  return { ...target, linewise: true }
}
export const motions: Record<string, Motion> = {
  bigWordBack: (ctx) => word(ctx, "back", true),
  bigWordEnd: (ctx) => word(ctx, "end", true),
  bigWordForward: (ctx) =>
    word(
      ctx,
      ctx.operator === change && kind(ctx.buf.text, ctx.cursor) ? "end" : "forward",
      true,
      ctx.operator === change
    ),
  down: (ctx) => vertical(ctx, 1),
  firstLine: (ctx) => ({
    linewise: true,
    position: lineRange(ctx.buf.text, 0, ctx.count - 1).end * Number(ctx.count > 1),
  }),
  firstNonblank(ctx) {
    const start = lineRange(ctx.buf.text, ctx.cursor).start
    return { position: start + (ctx.buf.text.slice(start).match(/^[ \t]*/)?.[0].length ?? 0) }
  },
  lastLine(ctx) {
    return {
      linewise: true,
      position: ctx.explicitCount
        ? lineRange(ctx.buf.text, 0, ctx.count - 1).end * Number(ctx.count > 1)
        : ctx.buf.text.lastIndexOf("\n", Math.max(0, ctx.buf.text.length - 2)) + 1,
    }
  },
  left(ctx) {
    let position = ctx.cursor
    const start = lineRange(ctx.buf.text, position).start
    for (let i = 0; i < ctx.count && position > start; i++) position = ctx.buf.before(position)
    return { position }
  },
  lineEnd(ctx) {
    const line = Math.min(
      ctx.buf.lines.length - 1,
      ctx.buf.positionAt(ctx.cursor).line + ctx.count - 1
    )
    const start = ctx.buf.offsetAt({ column: 0, line })
    const newline = ctx.buf.text.indexOf("\n", start)
    const end = newline === -1 ? ctx.buf.length : newline
    return {
      inclusive: true,
      position: end > start && ctx.mode !== "insert" ? ctx.buf.before(end) : end,
    }
  },
  lineStart: (ctx) => ({ position: lineRange(ctx.buf.text, ctx.cursor).start }),
  right(ctx) {
    let position = ctx.cursor
    const end = ctx.buf.text.indexOf("\n", position)
    const last = end === -1 ? ctx.buf.text.length : end
    for (let i = 0; i < ctx.count && position < last; i++) position = ctx.buf.after(position)
    return { position }
  },
  screenDown: (ctx) => ctx.view.visualMotion(ctx.cursor, ctx.count, ctx.column),
  screenUp: (ctx) => ctx.view.visualMotion(ctx.cursor, -ctx.count, ctx.column),
  up: (ctx) => vertical(ctx, -1),
  wordBack: (ctx) => word(ctx, "back"),
  wordEnd: (ctx) => word(ctx, "end"),
  wordForward: (ctx) =>
    word(
      ctx,
      ctx.operator === change && kind(ctx.buf.text, ctx.cursor) ? "end" : "forward",
      false,
      ctx.operator === change
    ),
}

export const nextWord = motion(motions.wordForward)
