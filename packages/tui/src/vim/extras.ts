import type { BufferLine } from "../input/document.ts"
import type { VimContext, VimOperator, VimPutTransform } from "./types.ts"
import type { Vim } from "./vim.ts"

import { bufferLines, documentText, fragmentLength, textFragment } from "../input/document.ts"
import { yank } from "./builtin/operators.ts"
import { combinedObject } from "./extras/objects.ts"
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
    const width = ctx.view.shiftWidth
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
        if (ctx.view.shiftRound) {
          const steps = 1 - Number(shift < 0 && amount % width !== 0)
          amount = (Math.floor(amount / width) + shift * steps) * width
        } else amount += shift * width
      }
      amount = Math.max(0, amount)
      const prefix = ctx.view.expandTab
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

const yankInPlace: VimOperator = (range, ctx) => {
  yank(range, ctx)
  return { position: ctx.cursor }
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
  const ac = new AbortController()
  const signal = ac.signal
  // Paste text above or below the current line, optionally indenting / deindenting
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
      vim.map(keys, (ctx) => ctx.api.put(ctx.view, { following, transform }), {
        default: true,
        desc: "Put aligned lines",
        signal,
      })
  }

  // Add blank lines above or below the current line
  vim.map("]<space>", (ctx) => ctx.api.operator(ctx.view, blankBelow, point), {
    default: true,
    desc: "Add blank line below",
    signal,
  })
  vim.map("[<space>", (ctx) => ctx.api.operator(ctx.view, blankAbove, point), {
    default: true,
    desc: "Add blank line above",
    signal,
  })

  // Expand paste markers into their original text
  vim.map("zo", (ctx) => expand(ctx, false), { default: true, desc: "Expand pasted text", signal })
  vim.map("zO", (ctx) => expand(ctx, true), {
    default: true,
    desc: "Expand all pasted text",
    signal,
  })

  // Combined quote/bracket text objects, retaining ordinary Vim inner padding
  for (const [key, kind] of [
    ["q", "quote"],
    ["b", "bracket"],
  ] as const) {
    for (const [prefix, around] of [
      ["i", false],
      ["a", true],
    ] as const) {
      vim.map(
        prefix + key,
        (ctx) => {
          const range = combinedObject(ctx, kind, around)
          if (range && ctx.mode === "visual") ctx.api.select(ctx.view, range)
          return range ? { range } : undefined
        },
        { default: true, mode: ["v", "o"], signal }
      )
    }
  }

  // Preserve the caret when yanking backward, text objects, or Visual selections
  vim.map("y", (ctx) => ctx.api.operator(ctx.view, yankInPlace), {
    default: true,
    desc: "Yank",
    mode: ["n", "v"],
    signal,
  })

  // Add undo break-points for prose
  for (const c of [",", ";", "."]) vim.map(c, `${c}<c-g>u`, { default: true, mode: "i", signal })

  // Better up/down movement for wrapped lines, unless a count is provided
  for (const key of ["j", "<Down>"]) {
    vim.map(key, (ctx) => (ctx.explicitCount ? "j" : "gj"), {
      default: true,
      desc: "Move down",
      mode: ["n", "v"],
      signal,
    })
  }
  for (const key of ["k", "<Up>"]) {
    vim.map(key, (ctx) => (ctx.explicitCount ? "k" : "gk"), {
      default: true,
      desc: "Move up",
      mode: ["n", "v"],
      signal,
    })
  }

  // Move logical lines without reindenting, retaining any Visual selection
  vim.map(
    "<A-j>",
    (ctx) => {
      ctx.api.moveLines(ctx.view, ctx.count)
    },
    { default: true, desc: "Move lines down", mode: ["n", "v"], signal }
  )
  vim.map(
    "<A-k>",
    (ctx) => {
      ctx.api.moveLines(ctx.view, -ctx.count)
    },
    { default: true, desc: "Move lines up", mode: ["n", "v"], signal }
  )

  // Keep visual selection after indenting/unindenting
  vim.map(">", ">gv", { default: true, desc: "Indent and reselect", mode: "v", signal })
  vim.map("<lt>", "<lt>gv", { default: true, desc: "Unindent and reselect", mode: "v", signal })
  return () => ac.abort()
}
