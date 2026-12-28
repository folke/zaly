import type { BundledLanguage, BundledTheme } from "shiki/types"
import type { AnsiStyle } from "../style/types.ts"
import type { Theme } from "../themes/types.ts"

export type ShikiTheme = BundledTheme
export type ShikiLanguage = BundledLanguage
export type ShikiSelection = "auto" | ShikiTheme
export type ShikiThemeInput = Theme | ShikiTheme

export type ShikiOpts = {
  theme?: ShikiThemeInput
  signal?: AbortSignal
}

export type ShikiRequest = ShikiOpts & {
  code: string
  lang: string
}

/** Internal, serializable highlighting data. Generated palettes use semantic scope indices. */
export type ShikiWorkerTheme = ShikiTheme | readonly AnsiStyle[]

export type ShikiWorkerRequest = {
  id: number
  code: string
  lang: ShikiLanguage
  theme?: ShikiWorkerTheme
}

export type ShikiResult = {
  id: number
  value: string
  error?: string
}

export type ShikiWorkerMessage = { type: "ready" } | (ShikiResult & { type: "result" })
