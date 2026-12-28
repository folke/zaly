import { describe, expect, test } from "vitest"
import { shiki } from "../../src/shiki/api.ts"
import { DEFAULT_SHIKI_THEME, resolveShikiTheme, shikiKey } from "../../src/shiki/theme.ts"
import { openAnsi } from "../../src/style/ansi.ts"
import { resolveAnsiStyle } from "../../src/style/style.ts"
import { defaultTheme, loadTheme } from "../../src/themes/registry.ts"
import { terminalTheme } from "../../src/themes/system.ts"

const system = terminalTheme()

// Direct engine tests use the internal wire representation. Public callers pass Theme or a name.
const palette = (theme: typeof system) => resolveShikiTheme(theme).theme

describe("highlighting identity", () => {
  test("a theme's bundled counterpart has the same identity as the bundled name", () => {
    expect(resolveShikiTheme(defaultTheme)).toEqual({
      key: `theme:${defaultTheme.shiki}`,
      theme: defaultTheme.shiki,
    })
    expect(resolveShikiTheme({ ...system, shiki: "github-light" })).toEqual(
      resolveShikiTheme("github-light")
    )
  })

  test("omitting the theme uses the explicit default's identity", () => {
    expect(shikiKey({ code: "true", lang: "typescript" })).toBe(
      shikiKey({ code: "true", lang: "typescript", theme: DEFAULT_SHIKI_THEME })
    )
  })

  test("auto generates for system and custom themes without a counterpart", () => {
    expect(Array.isArray(palette(system))).toBe(true)
    expect(Array.isArray(palette({ ...defaultTheme, shiki: undefined }))).toBe(true)
    expect(resolveShikiTheme({ ...system, shiki: undefined }).key).toBe(
      resolveShikiTheme({ ...system, shiki: "auto" }).key
    )
  })

  test("generated palettes resolve semantic styles and are cached per snapshot", () => {
    const generated = resolveShikiTheme(system)
    expect(generated.theme).toContainEqual(resolveAnsiStyle("syntaxString", system))
    expect(generated.theme).toContainEqual(resolveAnsiStyle("comment", system))
    expect(resolveShikiTheme(system)).toBe(generated)
  })

  test("same-ID snapshots change identity when syntax colors or attributes change", () => {
    const request = { code: "true", lang: "typescript", theme: system }
    const key = shikiKey(request)
    expect(shikiKey({ ...request, theme: { ...system, syntaxBoolean: "cyan" } })).not.toBe(key)
    expect(shikiKey({ ...request, theme: { ...system, comment: { italic: false } } })).not.toBe(key)
    expect(shikiKey({ ...request, code: "false" })).not.toBe(key)
    expect(shikiKey({ ...request, lang: "javascript" })).not.toBe(key)
  })

  test("UI-only changes and display identity do not invalidate generated highlighting", () => {
    expect(resolveShikiTheme({ ...system, id: "custom", name: "Renamed", border: "red" }).key).toBe(
      resolveShikiTheme(system).key
    )
  })

  test("style property order does not affect identity", () => {
    expect(resolveShikiTheme({ ...system, comment: { italic: true, bold: true } }).key).toBe(
      resolveShikiTheme({ ...system, comment: { bold: true, italic: true } }).key
    )
  })

  test("bundled highlighting ignores the UI theme's syntax slots", () => {
    expect(resolveShikiTheme({ ...defaultTheme, syntaxString: "red" }).key).toBe(
      resolveShikiTheme(defaultTheme).key
    )
  })
})

describe("generated highlighting", () => {
  test("keeps terminal-native ANSI colors and comment attributes", async () => {
    const result = await shiki.highlight(
      'const message = "hello"; // comment',
      "typescript",
      palette(system)
    )
    expect(result).toContain(openAnsi({ fg: "green" }))
    expect(result).toContain(openAnsi(resolveAnsiStyle("comment", system)))
    expect(result).not.toContain("38;2;")
    expect(result).not.toContain("48;2;")
  })

  test("uses resolved RGB syntax slots without replacing the code background", async () => {
    const theme = { ...system, syntaxString: "#123456" as const }
    const result = await shiki.highlight('"hello"', "typescript", palette(theme))
    expect(result).toContain(openAnsi({ fg: "#123456" }))
    expect(result).not.toContain("48;2;")
  })

  test("theme changes do not reuse previous syntax colors", async () => {
    const first = { ...system, syntaxString: "#123456" as const }
    const second = { ...system, syntaxString: "#abcdef" as const }
    const a = await shiki.highlight('"hello"', "typescript", palette(first))
    const b = await shiki.highlight('"hello"', "typescript", palette(second))
    expect(a).toContain(openAnsi({ fg: "#123456" }))
    expect(b).toContain(openAnsi({ fg: "#abcdef" }))
    expect(b).not.toContain(openAnsi({ fg: "#123456" }))
  })

  test("switching between generated and bundled themes uses the requested theme", async () => {
    const generated = await shiki.highlight('"hello"', "typescript", palette(system))
    const bundled = await shiki.highlight('"hello"', "typescript", "github-dark")
    expect(bundled).not.toBe(generated)
    expect(bundled).toContain("38;2;")
    expect(await shiki.highlight('"hello"', "typescript", palette(system))).toBe(generated)
  })

  test("themes loaded through the registry preserve auto generation", async () => {
    expect(Array.isArray(palette(await loadTheme("system")))).toBe(true)
  })
})
