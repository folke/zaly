export const OBJECT_REPLACEMENT = "\uFFFC"

export type BufferText = { readonly type: "text"; readonly text: string }
export type BufferObject<T = unknown> = {
  readonly type: "object"
  readonly id: number
  readonly data: T
}
export type BufferSegment<T = unknown> = BufferText | BufferObject<T>
export type BufferLine<T = unknown> = readonly BufferSegment<T>[]
export type BufferFragment<T = unknown> = { readonly lines: readonly BufferLine<T>[] }

const texts = new WeakMap<readonly BufferLine[], string>()

/** Canonical immutable lines: no embedded newlines or adjacent/empty text runs. */
export function bufferLines<T>(lines: readonly BufferLine<T>[]): readonly BufferLine<T>[] {
  const result: BufferSegment<T>[][] = [[]]
  for (const [index, line] of lines.entries()) {
    if (index) result.push([])
    for (const part of line) {
      if (part.type === "object") {
        result.at(-1)!.push(Object.freeze({ ...part }))
        continue
      }
      for (const [i, text] of part.text.split("\n").entries()) {
        if (i) result.push([])
        if (!text) continue
        const row = result.at(-1)!
        const previous = row.at(-1)
        if (previous?.type === "text")
          row[row.length - 1] = { text: previous.text + text, type: "text" }
        else row.push({ text, type: "text" })
      }
    }
  }
  return Object.freeze(result.map((line) => Object.freeze(line.map((part) => Object.freeze(part)))))
}

export function textFragment<T = unknown>(text: string): BufferFragment<T> {
  return {
    lines: bufferLines(
      text.split("\n").map((line) => (line ? [{ text: line, type: "text" }] : []))
    ),
  }
}

/** Logical text uses one UTF-16 unit per inline object, independent of its displayed label. */
export function documentText(lines: readonly BufferLine[]): string {
  let value = texts.get(lines)
  if (value === undefined) {
    value = projectText(lines, () => OBJECT_REPLACEMENT)
    texts.set(lines, value)
  }
  return value
}

export function projectText<T>(
  lines: readonly BufferLine<T>[],
  object: (part: BufferObject<T>) => string
): string {
  return lines
    .map((line) => line.map((part) => (part.type === "text" ? part.text : object(part))).join(""))
    .join("\n")
}

export function sameDocument(a: readonly BufferLine[], b: readonly BufferLine[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every(
        (line, i) =>
          line.length === b[i].length &&
          line.every((part, j) => {
            const other = b[i][j]
            return part.type === "text"
              ? other.type === "text" && part.text === other.text
              : other.type === "object" && part.id === other.id && part.data === other.data
          })
      ))
  )
}

export function fragmentLength(fragment: BufferFragment): number {
  return documentText(fragment.lines).length
}

/** Extract logical offsets without reconstructing objects from their textual labels. */
export function sliceFragment<T>(
  lines: readonly BufferLine<T>[],
  start: number,
  end: number
): BufferFragment<T> {
  const result: BufferSegment<T>[][] = [[]]
  let offset = 0
  for (const [index, line] of lines.entries()) {
    if (index) {
      if (start <= offset && offset < end) result.push([])
      offset++
    }
    for (const part of line) {
      const length = part.type === "text" ? part.text.length : 1
      const from = Math.max(start, offset)
      const to = Math.min(end, offset + length)
      if (from < to) {
        result
          .at(-1)!
          .push(
            part.type === "text"
              ? { text: part.text.slice(from - offset, to - offset), type: "text" }
              : part
          )
      }
      offset += length
    }
    if (offset >= end) break
  }
  return { lines: bufferLines(result) }
}

export function joinFragments<T>(...fragments: readonly BufferFragment<T>[]): BufferFragment<T> {
  const lines: BufferSegment<T>[][] = [[]]
  for (const fragment of fragments) {
    for (const [index, line] of fragment.lines.entries()) {
      if (index) lines.push([])
      lines.at(-1)!.push(...line)
    }
  }
  return { lines: bufferLines(lines) }
}
