import type { OffsetContext, OffsetRange, TextObject } from "./adapters.ts"

import { before, after, kind, lineRange } from "../positions.ts"
import { object } from "./adapters.ts"

function wordObject(ctx: OffsetContext, around: boolean, big = false): OffsetRange | undefined {
  const value = ctx.buf.text
  if (!value.length) return { end: 0, start: 0 }
  const selection = ctx.buf.selection
  if (
    ctx.mode === "visual" &&
    !ctx.linewise &&
    selection &&
    Math.abs(selection.head - selection.anchor) > ctx.buf.after(ctx.cursor) - ctx.cursor
  ) {
    const backward = selection.anchor > selection.head
    const adjacent = backward ? ctx.buf.before(ctx.cursor) : ctx.buf.after(ctx.cursor)
    let position =
      kind(value, adjacent, big) === kind(value, ctx.cursor, big) ? ctx.cursor : adjacent
    if (!backward) {
      const range = wordObject({ ...ctx, cursor: position, mode: "operator" }, around, big)
      return range ? { end: range.end, start: selection.anchor } : undefined
    }
    let start = position
    for (let n = 0; n < ctx.count; n++) {
      if (n) position = ctx.buf.before(start)
      const type = kind(value, position, big)
      start = position
      while (
        start > 0 &&
        value[ctx.buf.before(start)] !== "\n" &&
        kind(value, ctx.buf.before(start), big) === type
      )
        start = ctx.buf.before(start)
      if (around) {
        if (type === 0) {
          position = ctx.buf.before(start)
          const previous = kind(value, position, big)
          start = position
          while (start > 0 && kind(value, ctx.buf.before(start), big) === previous)
            start = ctx.buf.before(start)
        }
        while (start > 0 && /[ \t]/.test(value[start - 1])) start--
      }
    }
    return { end: selection.anchor, start }
  }
  let start = Math.min(ctx.cursor, before(value, value.length))
  const type = kind(value, start, big)
  while (
    start > 0 &&
    value[before(value, start)] !== "\n" &&
    kind(value, before(value, start), big) === type
  )
    start = before(value, start)
  let end = after(value, ctx.cursor)
  while (end < value.length && value[end] !== "\n" && kind(value, end, big) === type)
    end = after(value, end)
  const remaining = around && type === 0 ? ctx.count : ctx.count - 1
  for (let i = 0; i < remaining && end < value.length; i++) {
    if (around) {
      while (end < value.length && !kind(value, end, big)) end = after(value, end)
    } else if (value[end] === "\n" && value[end - 1] !== "\n") end++
    const next = kind(value, end, big)
    if (value[end] === "\n") end++
    else
      while (end < value.length && value[end] !== "\n" && kind(value, end, big) === next)
        end = after(value, end)
  }
  if (around && type === 0) return { end, start }
  if (around) {
    const previous = end
    while (end < value.length && /[ \t]/.test(value[end])) end++
    if (end === previous) while (start > 0 && /[ \t]/.test(value[start - 1])) start--
  }
  const line = lineRange(value, start)
  const first = line.start + (value.slice(line.start).match(/^[ \t]*/)?.[0].length ?? 0)
  const linewise = end > start && ctx.buf.positionAt(end).column === 0 && start <= first
  return linewise ? { end, linewise: true, start: line.start } : { end, start }
}

function delimited(open: string, close: string, around: boolean): TextObject {
  return (ctx) => {
    const value = ctx.buf.text
    const pairs: { start: number; end: number }[] = []
    const quotes: number[] = []
    const stack: number[] = []
    const line = lineRange(value, ctx.cursor)
    const first = open === close ? line.start : 0
    const last = open === close ? line.end : value.length
    for (let i = first; i < last; i++) {
      if (value[i] === "\\") {
        i++
        continue
      }
      if (open === close && value[i] === open) quotes.push(i)
      if (value[i] === open && (open !== close || !stack.length)) stack.push(i)
      else if (value[i] === close && stack.length) pairs.push({ end: i + 1, start: stack.pop()! })
    }
    if (open === close) {
      const selection = ctx.buf.selection
      if (
        around &&
        ctx.mode === "visual" &&
        !ctx.linewise &&
        selection &&
        selection.anchor > selection.head &&
        selection.anchor - selection.head > ctx.buf.after(ctx.cursor) - ctx.cursor
      ) {
        const pair =
          pairs.find((p) => p.start <= ctx.cursor && ctx.cursor < p.end) ??
          pairs.findLast((p) => p.end <= ctx.cursor)
        if (pair) {
          let start = pair.start
          if (!/[ \t]/.test(value[pair.end] ?? ""))
            while (start > line.start && /[ \t]/.test(value[start - 1])) start--
          return { end: selection.anchor, start }
        }
      }
      if (
        ctx.mode === "visual" &&
        !ctx.linewise &&
        selection &&
        selection.anchor < selection.head &&
        selection.head - selection.anchor > ctx.buf.after(ctx.cursor) - ctx.cursor
      ) {
        const current = pairs.find((pair) => pair.start <= ctx.cursor && ctx.cursor < pair.end)
        if (!around && current && selection.head <= current.end - 1)
          return { end: current.end, start: Math.min(selection.anchor, current.start) }
        const next = pairs.find((pair) => pair.start >= selection.head)
        if (next) {
          let end = next.end - Number(!around)
          if (around) while (end < line.end && /[ \t]/.test(value[end])) end++
          return { end, start: selection.anchor }
        }
        return { end: selection.head, start: selection.anchor }
      }
      const on = quotes.indexOf(ctx.cursor)
      const next = quotes.findIndex((at) => at > ctx.cursor)
      const index = on !== -1 ? on - (on % 2) : Math.max(0, next - 1)
      if (next === -1 && on === -1) return
      let start = quotes.at(index)
      let end = quotes.at(index + 1)
      if (start === undefined || end === undefined) return
      end++
      if (!around && ctx.count === 1) return { end: end - 1, start: start + 1 }
      if (around) {
        const previous = end
        while (end < line.end && /[ \t]/.test(value[end])) end++
        if (end === previous) while (start > line.start && /[ \t]/.test(value[start - 1])) start--
      }
      return { end, start }
    }
    const selection = ctx.mode === "visual" && !ctx.linewise ? ctx.buf.selection : undefined
    const low = selection ? Math.min(selection.anchor, selection.head) : ctx.cursor
    const high = selection ? Math.max(selection.anchor, selection.head) : ctx.buf.after(ctx.cursor)
    const enclosing = pairs
      .filter((pair) => pair.start <= low && low < pair.end)
      .toSorted((a, b) => a.end - a.start - (b.end - b.start))
    let index = ctx.count - 1
    let pair = enclosing.at(index)
    if (!enclosing.length) {
      const forward = pairs.filter((p) => p.start >= low).toSorted((a, b) => a.start - b.start)
      pair = forward.at(0)
      for (let n = 1; n < ctx.count && pair; n++) {
        const parent: OffsetRange = pair
        pair = forward.find((p) => p.start > parent.start && p.end < parent.end)
      }
    }
    while (pair) {
      if (around) return pair
      let start = pair.start + 1
      if (value[start] === "\n") start++
      let end = pair.end - 1
      const closingLine = value.lastIndexOf("\n", end - 1) + 1
      if (closingLine > start && /^[ \t]*$/.test(value.slice(closingLine, end))) {
        if (ctx.mode !== "visual" && ctx.buf.positionAt(start).column === 0) {
          ctx.column = 0
          return { end: closingLine, linewise: true, start }
        }
        end = closingLine - Number(ctx.mode !== "visual")
      }
      end = Math.max(start, end)
      if (ctx.mode === "visual" && start === pair.end - 1) return
      if (selection && start >= low && end <= high && end - start > ctx.buf.after(start) - start) {
        pair = enclosing.at(++index)
        continue
      }
      return { end, start }
    }
  }
}
export const textObjects: Record<string, TextObject> = {
  aroundBigWord: (ctx) => wordObject(ctx, true, true),
  aroundWord: (ctx) => wordObject(ctx, true),
  innerBigWord: (ctx) => wordObject(ctx, false, true),
  innerWord: (ctx) => wordObject(ctx, false),
}
for (const [name, open, close] of [
  ["Parens", "(", ")"],
  ["Brackets", "[", "]"],
  ["Braces", "{", "}"],
  ["Angles", "<", ">"],
  ["DoubleQuotes", '"', '"'],
  ["SingleQuotes", "'", "'"],
  ["Backticks", "`", "`"],
]) {
  textObjects[`inner${name}`] = delimited(open, close, false)
  textObjects[`around${name}`] = delimited(open, close, true)
}

export const innerWord = object(textObjects.innerWord)
