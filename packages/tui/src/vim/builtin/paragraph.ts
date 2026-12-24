import type { VimContext, VimMotionResult, VimRange } from "../types.ts"

// Neovim --clean 'paragraphs' and 'sections' defaults. Braces are not paragraph boundaries.
const macros = new Set("IPLPPPQPP TPHPLIPpLpItpplpipbpSHNHH HUnhsh".match(/../g))
export const paragraphMacro = (line: string) =>
  line.startsWith("\f") || (line.startsWith(".") && macros.has(line.slice(1, 3).padEnd(2)))

export function paragraphMotion(ctx: VimContext, direction: 1 | -1): VimMotionResult | undefined {
  const lines = ctx.buf.text.split("\n")
  let row = ctx.cursor.line
  for (let n = 0; n < ctx.count; n++) {
    let text = false
    for (let first = true; ; first = false) {
      if (lines[row] !== "") text = true
      if (!first && text && (lines[row] === "" || paragraphMacro(lines[row]))) break
      const next = row + direction
      if (next < 0 || next >= lines.length) {
        if (n + 1 < ctx.count) return
        break
      }
      row = next
    }
  }
  const start = ctx.buf.offsetAt({ column: 0, line: row })
  if (direction === 1 && row === lines.length - 1 && lines[row].length) {
    return { inclusive: true, position: ctx.buf.positionAt(ctx.buf.before(ctx.buf.length)) }
  }
  return { position: ctx.buf.positionAt(start) }
}

type Group = { first: number; last: number; blank: boolean }

export function paragraphObject(ctx: VimContext, around: boolean): VimRange | undefined {
  const lines = ctx.buf.text.split("\n")
  const groups: Group[] = []
  for (const [row, line] of lines.entries()) {
    const blank = /^[ \t]*$/.test(line)
    const previous = groups.at(-1)
    if (!previous || previous.blank !== blank || (!blank && paragraphMacro(line)))
      groups.push({ blank, first: row, last: row })
    else previous.last = row
  }
  const indexAt = (row: number) => groups.findIndex((g) => g.first <= row && row <= g.last)
  const current = indexAt(ctx.cursor.line)
  const selection = ctx.buf.selection
  const backward = !!selection && selection.anchor > selection.head
  const anchor = selection
    ? ctx.buf.positionAt(backward ? ctx.buf.before(selection.anchor) : selection.anchor).line
    : ctx.cursor.line
  const extending =
    ctx.mode === "visual" &&
    (anchor !== ctx.cursor.line || (ctx.linewise && groups[current].first === ctx.cursor.line))
  let first: number
  let last: number
  if (extending) {
    const direction = backward ? -1 : 1
    let row = ctx.cursor.line
    for (let n = 0; n < ctx.count; n++) {
      const next = row + direction
      if (next < 0 || next >= lines.length) break
      let index = indexAt(next)
      const group = groups[index]
      row = backward ? group.first : group.last
      if (around) {
        index += direction
        const adjacent = groups.at(index)
        if (index >= 0 && adjacent && adjacent.blank !== group.blank)
          row = backward ? adjacent.first : adjacent.last
      }
    }
    first = Math.min(row, anchor)
    last = Math.max(row, anchor)
  } else {
    let end = current
    const white = groups[current].blank
    if (!around) {
      end += ctx.count - 1
      if (end >= groups.length) return
    } else {
      if (white) end++
      for (let n = 0; n < ctx.count; n++) {
        if (end >= groups.length) return
        const trailing = groups.at(end + 1)
        if (trailing?.blank && (!white || n + 1 < ctx.count)) end++
        if (n + 1 < ctx.count) end++
      }
    }
    let start = current
    if (around && !white && start > 0 && !groups[end].blank && groups.at(start - 1)?.blank) start--
    first = groups[start].first
    last = groups[end].last
  }
  ctx.column = 0
  if (extending && !ctx.linewise && selection) {
    const row = backward ? first : last
    const at = ctx.buf.offsetAt({ column: 0, line: row })
    return {
      end: ctx.buf.positionAt(backward ? selection.anchor : ctx.buf.after(at)),
      start: ctx.buf.positionAt(backward ? at : selection.anchor),
    }
  }
  return {
    end:
      last + 1 < lines.length
        ? ctx.buf.positionAt(ctx.buf.offsetAt({ column: 0, line: last + 1 }))
        : ctx.buf.positionAt(ctx.buf.length),
    finalEmpty: last === lines.length - 1 && ctx.buf.text.endsWith("\n"),
    linewise: extending ? ctx.linewise : true,
    start: ctx.buf.positionAt(ctx.buf.offsetAt({ column: 0, line: first })),
  }
}
