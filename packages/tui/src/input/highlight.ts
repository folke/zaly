import type { StyleBuilder } from "../style/builder.ts"

import { RESET } from "../style/ansi.ts"

/** Apply an overlay after inner SGR changes while retaining unrelated syntax attributes. */
export function highlightText(text: string, style: StyleBuilder): string {
  const sample = style("\0")
  const open = sample.slice(0, sample.indexOf("\0"))
  if (!open) return text
  return open + text.replace(/\x1b\[[\d;:]*m/g, (escape) => escape + open) + RESET
}
