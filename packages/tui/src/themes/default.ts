import type { Theme } from "./types.ts"

import moonJson from "../../assets/themes/tokyonight-moon.json" with { type: "json" }
import { isHexColor } from "../style/color.ts"
import { isDark } from "../style/oklch.ts"

export type CustomTheme = Partial<Pick<Theme<false>, keyof typeof defaultsDark>> &
  Omit<Theme<false>, keyof typeof defaultsDark>

/**
 * Slot-level fallbacks. Every Theme value is shallow-merged on top of
 * this record by `resolveTheme`, so partial JSON themes only need to
 * declare slots that diverge from these defaults.
 *
 * Distinct from `defaultTheme` — that's the precomputed `tokyonight-moon`
 * Theme bundled as the default palette for `createCtx()` etc.
 */
// oxlint-disable-next-line sort-keys
export const defaultsDark = {
  appearance: "dark",
  shiki: "auto",

  // text
  muted: { dim: true },
  quiet: { dim: true, fg: "muted", italic: true },
  comment: { fg: "muted", italic: true },
  title: { bold: true, fg: "primary" },
  delim: "muted",

  // surface & structure
  ui: { bg: "bg+3" },
  overlay: { bg: "ui" },
  highlight: { bg: "ui" },

  // ui primitives
  divider: "bg-5",
  gutter: "quiet",
  prompt: "inherit",
  border: "divider",
  borderTitle: "title",

  // code
  code: { bg: "bg+3" },
  codeTitle: "title",

  // syntax
  syntaxDelimiter: "delim",
  syntaxBracket: "delim",

  // markdown
  mdBold: { bold: true },
  mdCode: { bg: "highlight", fg: "primary" },
  mdCodeBlock: "code",
  mdCodeBlockTitle: "title",
  mdHeading1: "mdHeading",
  mdHeading2: { bold: true, fg: "accent" },
  mdHeading3: "mdHeading2",
  mdHeading4: "mdHeading2",
  mdHeading5: "mdHeading2",
  mdHeading6: "mdHeading2",
  mdHeading: "title",
  mdHr: "accent",
  mdItalic: { italic: true },
  mdLink: { fg: "primary", underline: true },
  mdListBullet: "accent",
  mdListChecked: "primary",
  mdListUnchecked: "primary",
  mdMath: { fg: "primary" },
  mdQuote: "muted",
  mdStrikethrough: { strikethrough: true },
  mdTable: "accent",
  mdTableHeader: "title",
  mdTag: "syntaxFunction",
  mdTagDelimiter: "syntaxDelimiter",

  // menu
  optionActive: "selection",
  optionDesc: "muted",
  optionName: "primary",

  // diff
  diffContext: { bg: "code" },
  diffAddNum: { bg: "diffAdd+10" },
  diffDelNum: { bg: "diffDel+10" },
  diffContextNum: { bg: "diffContext+10" },
} satisfies Partial<Theme<false>>

// oxlint-disable-next-line sort-keys
export const defaultsLight = {
  ...defaultsDark,
  appearance: "light",
  shiki: "auto",
  ui: { bg: "bg-3" },
  highlight: { bg: "bg-3" },
  divider: "fg-5",
  code: { bg: "bg-2" },
  diffAddNum: { bg: "diffAdd-10" },
  diffDelNum: { bg: "diffDel-10" },
  diffContextNum: { bg: "diffContext-10" },
} satisfies Partial<Theme<false>>

// oxlint-disable-next-line sort-keys
export const defaultsSystem = {
  // base colors
  primary: "blue",
  accent: "brightMagenta",

  bg: "inherit",
  fg: "inherit",

  selection: { inverse: true },
  // log levels
  success: "green",
  info: "cyan",
  warn: "yellow",
  error: "red",

  // syntax
  syntaxNumber: "brightBlue",
  syntaxString: "green",
  syntaxBoolean: "yellow",
  syntaxFunction: "blue",
  syntaxField: "white",
  syntaxConstant: "magenta",
  syntaxSpecial: "red",
} satisfies Partial<Theme>

// oxlint-disable-next-line sort-keys
export const defaultsAnsi = {
  divider: "brightBlue",
  border: "brightBlue",
  highlight: { bg: "brightBlack" },
  ui: {},
  code: {},
  diffAdd: { fg: "success" },
  diffDel: { fg: "error" },
} satisfies Partial<Theme>

/**
 * Fill defaults on a raw theme object. Built-in JSON is dev-controlled
 * so the standalone validator stays off the main startup path;
 * user-supplied JSON goes through `loadThemeFile` which validates.
 */
export function resolveTheme(theme: CustomTheme | Theme, id: string): Theme {
  const rest = { ...theme }
  // Built-in JSON bypasses the file validator.
  if ("$schema" in rest) delete rest.$schema
  let appearance: "dark" | "light" | undefined = rest.appearance
  if (!appearance && rest.bg && isHexColor(rest.bg)) appearance = isDark(rest.bg) ? "dark" : "light"
  appearance ??= "dark"
  return { ...(appearance === "dark" ? defaultsDark : defaultsLight), name: id, ...rest, id }
}

/** TokyoNight Moon — the default. Sourced from `assets/themes/tokyonight-moon.json`. */
export const defaultTheme = resolveTheme(moonJson as CustomTheme, "tokyonight-moon")
