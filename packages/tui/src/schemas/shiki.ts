import type { ShikiLanguage, ShikiTheme } from "../shiki/types.ts"

import language from "./gen/shiki-language.ts"
import theme from "./gen/shiki-theme.ts"

export function isShikiLang(input: unknown): input is ShikiLanguage {
  return language.is(input)
}

export function isShikiTheme(input: unknown): input is ShikiTheme {
  return theme.is(input)
}
