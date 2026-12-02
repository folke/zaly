import type { ShikiLanguage, ShikiOpts, ShikiTheme } from "./types.ts"

import { hasColors } from "@zaly/shared/env"
import { isShikiLang } from "../schemas/shiki.ts"

/** List bundled highlighting themes without loading their color definitions. */
export async function shikiThemes() {
  const { bundledThemesInfo } = await import("shiki/themes")
  return bundledThemesInfo.map(({ id, displayName }) => ({
    id: id as ShikiTheme,
    name: displayName,
  }))
}

export async function codeToAnsi(code: string, lang: string, opts?: ShikiOpts): Promise<string> {
  if (!hasColors || !lang || !isShikiLang(lang)) return code
  const { shikiWorker } = await import("../shiki/client.ts")
  const ret = await shikiWorker.highlight(code, lang, opts)
  return ret.value
}

let langs: Map<string, ShikiLanguage> | undefined

export async function shikiLangs(): Promise<Map<string, ShikiLanguage>> {
  if (!langs) {
    langs = new Map()
    const { bundledLanguagesInfo } = await import("shiki/langs")
    for (const { id, aliases } of bundledLanguagesInfo) {
      const lang = id as ShikiLanguage
      langs.set(lang, lang)
      for (const alias of aliases ?? []) langs.set(alias, lang)
    }
  }
  return langs
}
