import type { BufferView } from "../edit/view.ts"

// A semantic insertion recorder can distinguish an editing newline from literal paste data.
const newlines = new WeakMap<BufferView, number>()

export function newlineRevision(view: BufferView): number {
  return newlines.get(view) ?? 0
}

export function recordIndentedNewline(view: BufferView): void {
  newlines.set(view, newlineRevision(view) + 1)
}

const autoindents = new WeakMap<
  BufferView,
  { lines: WeakRef<BufferView["buffer"]["lines"]>; start: number; end: number }
>()

/** Remember only an untouched, automatically generated whitespace-only line. */
export function recordAutoIndent(view: BufferView): void {
  const buffer = view.buffer
  const end = buffer.cursor
  const start = buffer.text.lastIndexOf("\n", end - 1) + 1
  const lineEnd = buffer.text.indexOf("\n", end)
  const last = lineEnd === -1 ? buffer.length : lineEnd
  if (end > start && end === last && /^[ \t]+$/.test(buffer.text.slice(start, end)))
    autoindents.set(view, { end, lines: new WeakRef(buffer.lines), start })
  else autoindents.delete(view)
}

/** Discard untouched generated indentation when a modal insertion finishes. */
export function clearAutoIndent(view: BufferView): boolean {
  const indent = autoindents.get(view)
  autoindents.delete(view)
  if (!indent || indent.lines.deref() !== view.buffer.lines || indent.end !== view.buffer.cursor)
    return false
  view.buffer.deleteRange(indent.start, indent.end)
  return true
}
