import type { CustomTheme } from "./default.ts"
import type { Theme } from "./types.ts"

import { withError } from "@zaly/shared"
import { BaseCollection } from "@zaly/shared/collection"
import { createRegistry } from "@zaly/shared/registry"
import { readFileSync } from "node:fs"
import { basename } from "pathe"
import moonJson from "../../assets/themes/tokyonight-moon.json" with { type: "json" }
import { isHexColor } from "../style/color.ts"
import { isDark } from "../style/oklch.ts"
import { builtin } from "./builtin.ts"
import { defaultsDark, defaultsLight } from "./default.ts"

/** Built-in JSON themes plus the runtime terminal palette. */
export type BuiltinTheme = keyof typeof builtin | "system"
export type AnyTheme = BuiltinTheme | (string & {})
export type ThemeLoader = () => Promise<CustomTheme | Theme>
export type { CustomTheme } from "./default.ts"

const DEFAULT_THEME: BuiltinTheme = "tokyonight-moon"

/**
 * Registry of built-in themes plus any registered at runtime. The
 * registry never awaits — loaders return `Promise<Partial<Theme>>` so
 * callers `await` explicitly.
 */
export const themeRegistry = createRegistry<ThemeLoader>("theme").from({
  ...builtin,
  system: () => import("./system.ts").then((m) => m.systemTheme()),
})

/**
 * Load a theme by name or path.
 */
export async function loadTheme(id?: string): Promise<Theme>
export async function loadTheme(opts: { id?: string; path?: string }): Promise<Theme>
export async function loadTheme(o?: string | { id?: string; path?: string }): Promise<Theme> {
  o ??= DEFAULT_THEME
  const opts = typeof o === "string" ? { id: o } : o

  if (opts.id?.endsWith(".json")) return loadTheme({ path: opts.id })
  if (opts.path) return loadThemeFile(opts.path)
  if (opts.id) {
    if (opts.id === DEFAULT_THEME) return defaultTheme
    if (themeRegistry.has(opts.id)) return resolveTheme(await themeRegistry.load(opts.id), opts.id)
    throw new Error(`Theme "${opts.id}" not found.`)
  }

  return defaultTheme
}

/**
 * Fill defaults on a raw theme object. Built-in JSON is dev-controlled
 * so the standalone validator stays off the main startup path;
 * user-supplied JSON goes through `loadThemeFile` which validates.
 */
function resolveTheme(theme: CustomTheme | Theme, id: string): Theme {
  const rest = { ...theme }
  // Built-in JSON bypasses the file validator.
  if ("$schema" in rest) delete rest.$schema
  let appearance: "dark" | "light" | undefined = rest.appearance
  if (!appearance && rest.bg && isHexColor(rest.bg)) appearance = isDark(rest.bg) ? "dark" : "light"
  appearance ??= "dark"
  return { ...(appearance === "dark" ? defaultsDark : defaultsLight), name: id, ...rest, id }
}

/**
 * Load a theme directly from a file path. No directory search happens —
 * this is the escape hatch for CLIs that accept an explicit `--theme
 * /path/to/theme.json` argument.
 *
 * The standalone validator is dynamically imported here — it is only
 * needed for user-supplied JSON and stays off the main startup path.
 */
async function loadThemeFile(path: string): Promise<Theme> {
  const raw = withError(() => readFileSync(path, "utf8"), `Failed to read theme file at ${path}`)
  const data = withError(() => JSON.parse(raw), `Failed to parse theme JSON at ${path}`)
  const { validateTheme } = await import("../schemas/theme.ts")
  return resolveTheme(validateTheme(data), basename(path, ".json"))
}

/** TokyoNight Moon — the default. Sourced from `assets/themes/tokyonight-moon.json`. */
export const defaultTheme = resolveTheme(moonJson as CustomTheme, "tokyonight-moon")

export class ThemeCollection extends BaseCollection<Theme, Promise<Theme[]>, CustomTheme> {
  constructor(public paths: string[] = []) {
    super(defaultTheme)
  }

  async list(): Promise<Theme[]> {
    // Last registered theme wins for registered, so we reverse the order to get highest precedence first.
    // Other themes, sorted by highest to lowest precedence.
    const ret: Theme[] = []
    const seen = new Set<string>()
    const other = await Promise.all([...this.paths, ...themeRegistry.keys()].map(loadTheme))

    const registered = this.registered.toReversed().map((t) => resolveTheme(t, t.id))
    // Filter out duplicates, keeping the first (highest precedence) theme with a given ID.
    for (const t of [...registered, ...other]) {
      if (seen.has(t.id)) continue
      ret.push(t)
      seen.add(t.id)
    }

    return ret
  }

  /** Load a theme by ID:
   * 1. Check the registered themes for a match.
   * 2. Check the configured theme paths for a match.
   * 3. Load the theme from the built-in registry.
   */
  async load(id: string): Promise<Theme> {
    const last = this.registered.findLast((t) => t.id === id)
    if (last) return resolveTheme(last, last.id)
    const path = this.paths.find((p) => p.endsWith(`/${id}.json`))
    return await loadTheme(path ?? id)
  }
}

export async function themeCollection(paths?: string[]): Promise<ThemeCollection> {
  return new ThemeCollection(paths)
}
