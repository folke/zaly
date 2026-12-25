import type { VimContext, VimRange } from "../types.ts"

type Span = { start: number; end: number }
type Kind = "quote" | "bracket"

function pairs(value: string, kind: Kind, first: number, last: number): Span[] {
  const result: Span[] = []
  const delimiters =
    kind === "quote"
      ? [
          ['"', '"'],
          ["'", "'"],
          ["`", "`"],
        ]
      : [
          ["(", ")"],
          ["[", "]"],
          ["{", "}"],
        ]
  for (const [open, close] of delimiters) {
    const stack: number[] = []
    for (let at = first; at < last; at++) {
      const character = value[at]
      if (character === "\\") {
        at++
        continue
      }
      if (character === open && (open !== close || !stack.length)) stack.push(at)
      else if (character === close && stack.length)
        result.push({ end: at + 1, start: stack.pop()! })
    }
  }
  return result
}

/** Combined quote/bracket objects: prefer a covering pair, otherwise the next pair. */
export function combinedObject(ctx: VimContext, kind: Kind, around: boolean): VimRange | undefined {
  const buffer = ctx.buf
  const selection = ctx.mode === "visual" && !ctx.linewise ? buffer.selection : undefined
  const selected =
    selection && Math.abs(selection.head - selection.anchor) > buffer.after(ctx.offset) - ctx.offset
  let reference: Span = selected
    ? {
        end: Math.max(selection.head, selection.anchor),
        start: Math.min(selection.head, selection.anchor),
      }
    : { end: ctx.offset, start: ctx.offset }
  const inner = (span: Span): Span => ({
    end: span.end - Number(!around),
    start: span.start + Number(!around),
  })
  const same = (a: Span, b: Span) => a.start === b.start && a.end === b.end
  const covers = (span: Span, target: Span) =>
    span.start <= target.start && target.end <= span.end && target.start < span.end
  const start = (line: number) => buffer.offsetAt({ column: 0, line })
  const end = (line: number) => (line + 1 < buffer.lines.length ? start(line + 1) : buffer.length)
  const choose = (candidates: Span[], repeated: boolean): Span | undefined => {
    const valid = candidates.filter(
      (span) =>
        !(repeated && same(span, reference)) &&
        !(!repeated && selected && same(inner(span), reference))
    )
    return (
      valid
        .filter((span) => covers(span, reference))
        .toSorted((a, b) => a.end - a.start - (b.end - b.start))[0] ??
      valid.filter((span) => span.start >= reference.end).toSorted((a, b) => a.start - b.start)[0]
    )
  }
  let found: Span | undefined
  for (let n = 0; n < ctx.count; n++) {
    const firstLine = buffer.positionAt(reference.start).line
    const lastLine = buffer.positionAt(Math.max(reference.start, reference.end - 1)).line
    // Search the current reference lines first, then its 50-line neighborhood.
    found =
      choose(pairs(buffer.text, kind, start(firstLine), end(lastLine)), n > 0) ??
      choose(
        pairs(
          buffer.text,
          kind,
          start(Math.max(0, firstLine - 50)),
          end(Math.min(buffer.lines.length - 1, lastLine + 50))
        ),
        n > 0
      )
    if (!found) return
    reference = found
  }
  if (!found) return
  const range = inner(found)
  if (ctx.mode === "visual" && range.start === range.end) return
  return { end: buffer.positionAt(range.end), start: buffer.positionAt(range.start) }
}
