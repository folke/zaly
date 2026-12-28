import { stringWidth } from "@zaly/shared/ansi"
import { describe, expect, test } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { defaultTheme as theme } from "../../src/themes/registry.ts"
import { log } from "../../src/widgets/log.ts"

const ctx = createCtx({ theme, width: 40 })
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;;[^\x07]*\x07/g, "")

describe("log() widget", () => {
  test("computed content works without an ambient render context", async () => {
    const rows = await log({
      content: ({ style }) => style.primary("standalone"),
      level: "log",
      style: "text",
    }).render(ctx)
    expect(rows.map((row) => strip(row).trimEnd())).toEqual(["standalone"])
  })

  test("text style adds no leading space and preserves content indentation", async () => {
    const rows = await log({
      content: "first\n  indented\nlast",
      level: "log",
      style: "text",
    }).render(ctx)
    expect(rows.map((row) => strip(row).trimEnd())).toEqual(["first", "  indented", "last"])
  })

  test("info emits a leading icon prefix", async () => {
    const rows = await log({ content: "hello", level: "info" }).render(ctx)
    expect(rows).toHaveLength(1)
    const plain = strip(rows[0]).replace(/ +$/, "")
    expect(plain).toMatch(/^ℹ\s+hello$/)
  })

  test("warn uses a warning symbol when rendered with an icon prefix", async () => {
    const rows = await log({ content: "careful", level: "warn", style: "icon" }).render(ctx)
    expect(strip(rows[0]).trimEnd()).toBe(" ⚠ careful")
  })

  test.each(["ℹ ", "⚠", "●", "»", "😀", "👩‍💻"])(
    "keeps a two-cell icon gutter for %s",
    async (icon) => {
      const rows = await log({
        content: "BODY",
        icon,
        level: "info",
        style: "icon",
        bullet: true,
      }).render(ctx)
      const plain = strip(rows[0])
      expect(stringWidth(plain.slice(0, plain.indexOf("BODY")))).toBe(3)
    }
  )

  test("bullet-backed badges keep continuation lines aligned with the body", async () => {
    const rows = await log({
      bullet: true,
      content: "one two three four five six",
      level: "warn",
      markdown: false,
    }).render(createCtx({ theme, width: 20 }))
    const plain = rows.map(strip)
    expect(plain[0]).toMatch(/^ ●  warn /)
    const bodyColumn = plain[0].indexOf("one")
    expect(bodyColumn).toBeGreaterThan(0)
    expect(plain.length).toBeGreaterThan(1)
    for (const row of plain.slice(1)) expect(row.slice(0, bodyColumn)).toBe(" ".repeat(bodyColumn))
  })

  test("error emits a badge-style prefix containing the level", async () => {
    const rows = await log({ content: "boom", level: "error" }).render(ctx)
    const plain = strip(rows[0])
    expect(plain).toContain("error")
    expect(plain).toContain("boom")
  })

  test("log level uses a dim bullet icon as its prefix", async () => {
    const rows = await log({ content: "x", level: "log" }).render(ctx)
    expect(strip(rows[0]).trimEnd()).toBe(" ● x")
  })

  test("wrapped lines indent to align with prefix", async () => {
    const narrow = createCtx({ theme, width: 10 })
    const rows = await log({ content: "one two three four", level: "info" }).render(narrow)
    expect(rows.length).toBeGreaterThan(1)
    const first = strip(rows[0])
    const cont = strip(rows[1])
    expect(first).toMatch(/^ℹ\s+one/)
    // Continuation lines start with spaces (aligned with prefix body).
    expect(cont.startsWith("  ")).toBe(true)
  })

  test("overrides: style=title + custom icon", async () => {
    const rows = await log({
      content: "hi",
      icon: "»",
      level: "info",
      style: "prompt",
    }).render(ctx)
    const plain = strip(rows[0])
    expect(plain.trimEnd()).toBe(" » info hi")
  })
})
