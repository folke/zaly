import type { TextBuffer } from "../buffer.ts"
import type { VimContext, VimMotionResult, VimOperator, VimRange } from "./types.ts"
import type { Vim } from "./vim.ts"

import { graphemes } from "../buffer.ts"
import { joinFragments, textFragment } from "../document.ts"
import { matchPercent } from "./match.ts"
import { paragraphMotion, paragraphObject } from "./paragraph.ts"
import { sentenceMotion, sentenceObject } from "./sentence.ts"

type OffsetRange = { start: number; end: number; linewise?: boolean; finalEmpty?: boolean }
type OffsetContext = Omit<VimContext, "cursor"> & { cursor: number }
type Motion = (ctx: OffsetContext) => Omit<VimMotionResult, "position"> & { position: number }
type TextObject = (ctx: OffsetContext) => OffsetRange | undefined
type Operator = (
  range: OffsetRange,
  ctx: OffsetContext
) => { mode?: "normal" | "insert" | "visual"; cursor?: number } | void

export function before(value: string, offset: number): number {
  return graphemes.segment(value).containing(offset - 1)?.index ?? 0
}

export function after(value: string, offset: number): number {
  const part = graphemes.segment(value).containing(offset)
  return part ? part.index + part.segment.length : value.length
}

/** Complete logical lines, excluding a phantom line after a terminal newline. */
export function lineRange(value: string, cursor: number, count = 1): OffsetRange {
  const start = value.slice(0, cursor).lastIndexOf("\n") + 1
  let end = start
  for (let i = 0; i < count; i++) {
    const next = value.indexOf("\n", end)
    end = next === -1 ? value.length : next + 1
    if (end === value.length) break
  }
  return { end, linewise: true, start }
}

function lineColumn(buffer: TextBuffer, offset: number, column: number): number {
  const { start, end } = lineRange(buffer.text, offset)
  const last = end - Number(end > start && buffer.text[end - 1] === "\n")
  return buffer.snap(Math.min(start + column, last))
}

export function normalPosition(source: string | TextBuffer, cursor: number): number {
  const value = typeof source === "string" ? source : source.text
  const pos = Math.max(0, Math.min(value.length, cursor))
  const start = value.slice(0, pos).lastIndexOf("\n") + 1
  if (pos <= start || (pos !== value.length && value[pos] !== "\n")) return pos
  return typeof source === "string" ? before(value, pos) : source.before(pos)
}

function kind(value: string, offset: number, big = false): number {
  const part = graphemes.segment(value).containing(offset)?.segment ?? ""
  if (!part || /^\s+$/.test(part)) return 0
  return big || /^[\p{L}\p{N}\p{M}_]+$/u.test(part) ? 1 : 2
}

function emptyLine(value: string, offset: number): boolean {
  return value[offset] === "\n" && (offset === 0 || value[offset - 1] === "\n")
}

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

function previousWordEnd(ctx: VimContext, big = false): VimMotionResult | undefined {
  const value = ctx.buf.text
  let position = ctx.offset
  search: for (let n = 0; n < ctx.count; n++) {
    if (!position) {
      if (ctx.operator) {
        ctx.buf.cursor = position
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

function lineBoundary(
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
  return { ...ctx.view.logicalMotion(ctx.cursor, delta * ctx.count, ctx.column), linewise: true }
}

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
      if (open === close && value[i] === "\\") {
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
    const enclosing = pairs
      .filter((pair) => pair.start <= ctx.cursor && ctx.cursor < pair.end)
      .toSorted((a, b) => a.end - a.start - (b.end - b.start))
    let pair = enclosing.at(ctx.count - 1)
    if (!enclosing.length) {
      const forward = pairs
        .filter((p) => p.start >= ctx.cursor)
        .toSorted((a, b) => a.start - b.start)
      const outer = forward.at(0)
      if (outer) {
        pair = outer
        for (let n = 1; n < ctx.count && pair; n++) {
          const parent: OffsetRange = pair
          pair = forward.find((p) => p.start > parent.start && p.end < parent.end)
        }
      }
    }
    if (pair) return { end: pair.end - Number(!around), start: pair.start + Number(!around) }
  }
}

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

const motions: Record<string, Motion> = {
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
    return { inclusive: true, position: end > start ? ctx.buf.before(end) : start }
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

const textObjects: Record<string, TextObject> = {
  aroundBigWord: (ctx) => wordObject(ctx, true, true),
  aroundWord: (ctx) => wordObject(ctx, true),
  innerBigWord: (ctx) => wordObject(ctx, false, true),
  innerWord: (ctx) => wordObject(ctx, false),
}
for (const [name, open, close] of [
  ["Parens", "(", ")"],
  ["Brackets", "[", "]"],
  ["Braces", "{", "}"],
  ["DoubleQuotes", '"', '"'],
  ["SingleQuotes", "'", "'"],
  ["Backticks", "`", "`"],
]) {
  textObjects[`inner${name}`] = delimited(open, close, false)
  textObjects[`around${name}`] = delimited(open, close, true)
}

function context(ctx: VimContext): OffsetContext {
  return { ...ctx, cursor: ctx.offset }
}
function publicRange(buf: TextBuffer, value: OffsetRange): VimRange {
  return {
    end: buf.positionAt(value.end),
    finalEmpty: value.finalEmpty,
    linewise: value.linewise,
    start: buf.positionAt(value.start),
  }
}
function motion(fn: Motion): (ctx: VimContext) => VimMotionResult {
  return (ctx) => {
    const result = fn(context(ctx))
    return { ...result, position: ctx.buf.positionAt(result.position) }
  }
}
function object(fn: TextObject): (ctx: VimContext) => { range: VimRange } | undefined {
  return (ctx) => {
    const result = fn(context(ctx))
    if (result) return { range: publicRange(ctx.buf, result) }
  }
}
function operator(fn: Operator): VimOperator {
  return (value, ctx) => {
    const result = fn(
      {
        end: ctx.buf.offsetAt(value.end),
        finalEmpty: value.finalEmpty,
        linewise: value.linewise,
        start: ctx.buf.offsetAt(value.start),
      },
      context(ctx)
    )
    if (result)
      return {
        mode: result.mode,
        position:
          result.cursor === undefined
            ? undefined
            : ctx.buf.positionAt(Math.min(ctx.buf.length, result.cursor)),
      }
  }
}
export const change = operator(operators.change)
export const deleteText = operator(operators.delete)
const yankOperator = operator(operators.yank)
export const yank: VimOperator = (range, ctx) => {
  const result = yankOperator(range, ctx)
  ctx.view.highlight(range, { duration: 200 })
  return result
}
export const nextWord = motion(motions.wordForward)
export const innerWord = object(textObjects.innerWord)

/** Built-ins use exactly the same function/result mapping API as user mappings. */
export function registerDefaults(vim: Vim): void {
  const movement = ["n", "v", "o"] as const
  for (const [keys, name] of Object.entries({
    " ": "right",
    $: "lineEnd",
    "0": "lineStart",
    "<backspace>": "left",
    "<down>": "down",
    "<left>": "left",
    "<right>": "right",
    "<up>": "up",
    B: "bigWordBack",
    E: "bigWordEnd",
    G: "lastLine",
    W: "bigWordForward",
    "^": "firstNonblank",
    b: "wordBack",
    e: "wordEnd",
    gg: "firstLine",
    gj: "screenDown",
    gk: "screenUp",
    h: "left",
    j: "down",
    k: "up",
    l: "right",
    w: "wordForward",
  }))
    vim.map(keys, name === "wordForward" ? nextWord : motion(motions[name]), { mode: movement })
  vim.map("ge", (ctx) => previousWordEnd(ctx), { mode: movement })
  vim.map("gE", (ctx) => previousWordEnd(ctx, true), { mode: movement })
  for (const [keys, step] of [
    ["+", "next"],
    ["-", "previous"],
    ["_", "first"],
    ["g_", "last"],
  ] as const)
    vim.map(keys, (ctx) => lineBoundary(ctx, step), { mode: movement })
  vim.map(
    "|",
    (ctx) => {
      const target = ctx.view.logicalMotion(ctx.offset, 0, ctx.count - 1)
      return { ...target, position: ctx.buf.positionAt(target.position) }
    },
    { mode: movement }
  )
  vim.map("{", (ctx) => paragraphMotion(ctx, -1), { mode: movement })
  vim.map("}", (ctx) => paragraphMotion(ctx, 1), { mode: movement })
  for (const [keys, around] of [
    ["ip", false],
    ["ap", true],
  ] as const) {
    vim.map(
      keys,
      (ctx) => {
        const range = paragraphObject(ctx, around)
        return range ? { range } : undefined
      },
      { mode: ["v", "o"] }
    )
  }
  for (const keys of ["f", "F", "t", "T"] as const)
    vim.map(keys, () => ({ find: keys }), { mode: movement })
  vim.map(";", () => ({ find: "next" }), { mode: movement })
  vim.map(",", () => ({ find: "previous" }), { mode: movement })
  vim.map("r", () => ({ replace: "character" }), { mode: ["n", "v"] })
  for (const [keys, op, desc] of [
    ["c", change, "Change"],
    ["d", deleteText, "Delete"],
    ["y", yank, "Yank"],
  ] as const)
    vim.map(keys, () => ({ operator: op }), { desc, mode: movement })
  for (const [key, name] of [
    ["w", "Word"],
    ["W", "BigWord"],
    ["(", "Parens"],
    [")", "Parens"],
    ["b", "Parens"],
    ["[", "Brackets"],
    ["]", "Brackets"],
    ["{", "Braces"],
    ["}", "Braces"],
    ["B", "Braces"],
    ['"', "DoubleQuotes"],
    ["'", "SingleQuotes"],
    ["`", "Backticks"],
  ])
    for (const [prefix, kindName] of [
      ["i", "inner"],
      ["a", "around"],
    ])
      vim.map(
        prefix + key,
        kindName + name === "innerWord" ? innerWord : object(textObjects[kindName + name]),
        { mode: ["v", "o"] }
      )
  vim.map("i", () => ({ mode: "insert" }))
  vim.map("a", (ctx) => ({
    mode: "insert",
    position: ctx.buf.positionAt(ctx.buf.after(ctx.offset)),
  }))
  vim.map("I", (ctx) => {
    const start = lineRange(ctx.buf.text, ctx.offset).start
    return {
      mode: "insert",
      position: ctx.buf.positionAt(
        start + (ctx.buf.text.slice(start).match(/^[ \t]*/)?.[0].length ?? 0)
      ),
    }
  })
  vim.map("A", (ctx) => {
    const end = lineRange(ctx.buf.text, ctx.offset).end
    return {
      mode: "insert",
      position: ctx.buf.positionAt(
        end > ctx.offset && ctx.buf.text[end - 1] === "\n" ? end - 1 : end
      ),
    }
  })
  for (const keys of ["o", "O"]) {
    vim.map(
      keys,
      (ctx) => {
        const line = lineRange(ctx.buf.text, ctx.offset)
        const indent = ctx.buf.text.slice(line.start).match(/^[ \t]*/)?.[0] ?? ""
        const below = keys === "o"
        const at = below
          ? line.end - Number(line.end > line.start && ctx.buf.text[line.end - 1] === "\n")
          : line.start
        return {
          insert: {
            position: ctx.buf.positionAt(at),
            text: below ? `\n${indent}` : `${indent}\n`,
          },
          mode: "insert",
          position: { column: indent.length, line: ctx.cursor.line + Number(below) },
        }
      },
      { desc: keys === "o" ? "Open below" : "Open above" }
    )
  }
  for (const [keys, mapping, desc] of [
    ["D", "d$", "Delete to end of line"],
    ["C", "c$", "Change to end of line"],
    ["X", "dh", "Delete backward"],
    ["s", "cl", "Substitute characters"],
    ["S", "cc", "Substitute lines"],
    ["Y", "y$", "Yank to end of line"],
  ])
    vim.map(keys, mapping, { desc })
  vim.map("(", (ctx) => sentenceMotion(ctx, -1), { mode: movement })
  vim.map(")", (ctx) => sentenceMotion(ctx, 1), { mode: movement })
  for (const [key, around] of [
    ["is", false],
    ["as", true],
  ] as const)
    vim.map(key, (ctx) => ({ range: sentenceObject(ctx, around) }), { mode: ["v", "o"] })
  vim.map("%", matchPercent, { mode: movement })
  vim.map("gv", () => ({ visual: "restore" }), { mode: ["n", "v"] })
  for (const key of ["o", "O"]) vim.map(key, () => ({ visual: "swap" }), { mode: "v" })
  vim.map("v", () => ({ mode: "visual" }), { mode: ["n", "v"] })
  vim.map("V", () => ({ linewise: true, mode: "visual" }), { mode: ["n", "v"] })
  vim.map("u", (ctx) => {
    for (let i = 0; i < ctx.count; i++) ctx.buf.undo()
    return { mode: "normal" }
  })
  vim.map("<ctrl-r>", (ctx) => {
    for (let i = 0; i < ctx.count; i++) ctx.buf.redo()
    return { mode: "normal" }
  })
  vim.map("p", () => ({ put: "after" }), { mode: ["n", "v"] })
  vim.map("P", () => ({ put: "before" }), { mode: ["n", "v"] })
  vim.map("x", () => ({ operator: deleteText }), { mode: "v" })
  for (const keys of ["zo", "zO"]) {
    vim.map(
      keys,
      (ctx) => {
        const pastes = ctx.buf.objects.flatMap(({ offset, object: { data } }) => {
          if (
            (keys === "zo" && offset !== ctx.offset) ||
            !data ||
            typeof data !== "object" ||
            !("type" in data) ||
            data.type !== "paste" ||
            !("text" in data) ||
            typeof data.text !== "string"
          )
            return []
          return [{ offset, text: data.text }]
        })
        if (!pastes.length) return
        let cursor = ctx.offset
        ctx.buf.transaction(() => {
          for (const { offset, text } of pastes.toReversed()) {
            ctx.buf.setRange(offset, offset + 1, text)
            if (offset < ctx.offset) cursor += text.length - 1
          }
          ctx.buf.cursor = cursor
        })
        return { mode: "normal", position: ctx.buf.positionAt(cursor) }
      },
      { desc: keys === "zo" ? "Expand pasted text" : "Expand all pasted text" }
    )
  }
  vim.map("x", "dl")
  vim.map(".", () => ({ repeat: "change" }))
  vim.map("<esc>", () => ({ mode: "normal" }), { mode: ["i", "v", "o"] })
  vim.map("<ctrl-[>", "<esc>", { mode: ["i", "v", "o"] })
}
