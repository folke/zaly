import type { VimOpt } from "./types.ts"

import { vimKeys } from "./core/keys.ts"

/** Library defaults; hosts can supply different initial values through opt. */
export const defaultVimOpt: Readonly<VimOpt> = Object.freeze({
  clipboard: "",
  expandTab: false,
  initialMode: "insert",
  joinSpaces: false,
  leader: " ",
  lineBreak: true,
  shiftRound: false,
  shiftWidth: 0,
  tabWidth: 4,
  timeoutlen: 1000,
  wrap: true,
})

/** Validate partial editor options without creating an editor or installing mappings. */
export function validateVimOpt(opt: Partial<VimOpt>): void {
  for (const [key, value] of Object.entries(opt)) {
    if (!Object.hasOwn(defaultVimOpt, key)) throw new Error(`Unknown Vim option: ${key}`)
    let valid = true
    switch (key) {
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
      case "initialMode": {
        valid = value === "normal" || value === "insert"
        break
      }
      case "shiftWidth": {
        valid = typeof value === "number" && Number.isSafeInteger(value) && value >= 0
        break
      }
      case "tabWidth": {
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
