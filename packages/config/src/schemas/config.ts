// oxlint-disable no-console
import type { ActionKeySpec, KeyPatterns } from "@zaly/tui"
import type { Config } from "../types.ts"

import { canonical } from "@zaly/tui/keys"
import { validateVimOpt } from "@zaly/tui/vim/opt"
import { validateViewCycle } from "../views.ts"
import validator from "./gen/config.ts"

export function validateConfig(input: unknown): Config {
  migrateConfig(input)
  const { result: ret, error } = validator.validate(input)
  if (!ret) throw error
  else if (error) console.warn(error)
  validateViewCycle(ret.ui?.viewCycle)
  if (ret.vim?.opt) validateVimOpt(ret.vim.opt)
  const keymap: Record<string, KeyPatterns | ActionKeySpec> = {}
  for (const [action, pattern] of Object.entries(ret.keymap ?? {})) {
    if (typeof pattern === "string") keymap[action] = canonical(pattern)
    else if (Array.isArray(pattern)) keymap[action] = pattern.map(canonical)
    else {
      const bindings = pattern as ActionKeySpec
      const keys = bindings.keys
      keymap[action] = { ...bindings, ...(keys === undefined ? {} : { keys: keys.map(canonical) }) }
    }
  }
  return { ...ret, keymap }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function validRules(value: unknown): value is string[] | undefined {
  return (
    value === undefined || (Array.isArray(value) && value.every((rule) => typeof rule === "string"))
  )
}

export function migrateConfig(input: unknown): void {
  if (!isObj(input)) return

  if (isObj(input.permissions) && input.permissions.preset === "strict") {
    input.permissions.preset = "readonly"
    console.warn(
      'The "strict" permissions preset has been removed and migrated to "readonly". Reads are now allowed except for protected credentials and explicit read denies; writes still require approval.'
    )
  }

  // Migrate `mode` to `renderer`
  const ui = input.ui
  if (isObj(ui)) {
    const m = ui.mode
    if (typeof m === "string" && ["fullscreen", "scrollback"].includes(m)) {
      ui.renderer ??= m
      delete ui.mode
    }

    if (typeof ui.reasoning === "boolean") {
      delete ui.reasoning
      console.warn(
        "`config.ui.reasoning` is deprecated. Use `config.ui.views.*.reasoning` instead."
      )
    }

    if (Array.isArray(ui.collapsedTools)) {
      delete ui.collapsedTools
      console.warn(
        "`config.ui.collapsedTools` is deprecated. Use `config.ui.views.*.tool.*` instead."
      )
    }
  }

  if (Object.hasOwn(input, "plugins")) {
    if (!Object.hasOwn(input, "packs")) input.packs = input.plugins
    delete input.plugins
  }

  if (isObj(input.resources)) {
    for (const [id, res] of Object.entries(input.resources)) {
      if (!isObj(res)) continue
      delete res.configHash
      const omittedOff = id.endsWith("/.zaly")
      if (omittedOff) {
        for (const type of ["plugins", "skills", "commands", "themes"]) {
          if (Array.isArray(res[type]) && res[type].length === 0) delete res[type]
        }
      }
      if (!("include" in res || "exclude" in res || "default" in res)) continue
      if (!validRules(res.include) || !validRules(res.exclude)) continue
      const include = res.include as string[] | undefined
      const exclude = res.exclude as string[] | undefined
      const defaultOff = res.default === false || omittedOff
      for (const type of ["plugins", "skills", "commands", "themes"]) {
        if (Object.hasOwn(res, type)) continue
        const relative = (rule: string) => {
          if (rule === type) return "**"
          if (rule.startsWith(`${type}/`)) return rule.slice(type.length + 1)
        }
        const positive = (include ?? [])
          .map(relative)
          .filter((rule): rule is string => rule !== undefined)
        const negative = (exclude ?? [])
          .map(relative)
          .filter((rule): rule is string => rule !== undefined)
          .map((rule) => `!${rule}`)
        if (include !== undefined || defaultOff) {
          if (positive.length) res[type] = [...positive, ...negative]
          else if (!omittedOff) res[type] = []
        } else if (negative.length) res[type] = negative
      }
      delete res.include
      delete res.exclude
      delete res.default
    }
  }
}
