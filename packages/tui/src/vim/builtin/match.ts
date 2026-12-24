import type { VimContext, VimResult } from "../types.ts"

const pairs: Partial<Record<string, { other: string; forward: boolean }>> = {
  "(": { forward: true, other: ")" },
  ")": { forward: false, other: "(" },
  "[": { forward: true, other: "]" },
  "]": { forward: false, other: "[" },
  "{": { forward: true, other: "}" },
  "}": { forward: false, other: "{" },
}

/** Plaintext matching follows clean Neovim's Matchit mapping, not syntax-aware matching. */
export function matchPercent(ctx: VimContext): VimResult {
  const buffer = ctx.buf
  const value = buffer.text
  if (ctx.explicitCount) {
    if (ctx.count > 100) return
    const line = Math.max(0, Math.ceil((buffer.lines.length * ctx.count) / 100) - 1)
    const target = ctx.view.logicalMotion(ctx.offset, line - ctx.cursor.line, ctx.column)
    return { column: target.column, inclusive: false, position: buffer.positionAt(target.position) }
  }
  let at = ctx.offset
  while (at < value.length && value[at] !== "\n" && !pairs[value[at]!]) at = buffer.after(at)
  const open = value[at]
  const pair = open && pairs[open]
  const failed = (): VimResult => {
    if (!ctx.operator) return
    if (value[ctx.offset] === "\n")
      return { range: { end: buffer.positionAt(buffer.after(ctx.offset)), start: ctx.cursor } }
    return { inclusive: true, position: ctx.cursor }
  }
  if (!pair) return failed()
  let depth = 1
  while (pair.forward ? at < buffer.length : at > 0) {
    at = pair.forward ? buffer.after(at) : buffer.before(at)
    if (value[at] === open) depth++
    else if (value[at] === pair.other && !--depth)
      return { inclusive: true, position: buffer.positionAt(at) }
  }
  return failed()
}
