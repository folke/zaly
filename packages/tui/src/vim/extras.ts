import type { BufferLine } from "../input/document.ts"
import type { VimContext, VimOperator, VimPutTransform } from "./types.ts"
import type { Vim } from "./vim.ts"

import { bufferLines, documentText, fragmentLength, textFragment } from "../input/document.ts"
import { lineRange } from "./positions.ts"

function columns(indent: string, tab: number): number {
  let width = 0
  for (const character of indent) width += character === "\t" ? tab - (width % tab) : 1
  return width
}

function aligned(shift: -1 | 0 | 1): VimPutTransform {
  return (register, ctx) => {
    const source = register.fragment ?? textFragment(register.text)
    if (!fragmentLength(source)) return { ...register }
    const tab = ctx.view.tabWidth
    const line = lineRange(ctx.buf.text, ctx.offset)
    const indent = ctx.buf.text.slice(line.start).match(/^[ \t]*/)![0]
    const rows = (
      documentText(source.lines).endsWith("\n") ? source.lines.slice(0, -1) : source.lines
    ).map((row) =>
      row.length === 1 && row[0].type === "text" && /^[ \t]*$/.test(row[0].text) ? [] : row
    )
    const leading = rows.length && rows[0].length ? rows[0][0] : undefined
    const first = leading?.type === "text" ? leading.text.match(/^[ \t]*/)![0] : ""
    const difference = columns(indent, tab) - columns(first, tab)
    const width = ctx.vim.opt.shiftWidth || tab
    const lines: BufferLine[] = []
    for (const row of rows) {
      if (!row.length) {
        lines.push(row)
        continue
      }
      const head = row[0]
      const whitespace = head.type === "text" ? head.text.match(/^[ \t]*/)![0] : ""
      let amount = Math.max(0, columns(whitespace, tab) + difference)
      if (shift) {
        if (ctx.vim.opt.shiftRound) {
          const steps = 1 - Number(shift < 0 && amount % width !== 0)
          amount = (Math.floor(amount / width) + shift * steps) * width
        } else amount += shift * width
      }
      amount = Math.max(0, amount)
      const prefix = ctx.vim.opt.expandTab
        ? " ".repeat(amount)
        : "\t".repeat(Math.floor(amount / tab)) + " ".repeat(amount % tab)
      const rest = [...row]
      if (head.type === "text") rest[0] = { text: head.text.slice(whitespace.length), type: "text" }
      rest.unshift({ text: prefix, type: "text" })
      lines.push(rest)
    }
    const fragment = { lines: bufferLines([...lines, []]) }
    return { fragment, linewise: true, text: documentText(fragment.lines) }
  }
}

function blank(below: boolean): VimOperator {
  return (_range, ctx) => {
    const line = lineRange(ctx.buf.text, ctx.offset)
    const at = below ? line.end : line.start
    ctx.buf.setRange(at, at, "\n".repeat(ctx.count))
    return { position: ctx.buf.positionAt(ctx.offset + (below ? 0 : ctx.count)) }
  }
}
const blankBelow = blank(true)
const blankAbove = blank(false)

function point(ctx: VimContext) {
  return { range: { end: ctx.cursor, start: ctx.cursor } }
}

function expand(ctx: VimContext, all: boolean): void {
  const pastes = ctx.buf.objects.flatMap(({ offset, object: { data } }) => {
    if (
      (!all && offset !== ctx.offset) ||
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
  ctx.api.setMode(ctx.view, "normal")
}

/** Optional Zaly conveniences, separate from the clean Vim builtin mappings. */
export function registerExtras(vim: Vim): () => void {
  const cleanups: (() => void)[] = []
  for (const [below, above, shift] of [
    ["]p", "[p", 0],
    [">p", ">P", 1],
    ["<lt>p", "<lt>P", -1],
  ] as const) {
    const transform = aligned(shift)
    for (const [keys, following] of [
      [below, true],
      [above, false],
    ] as const)
      cleanups.push(
        vim.map(keys, (ctx) => ctx.api.put(ctx.view, { following, transform }), {
          desc: "Put aligned lines",
        })
      )
  }
  cleanups.push(
    vim.map("]<space>", (ctx) => ctx.api.operator(ctx.view, blankBelow, point), {
      desc: "Add blank line below",
    })
  )
  cleanups.push(
    vim.map("[<space>", (ctx) => ctx.api.operator(ctx.view, blankAbove, point), {
      desc: "Add blank line above",
    })
  )
  cleanups.push(vim.map("zo", (ctx) => expand(ctx, false), { desc: "Expand pasted text" }))
  cleanups.push(vim.map("zO", (ctx) => expand(ctx, true), { desc: "Expand all pasted text" }))
  // Move logical lines without reindenting, retaining any Visual selection
  for (const [keys, delta] of [
    ["<A-j>", 1],
    ["<A-k>", -1],
  ] as const) {
    cleanups.push(
      vim.map(
        keys,
        (ctx) => {
          ctx.api.moveLines(ctx.view, delta * ctx.count)
        },
        {
          desc: delta > 0 ? "Move lines down" : "Move lines up",
          mode: ["n", "v"],
        }
      )
    )
  }
  return () => {
    for (const cleanup of cleanups.toReversed()) cleanup()
  }
}
