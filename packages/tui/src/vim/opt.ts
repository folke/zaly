import type { VimOpt } from "./types.ts"

import { vimKeys } from "./core/keys.ts"

/** Library defaults; hosts can supply different initial values through opt. */
export const defaultVimOpt: Readonly<VimOpt> = Object.freeze({
  autoindent: true,
  clipboard: "",
  expandtab: false,
  initialmode: "normal",
  joinspaces: false,
  leader: "\\",
  linebreak: false,
  shiftround: false,
  shiftwidth: 8,
  tabwidth: 8,
  timeoutlen: 1000,
  wrap: true,
})

/** Validate partial editor options without creating an editor or installing mappings. */
export function validateVimOpt(opt: Partial<VimOpt>): void {
  for (const [key, value] of Object.entries(opt)) {
    if (!Object.hasOwn(defaultVimOpt, key)) throw new Error(`Unknown Vim option: ${key}`)
    let valid = true
    switch (key as keyof VimOpt) {
      case "leader": {
        if (typeof value !== "string" || !value || value.toLowerCase().includes("<leader>")) {
          valid = false
          break
        }
        vimKeys(value)
        break
      }
      case "clipboard": {
        valid = value === "" || value === "unnamedplus"
        break
      }
      case "initialmode": {
        valid = value === "normal" || value === "insert"
        break
      }
      case "shiftwidth": {
        valid = typeof value === "number" && Number.isSafeInteger(value) && value >= 0
        break
      }
      case "tabwidth": {
        valid = typeof value === "number" && Number.isFinite(value) && value >= 1
        break
      }
      case "timeoutlen": {
        valid = typeof value === "number" && Number.isFinite(value) && value >= 0
        break
      }
      default: {
        valid = typeof value === "boolean"
      }
    }
    if (!valid) throw new Error(`Invalid Vim ${key}`)
  }
}
