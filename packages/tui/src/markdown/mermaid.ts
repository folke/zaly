import type { AnyStyle, HexColor } from "../style/types.ts"
import type { Theme } from "../themes/types.ts"

import { hash } from "@zaly/shared"
import { existsSync } from "node:fs"
import { mkdir, rename, writeFile } from "node:fs/promises"
import { tmpdir, userInfo } from "node:os"
import { join } from "pathe"
import { blend } from "../style/color.ts"
import { resolveAnsiStyle } from "../style/style.ts"
import { standaloneMermaidSvg } from "./mermaid-svg.ts"
import { SVG_PIXELS_PER_CELL } from "./utils.ts"

const files = new Map<string, Promise<string>>()
// Keep Pele's spacing and wrapping in its native coordinate system. Scale the entire
// SVG to a one-row terminal font rather than enlarging only the label font.
const FONT_SIZE = 16
const SVG_SCALE = (SVG_PIXELS_PER_CELL * 2) / FONT_SIZE

/** Resolve only the colors the diagram uses; native ANSI-only themes get an appearance fallback. */
export function mermaidPalette(theme: Theme): Record<string, string> {
  const dark = theme.appearance === "dark"
  const color = (slot: AnyStyle, fallback: HexColor, channel: "fg" | "bg" = "fg"): HexColor => {
    const value = resolveAnsiStyle(slot, theme)[channel]
    return typeof value === "string" && value.startsWith("#") ? (value as HexColor) : fallback
  }
  const fg = color({ fg: "fg" }, dark ? "#e6e6e6" : "#202020")
  const bg = color({ fg: "bg" }, dark ? "#1c1c1c" : "#ffffff")
  return {
    "--pele-accent": color("primary", "#5b7bd5"),
    "--pele-bg": bg,
    "--pele-border": color("border", blend(fg, bg, 0.5)),
    "--pele-critical": color("error", "#e45756"),
    "--pele-fg": fg,
    "--pele-fg-on-dark": "#ffffff",
    "--pele-fg-on-light": "#202020",
    "--pele-line": color("border", fg),
    "--pele-muted": color("muted", blend(fg, bg, 0.6)),
    "--pele-series-1": color("primary", "#5b7bd5"),
    "--pele-series-2": color("success", "#54a24b"),
    "--pele-series-3": color("warn", "#eeca3b"),
    "--pele-series-4": color("error", "#e45756"),
    "--pele-series-5": color("info", "#72b7b2"),
    "--pele-series-6": color("accent", "#b279a2"),
    "--pele-series-7": color("syntaxConstant", "#f58518"),
    "--pele-series-8": color("syntaxString", "#9d755d"),
    "--pele-surface": color("ui", blend(fg, bg, 0.08), "bg"),
    "--pele-surface-alt": color("overlay", blend(fg, bg, 0.15), "bg"),
  }
}

/** Called only after graphics support is confirmed. No Pele or Sharp import on the text path. */
export function mermaidImage(source: string, theme: Theme, columns: number): Promise<string> {
  if (source.length > 20_000) return Promise.reject(new Error("Mermaid source is too large"))
  if (!Number.isFinite(columns)) return Promise.reject(new Error("Invalid Mermaid width"))
  const width = Math.max(1, Math.floor(columns)) * SVG_PIXELS_PER_CELL
  const today = new Date().toISOString().slice(0, 10)
  const palette = mermaidPalette(theme)
  const key = hash(JSON.stringify(["pele-1.13-svg-v5", source, width, palette, today]))
  const cached = files.get(key)
  if (cached) return cached
  const pending = (async () => {
    const dir = join(tmpdir(), `zaly-mermaid-${userInfo().uid}`)
    const path = join(dir, `${key}.svg`)
    if (existsSync(path)) return path
    const { renderAsync } = await import("pele/lazy")
    const result = await renderAsync(source, {
      autoDirection: false,
      fontFamily: "sans-serif",
      fontFamilyMono: "monospace",
      fontSize: FONT_SIZE,
      idPrefix: `zaly-${key}`,
      images: false,
      limit: 20_000,
      links: false,
      maxEdges: 500,
      maxWidth: width / SVG_SCALE,
      // Make relative Gantt dates and today markers stable across re-renders of this content.
      now: new Date(`${today}T00:00:00Z`),
      outputLimit: 2_000_000,
      responsive: false,
    })
    const dimensions = {
      height: Math.ceil(result.height * SVG_SCALE),
      width: Math.ceil(result.width * SVG_SCALE),
    }
    if (
      !Number.isFinite(dimensions.width + dimensions.height) ||
      dimensions.width <= 0 ||
      dimensions.height <= 0 ||
      dimensions.width > 16_384 ||
      dimensions.height > 16_384 ||
      dimensions.width * dimensions.height > 16_000_000
    )
      throw new Error("Mermaid image is too large")
    const svg = standaloneMermaidSvg(result.svg, palette).replace(/^<svg\b[^>]*>/, (root) =>
      root.replace(
        /\s(width|height)="[^"]*"/g,
        (_attribute, dimension: "width" | "height") => ` ${dimension}="${dimensions[dimension]}"`
      )
    )
    await mkdir(dir, { mode: 0o700, recursive: true })
    const temporary = join(dir, `${key}-${process.pid}-${Math.random().toString(36).slice(2)}.svg`)
    await writeFile(temporary, svg, { mode: 0o600 })
    await rename(temporary, path)
    return path
  })()
  files.set(key, pending)
  if (files.size > 128) files.delete(files.keys().next().value!)
  // Failed renders must remain retryable and must not evict a newer request for the same key.
  void pending.catch(() => {
    if (files.get(key) === pending) files.delete(key)
  })
  return pending
}
