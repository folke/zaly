import { _sliceAnsi, _stringWidth, _wrapAnsi } from "#ansi"

/** Optional wrap mode: `"word"` (default) breaks at word boundaries;
 *  `"char"` hard-wraps mid-word. */
export interface WrapOpts {
  mode?: "word" | "char"
}

// ---- ANSI escape categories -------------------------------------------
export const OSC_RE = /\x1b\][\s\S]*?(?:\x1b\\|\x07)/g
export const CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g
export const APC_RE = /\x1b_[\s\S]*?\x1b\\/g
export const RESET = "\x1b[0m"
const KITTY_PLACEHOLDER_CLUSTER = /\u{10eeee}\p{Mark}\p{Mark}/gu
const KITTY_PLACEHOLDER = "\u{10eeee}"
const KITTY_SENTINEL_START = 0xe0_00
const KITTY_SENTINEL_RE = /[\ue000-\uf8ff]/g
const isBun = !!process.versions.bun
const TEXT_ANCHOR_PREFIX = "\x1b]99999;zaly-anchor;"
const TEXT_ANCHOR_RE = /\x1b\]99999;zaly-anchor;(\d+)\x07/g

/** Internal zero-width position marker. Strip before sending text to a terminal. */
export function textAnchor(id: number): string {
  return `${TEXT_ANCHOR_PREFIX}${id}\x07`
}

/** Read position markers as zero-based terminal-cell columns. */
export function textAnchors(s: string): { id: number; column: number }[] {
  if (!s.includes(TEXT_ANCHOR_PREFIX)) return []
  return [...s.matchAll(TEXT_ANCHOR_RE)].map((match) => ({
    column: stringWidth(s.slice(0, match.index)),
    id: Number(match[1]),
  }))
}

/** Remove internal position markers without changing styles or visible text. */
export function stripTextAnchors(s: string): string {
  return s.includes(TEXT_ANCHOR_PREFIX) ? s.replace(TEXT_ANCHOR_RE, "") : s
}

// ---- APC-aware text primitives ----------------------------------------
//
// APC (Application Program Command) escapes — `ESC _ ... ESC \` — are
// side-channel payloads the terminal consumes silently (e.g. the Kitty
// graphics protocol image transmits and placements). They have zero
// visible width and must survive layout operations without being
// truncated. The runtime shims below hand over to the Bun/Node
// primitives with APCs extracted first and re-prepended after.

function extractApc(s: string): { apc: string; rest: string } {
  if (!s.includes("\u001B_")) return { apc: "", rest: s }
  let apc = ""
  const rest = s.replace(APC_RE, (m) => {
    apc += m
    return ""
  })
  return { apc, rest }
}

/** Terminal display width in cells. APC escapes are excluded before
 *  measuring. */
export function stringWidth(s: string): number {
  // Bun's stringWidth doesn't handle all KGP diacritics as width:0,
  // so we mask them out with a single placeholder before measuring.
  if (isBun) s = s.replaceAll(KITTY_PLACEHOLDER_CLUSTER, KITTY_PLACEHOLDER)
  return _stringWidth(extractApc(s).rest)
}

/** Strip terminal control sequences from `s`.
 *
 *  Default: removes all ANSI categories — APC, OSC, and CSI — leaving
 *  plain text suitable for emptiness checks, logging, or any context
 *  where decorative escapes mustn't influence the result.
 *
 *  With `keepStyles: true`: preserves SGR (color/style) sequences while
 *  still removing OSC, APC, and non-SGR CSI (cursor moves, erases,
 *  scroll, mode flips). Use this when displaying *external* output
 *  inside a TUI that wants to render colors but mustn't let the source
 *  control TUI cursor / clipboard / screen state. */
export function stripAnsi(s: string, opts: { keepStyles?: boolean } = {}): string {
  s = s.replaceAll(KITTY_PLACEHOLDER_CLUSTER, " ")
  s = s.replace(APC_RE, "").replace(OSC_RE, "")
  return opts.keepStyles
    ? s.replace(CSI_RE, (match) => (match.endsWith("m") ? match : ""))
    : s.replace(CSI_RE, "")
}

/** Cell-aware substring preserving SGR state. APC escapes are re-
 *  prepended to the slice output so they stay attached to the row. */
export function sliceAnsi(s: string, start: number, end?: number): string {
  if (s.includes(TEXT_ANCHOR_PREFIX)) {
    const anchors = textAnchors(s)
    const clean = stripTextAnchors(s)
    const sliced = sliceAnsi(clean, start, end)
    const { apc, rest } = extractApc(sliced)
    const width = stringWidth(rest)
    // An anchor belongs to the cell following it, never to the slice ending there.
    const included = anchors
      .filter(({ column }) => column >= Math.max(0, start) && (end === undefined || column < end))
      .map(({ id, column }) => ({ at: stringWidth(sliceAnsi(clean, start, column)), id }))
      .filter(({ at }) => at < width)
    if (!included.length) return sliced
    let ret = apc
    let offset = 0
    for (const { id, at } of included) {
      ret += sliceAnsi(rest, offset, at) + textAnchor(id)
      offset = at
    }
    return ret + sliceAnsi(rest, offset)
  }
  const { apc, rest } = extractApc(s)
  if (!isBun) return apc + _sliceAnsi(rest, start, end)

  // Bun's sliceAnsi doesn't handle all KGP diacritics as width:0, so we
  // mask them out with a single placeholder before slicing. The slice
  // is then re-expanded to the original clusters after slicing.
  const clusters = new Map<string, string>()
  const masked = rest.replace(KITTY_PLACEHOLDER_CLUSTER, (cluster) => {
    const sentinel = String.fromCodePoint(KITTY_SENTINEL_START + clusters.size)
    clusters.set(sentinel, cluster)
    return sentinel
  })
  const ret = _sliceAnsi(masked, start, end)
  return apc + ret.replaceAll(KITTY_SENTINEL_RE, (sentinel) => clusters.get(sentinel) ?? sentinel)
}

/** Word- or char-wrap to `width` cells while preserving SGR state and
 *  APC escapes. Wraps line-by-line so APCs (zero-width, positional —
 *  e.g. kitty image placements) stay on their source line. A single
 *  global extract+prepend would collapse every APC onto row 0 of the
 *  output, and downstream `splitAnsi` would then re-prepend those to
 *  every row; the image placement would fire on every painted row. */
export function wrapAnsi(s: string, width: number, opts?: WrapOpts): string {
  const char = opts?.mode === "char"
  return s
    .split("\n")
    .map((line) => {
      const { apc, rest } = extractApc(line)
      return apc + _wrapAnsi(rest, width, { hard: true, trim: false, wordWrap: !char })
    })
    .join("\n")
}

/**
 * Split a multi-line ANSI string into per-line strings where each line is
 * **self-contained**: any SGR state active at the end of a line is closed
 * before the break, and re-opened at the start of the next line.
 *
 * Matches `String.prototype.split("\n")` semantics for plain strings, and
 * matches `wrap-ansi`'s close/re-open behavior for styled content — so pad /
 * clip / concat operations on the returned rows never inherit a dangling
 * style from a span that crossed the break.
 *
 * Works by re-slicing each line out of the newline-stripped source via
 * `sliceAnsi`, which tracks SGR state and emits the right close/open
 * sequences at cut points.
 */
export function splitAnsi(s: string): string[] {
  if (!s.includes("\n")) return [s]
  const lines = s.split("\n")
  // Shortcut: no escapes anywhere → plain split is fine.
  if (!s.includes("\x1b[")) return lines
  // Extract APC escapes (zero width, positional) per line up-front so
  // the join+re-slice step below doesn't smear them across every row.
  // sliceAnsi's own extractApc would otherwise grab every APC from
  // `joined` and prepend the lot to each slice — catastrophic for kitty
  // placements, which then fire on every row instead of just their own.
  const perLine = lines.map((line) => extractApc(line))
  const out: string[] = []
  let prev = ""
  let prevRest = ""
  for (const { apc, rest } of perLine) {
    const w = stringWidth(prev)
    const prefix = stripSyntheticResets(prev, prevRest)
    // `joinedNoApc` has no APC content, so sliceAnsi's internal
    // extractApc here produces an empty `apc` prefix — the returned
    // slice is pure SGR-normalised content. We prepend the line's own
    // APCs back on.
    const next = sliceAnsi(prefix + rest, w, w + stringWidth(rest))
    out.push(apc + next)
    prev = next
    prevRest = rest
  }
  return out
}

const SYNTHETIC_RESET_RE = /\x1b\[(?:0|22|23|24|25|27|28|29|39|49|59)m$/

function stripSyntheticResets(prev: string, source: string): string {
  for (;;) {
    const match = prev.match(SYNTHETIC_RESET_RE)
    if (!match || source.endsWith(match[0])) return prev
    prev = prev.slice(0, -match[0].length)
  }
}

/** Check if the string contains any ANSI SGR escapes */
export function hasAnsi(text: string): boolean {
  return /\x1b\[[0-9;]*m/.test(text)
}

export const truncateAnsi = (s: string, width: number, ellipsis = "…"): string => {
  const len = stringWidth(s)
  if (len <= width) return s
  const ellipsisWidth = stringWidth(ellipsis)
  return `${sliceAnsi(s, 0, width - ellipsisWidth)}${ellipsis}`
}

export const fitAnsi = (s: string, width: number, ellipsis = "…"): string => {
  const len = stringWidth(s)
  if (len === width) return s
  if (len < width) return s + " ".repeat(width - len)
  return truncateAnsi(s, width, ellipsis)
}
