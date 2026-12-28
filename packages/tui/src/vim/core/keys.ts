import { graphemes } from "../../edit/graphemes.ts"
import { canonical } from "../../input/keys.ts"

/** Convert a canonical binding to Vim's literal representation for unmodified text keys. */
export function vimKey(pattern: string): string {
  if (pattern === "space") return " "
  if (/^shift-[a-z]$/.test(pattern)) return pattern.slice(-1).toUpperCase()
  return pattern
}

/** Parse literal text and angle-bracket key notation. Leader stays symbolic until resolution. */
export function vimKeys(keys: string): string[] {
  const result: string[] = []
  for (let i = 0; i < keys.length;) {
    if (keys[i] === "<") {
      const end = keys.indexOf(">", i)
      if (end === -1) throw new Error(`Unclosed Vim key notation: ${keys}`)
      const name = keys.slice(i + 1, end)
      if (name.toLowerCase() === "leader") result.push("<leader>")
      else {
        result.push(vimKey(canonical(name)))
      }
      i = end + 1
    } else {
      const code = keys.charCodeAt(i)
      // A following non-ASCII mark can combine with ASCII (e.g. e + acute).
      if (
        code >= 0x20 &&
        code <= 0x7e &&
        (i + 1 === keys.length || keys.charCodeAt(i + 1) < 0x80)
      ) {
        result.push(keys[i++])
      } else {
        const point = graphemes.segment(keys.slice(i)).containing(0)!.segment
        result.push(point)
        i += point.length
      }
    }
  }
  if (!result.length) throw new Error("A Vim key sequence cannot be empty")
  return result
}
