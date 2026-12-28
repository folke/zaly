import type { LogLevel } from "@zaly/shared/logger"
import type { Node } from "../core/node.ts"
import type { State } from "../core/state.ts"
import type { StyleBuilder } from "../style/builder.ts"
import type { Color } from "../style/types.ts"
import type { TextContent } from "./text.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { hasColors } from "@zaly/shared/env"
import { memo, useContext } from "../core/reactive.ts"
import { RenderContext } from "../core/render.ts"
import { isMarkdown } from "../markdown/utils.ts"
import { box } from "./box.ts"
import { markdown } from "./markdown.ts"
import { show } from "./show.ts"
import { text, textContent } from "./text.ts"
import { widget } from "./widget.ts"

export type LogStyle = "badge" | "icon" | "prompt" | "title" | "text" | "notif"

const BULLET = "●"

export interface LogState {
  level: LogLevel
  content: TextContent
  /** Base directory for relative links in Markdown content. */
  cwd?: string
  title?: string
  /** Rendering of the per-level prefix chunk. Defaults by level. */
  style?: LogStyle
  /** Single-glyph icon for `icon` / `prompt` styles. */
  icon?: string
  /** Theme slot or color name used to tint the prefix. */
  color?: Color<false>
  /** Extra plain text prepended to the auto prefix (unstyled). */
  prefix?: string
  /** Theme slot or color name for the body text. Defaults by level, except */
  textColor?: Color<false>
  markdown?: boolean
  bullet?: boolean
}

interface LevelDefaults {
  style: LogStyle
  icon?: string
  color?: Color<false>
  textColor?: Color<false>
}

/** Per-level default prefix style + icon + color. Matches rekal's
 *  `defaultStyles` table, adapted to zaly's theme slots. */
const defaultLogStyles: Record<LogLevel, LevelDefaults> = {
  cancel: { color: "warn", icon: "✖ ", style: "icon" },
  debug: { color: "info", icon: "⚙ ", style: "prompt" },
  error: { color: "error", icon: "✖ ", style: "badge", textColor: "error" },
  fatal: { color: "error", icon: "☢ ", style: "badge" },
  info: { color: "info", icon: "ℹ ", style: "icon" },
  log: { color: "muted", icon: BULLET, style: "icon" },
  success: { color: "success", icon: "✔ ", style: "icon" },
  trace: { color: "muted", icon: "⠿", style: "icon", textColor: "muted" },
  warn: { color: "warn", icon: "⚠", style: "badge", textColor: "warn" },
}

const noColorStyles: Record<LogStyle, LogStyle | undefined> = {
  badge: "title",
  icon: "text",
  notif: "text",
  prompt: "text",
  text: "text",
  title: "text",
}

function getLogStyle(s: LogState): LogStyle {
  const base = defaultLogStyles[s.level]
  const ls: LogStyle = s.style ?? base.style
  return hasColors ? ls : (noColorStyles[ls] ?? ls)
}

function renderPrefix(s: LogState, style: StyleBuilder): string {
  const base = defaultLogStyles[s.level]
  const ls = getLogStyle(s)
  let icon = s.icon ?? base.icon ?? ""
  const color: Color<false> = s.color ?? base.color ?? "inherit"

  const parts: string[] = []
  if (s.bullet && !(icon && (ls === "icon" || ls === "prompt")))
    parts.push(style.fg(color)(` ${BULLET}`))
  icon = icon ? `${" ".repeat(Math.max(0, 2 - stringWidth(icon)))}${icon}` : ""

  // text doesn't get a prefix
  if (ls === "badge") {
    parts.push(style.bg(color).fg(color).darken(60).bold(` ${s.level} `))
  } else if (ls === "icon" && icon) {
    parts.push(style.fg(color)(icon))
  } else if (ls === "prompt") {
    if (icon) parts.push(style.fg(color)(icon))
    parts.push(style.fg(color).bold(s.level))
  } else if (ls === "title") {
    parts.push(style.fg(color).bold(`${s.level}:`))
  } else if (ls === "notif") {
    if (icon) parts.push(style.fg(color)(icon))
    parts.push(style.fg(color).bold(s.title ?? s.level))
  }

  if (s.prefix) parts.unshift(s.prefix)
  if (s.title && ls !== "notif") parts.push(style.bold(s.title))

  return parts.join(" ")
}

/**
 * A single log entry — level-styled prefix (icon / badge / prompt / title /
 * plain text) followed by the body content. The body can be any Node, so
 * callers can stack markdown, code, images, etc. inside a log line.
 *
 * ```ts
 * log({ level: "info", content: "hello" })
 * log({ level: "error", content: markdown("**boom**") })
 * ```
 */
export const log = widget((state: State<LogState>, ...children: Node[]) => {
  const base = defaultLogStyles[state.level]
  const color: Color = state.color ?? base.color ?? "inherit"
  const s = state
  const textColor = state.textColor ?? (s.style === "notif" ? "inherit" : base.textColor)
  const style = {
    style: textColor
      ? {
          fg: textColor,
        }
      : undefined,
    width: "fill",
  } as const

  const context = useContext(RenderContext)

  // Resolve content for Markdown detection, using the ambient style when available
  // and the standalone text context otherwise.
  const content = memo(() =>
    textContent(state.content, context ? { style: context.style(), width: 80 } : undefined)
  )

  const useMarkdown = memo(() => (state.markdown ?? true) && isMarkdown(content()))

  const hasPrefix = !(getLogStyle(s) === "text" && !state.prefix && !state.title)

  return box(
    {
      ...(s.style === "notif"
        ? {
            border: "single",
            borderStyle: { fg: color },
            borderTitle: (ctx) => renderPrefix(state, ctx.style),
            borderTitleAlign: "center",
            padding: [0, 1],
            width: "fill",
          }
        : undefined),
      flexDirection: "row",
      gap: 1,
      visible: state.visible,
    },
    text((ctx) => renderPrefix(state, ctx.style), {
      flexShrink: 0,
      visible: s.style !== "notif" && hasPrefix,
      wrap: "none",
    }),
    box(
      { flexDirection: "column", flexGrow: 1, gap: 1 },
      show(
        {
          guard: content,
        },
        {
          children: () => markdown(state.content, { ...style, cwd: state.cwd }),
          fallback: () => text(state.content, style),
          when: useMarkdown,
        }
      ),
      ...children
    )
  )
})
