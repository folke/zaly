import type { AnyStyle, ThemeKey } from "../style/types.ts"
import type { MarkdownCtx } from "./renderer.ts"
import type { MdCallbacks } from "./types.ts"

import { stringWidth, stripAnsi } from "@zaly/shared/ansi"
import { capitalize } from "../layout/text.ts"
import { fileUrl, hyperlink } from "../style/ansi.ts"
import { createCodeCallback } from "./code.ts"
import { createListCallbacks } from "./list.ts"
import { createTableCallbacks } from "./table.ts"

type AlertType = "NOTE" | "TIP" | "WARNING" | "IMPORTANT" | "CAUTION"
const alerts: Record<AlertType, { icon: string; style: AnyStyle }> = {
  CAUTION: { icon: "✖ ", style: "error" },
  IMPORTANT: { icon: "‼", style: "syntaxConstant" },
  NOTE: { icon: "ℹ ", style: "info" },
  TIP: { icon: "🛈 ", style: "success" },
  WARNING: { icon: "⚠", style: "warn" },
}

const alertRe = /^\s*\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]\s*(.*)?$/
const tagRe = /^<\/?[a-z_][\w:.-]*(?:[ \t][^<>\r\n]*)?\/?>$/i
const imageMarkerRe = /^<img id=\d+>$/

/**
 * Build the `MdCallbacks` that drive the theme-aware rendering. Exposed so
 * callers can invoke `renderMarkdown` directly when they need the string
 * output without the wrapping `Markdown` node (e.g. to embed markdown inside
 * a custom `Text` content function).
 * @internal
 */
export function createCallbacks(ctx: MarkdownCtx, tags = true): MdCallbacks {
  const s = ctx.style
  const code = createCodeCallback(ctx)
  const lists = createListCallbacks(ctx)
  const tables = createTableCallbacks(ctx)
  // Bun calls `text` inside code too. Defer expansion until we know the
  // enclosing element, and expand before styling or measuring its width.
  const icons = ctx.icons !== false
  const markers = /\u0000icon:([\w-]+)\u0000/g
  const hasMarker = (text: string) => icons && text.includes("\u0000icon:")
  const expand = (text: string) =>
    hasMarker(text)
      ? text.replace(markers, (marker, name: string) => (s.icons.has(name) ? s.icon(name) : marker))
      : text
  const literal = (text: string) => (hasMarker(text) ? text.replace(markers, ":icon-$1:") : text)
  // Bun also dispatches text inside code and HTML blocks. Don't feed
  // inline tag styling into the block highlighter.
  const codeText = (text: string) => literal(tags && text.includes("<") ? stripAnsi(text) : text)

  return {
    ...lists,
    ...tables,
    blockquote: (children) => {
      const lines = children.replace(/\n+$/, "").split("\n")
      let lineStyle: AnyStyle = "mdQuote"

      const m = lines.length >= 1 ? lines[0].match(alertRe) : undefined
      if (m) {
        const alertType = m[1] as AlertType
        const alert = alerts[alertType]
        lineStyle = alert.style
        const name = m[2] || capitalize(alertType.toLowerCase())
        lines[0] = s.add(lineStyle)(`${alert.icon} ${name}`)
      }

      // Inner blocks (typically a paragraph) end with trailing newlines; if
      // we prefix those empty lines with "│ " they render as styled empty
      // rows between the last line of the quote and the block separator.
      // Trim first so the quote stops cleanly.
      const prefixed = lines.map((line) => `${s.icon("quote", lineStyle)} ${line}`).join("\n")
      return `${prefixed}\n\n`
    },

    code: (text, meta) => code(codeText(text), meta),

    // Image markers use code spans for parser protection, not code styling.
    codespan: (text) => (imageMarkerRe.test(text) ? text : s.mdCode(codeText(text))),

    emphasis: (children) => s.mdItalic(expand(children)),

    heading: (children, { level }) => {
      const width = ctx.width
      const padded = expand(children)
        .split("\n")
        .map((line) => line + " ".repeat(Math.max(0, width - stringWidth(line))))
        .join("\n")
      return `${s.add(`mdHeading${level}` as ThemeKey)(padded)}\n\n`
    },

    hr: () => {
      const glyph = s.icon("hr", false)
      const columns = Math.max(1, stringWidth(glyph))
      return `${s.mdHr(glyph.repeat(Math.floor(ctx.width / columns)))}\n\n`
    },

    html: (text) => code(codeText(text), { language: "html" }),

    link: (children, { href }) => {
      let url = href
      if (process.platform === "win32" && /^[a-z]:[\\/]/i.test(href)) {
        url = fileUrl(href, ctx.cwd)
      } else if (!/^(?:[a-z][a-z\d+.-]*:|\/\/|#|$)/i.test(href)) {
        const base = fileUrl(".", ctx.cwd)
        url = new URL(href, base.endsWith("/") ? base : `${base}/`).href
      }
      return hyperlink(url, s.mdLink(expand(children)))
    },

    listItem: (children, meta) => lists.listItem?.(expand(children), meta),

    paragraph: (children) => `${expand(children)}\n\n`,

    strikethrough: (children) => s.mdStrikethrough(expand(children)),

    strong: (children) => s.mdBold(expand(children)),

    td: (children, meta) => tables.td?.(expand(children), meta),
    text:
      icons || tags
        ? (text) => {
            if (tags && text.startsWith("<") && tagRe.test(text) && !imageMarkerRe.test(text)) {
              const open = text.startsWith("</") ? "</" : "<"
              const close = text.endsWith("/>") ? "/>" : ">"
              return (
                s.mdTagDelimiter(open) +
                s.mdTag(text.slice(open.length, -close.length)) +
                s.mdTagDelimiter(close)
              )
            }
            return icons && text.includes(":icon-")
              ? text.replace(/:icon-([\w-]+):/g, (shortcode, name: string) =>
                  s.icons.has(name) ? `\u0000icon:${name}\u0000` : shortcode
                )
              : text
          }
        : undefined,
    th: (children, meta) => tables.th?.(expand(children), meta),
  }
}
