import type { Layout } from "../core/state.ts"
import type { StyleBuilder } from "../style/builder.ts"

import { clamp } from "@zaly/shared"
import {
  hasAnsi,
  sliceAnsi,
  splitAnsi,
  stringWidth,
  stripAnsi,
  truncateAnsi,
  wrapAnsi,
} from "@zaly/shared/ansi"
import { ansiBg, styleAnsi } from "../style/ansi.ts"

export type WrapMode = "word" | "char" | "none"

const ELLIPSIS = "…"
const TAB_WIDTH = 4

export function formatText(
  text: string,
  opts: {
    wrap?: WrapMode
    width: number
    style?: StyleBuilder
    /** When wrapping, preserve the indentation of the original text. */
    indent?: boolean
    /** When wrapping ANSI-styled text, pad wrapped fragments to `width`
     *  using the background color active at the fragment's last cell.
     *  Natural lines that already fit are left unchanged. */
    wrapBg?: boolean
  }
): string[] {
  const mode = opts.wrap ?? "word"
  const lines = splitAnsi(expandTabs(text))
  const ret: string[] = []
  if (mode === "none") ret.push(...lines)
  else {
    for (const line of lines) {
      const sw = stringWidth(line)

      // Fast path for short lines that don't need wrapping
      if (sw <= opts.width) {
        ret.push(line)
        continue
      }

      const stripped = stripAnsi(line)

      // Long line that ends in (ansi) whitespace, so just strip
      if (stringWidth(stripped.trimEnd()) <= opts.width) {
        ret.push(sliceAnsi(line, 0, opts.width))
        continue
      }

      const indentWidth = opts.indent ? stringWidth(stripped.match(/^\s*/)?.[0] ?? "") : 0
      const indent = indentWidth > 0 ? sliceAnsi(line, 0, indentWidth) : ""
      const bare = indent ? sliceAnsi(line, indentWidth) : line
      const wrapped = splitAnsi(wrapAnsi(bare, opts.width - indentWidth, { mode }))

      // * strip single leading space from wrapped lines after the first
      // * preserve indentation when enabled
      // * pad wrapped lines with bg color if padding is enabled and the line is short
      for (let r = 0; r < wrapped.length; r++) {
        let row = wrapped[r]
        if (r > 0) {
          if (stripAnsi(row).startsWith(" ")) row = sliceAnsi(row, 1)
          if (r < wrapped.length - 1 && stripAnsi(row) === "") continue
        }
        if (indent) row = `${indent}${row}`
        if (opts.wrapBg) {
          const rowWidth = stringWidth(row)
          const bg = rowWidth > 0 ? ansiBg(row, rowWidth - 1) : undefined
          if (bg && rowWidth < opts.width) {
            row = `${row}${styleAnsi(" ".repeat(opts.width - rowWidth), { bg })}`
          }
        }
        ret.push(row)
      }
    }
  }
  return ret.map((line) => (opts.style ? opts.style(line) : line))
}

export function expandTabs(s: string, tabSize = TAB_WIDTH): string {
  if (!s.includes("\t")) return s
  const plain = hasAnsi(s) ? stripAnsi(s) : s
  const spaces: string[] = []
  let col = 0

  for (const ch of plain) {
    if (ch === "\t") {
      const n = tabSize - (col % tabSize)
      spaces.push(" ".repeat(n))
      col += n
    } else if (ch === "\n" || ch === "\r") {
      col = 0
    } else {
      col += stringWidth(ch)
    }
  }

  let i = 0
  return s.replaceAll("\t", () => spaces[i++] ?? " ".repeat(tabSize))
}

export function formatLines(
  text: string | string[],
  opts: {
    numbered?: boolean
    numberOffset?: number
    maxLineLength?: number
    offset?: number
    /** Positive selects the head; negative selects the tail after applying offset. */
    limit?: number
    more?: false | ((more: number, msg: string) => string)
    style?: StyleBuilder
  } = {}
): string[] {
  const lines = typeof text === "string" ? splitAnsi(text) : text
  const tail = (opts.limit ?? 0) < 0
  let offset = clamp(opts.offset ?? 0, 0, Math.max(0, lines.length - 1))
  const limit = clamp(Math.abs(opts.limit ?? lines.length), 1, lines.length - offset)
  if (tail) offset = lines.length - limit
  const ellipsis = opts.style?.(ELLIPSIS) ?? ELLIPSIS
  let slice = lines.slice(offset, offset + limit).map((line) => {
    line = expandTabs(line)
    return opts.maxLineLength ? truncateAnsi(line, opts.maxLineLength, ellipsis) : line
  })

  const numberOffset = opts.numberOffset ?? offset + 1
  const gutterWidth = String(numberOffset + slice.length - 1).length + 2

  if (opts.numbered) {
    slice = slice.map((line, i) => {
      const n = numberOffset + i
      const lineo = `${String(n).padStart(gutterWidth - 2)} │`
      return `${opts.style?.(lineo) ?? lineo} ${line}`
    })
  }

  if (slice.length < lines.length && opts.more !== false) {
    const moreN = lines.length - slice.length
    let more = `+${moreN} more line${moreN > 1 ? "s" : ""}`
    more = opts.more?.(moreN, more) ?? more
    if (opts.numbered) {
      const moreGutter = `${"…".padStart(gutterWidth - 2)} │`
      more = `${opts.style?.(moreGutter) ?? moreGutter} ${opts.style?.(more) ?? more}`
    } else more = opts.style?.(more) ?? more
    if (tail) slice.unshift(more)
    else slice.push(more)
  }

  return slice
}

function maxContent(text: string): number {
  return text.split("\n").reduce((m, line) => Math.max(m, stringWidth(line)), 0)
}

function minContent(text: string, mode: WrapMode): number | undefined {
  switch (mode) {
    case "none": {
      return
    } // can't break, same as max
    case "char": {
      return 1
    } // can break anywhere → 1cell floor
    case "word": {
      // longest unbreakable run
      return text.split(/\s+/).reduce((m, word) => Math.max(m, stringWidth(word)), 0)
    }
    default: {
      mode satisfies never // future modes get caught at type-check time
      return undefined
    }
  }
}

export function calcLayout(text: string, opts: { wrap?: WrapMode } = {}): Layout {
  text = expandTabs(text)
  const width = maxContent(text)
  return {
    minWidth: minContent(text, opts.wrap ?? "word") ?? width,
    width,
  }
}

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
