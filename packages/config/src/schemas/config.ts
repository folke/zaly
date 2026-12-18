import type { KeyPatterns } from "@zaly/tui"
import type { Config, ConfigInput } from "../types.ts"

import { canonical } from "@zaly/tui/keys"
import { validate } from "./gen/config.ts"

export function validateConfig(input: unknown): Config {
  migrateConfig(input)
  const ret = validate(input) as ConfigInput
  const keymap: Record<string, KeyPatterns> = {}
  for (const [action, pattern] of Object.entries(ret.keymap ?? {})) {
    keymap[action] = typeof pattern === "string" ? canonical(pattern) : pattern.map(canonical)
  }
  return { ...ret, keymap }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

export function migrateConfig(input: unknown): void {
  if (!isObj(input)) return
  if (Object.hasOwn(input, "plugins")) {
    if (!Object.hasOwn(input, "packs")) input.packs = input.plugins
    delete input.plugins
  }
  if (isObj(input.resources)) {
    Object.values(input.resources).forEach((res) => {
      if (isObj(res) && "configHash" in res) delete res.configHash
    })
  }
}
