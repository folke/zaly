// oxlint-disable unicorn/no-await-expression-member
import { readFileSync } from "node:fs"
import sharp from "sharp"
import { describe, expect, test } from "vitest"
import { resolveSvgValue, standaloneMermaidSvg } from "../../src/markdown/mermaid-svg.ts"
import { mermaidImage, mermaidPalette } from "../../src/markdown/mermaid.ts"
import { replaceMermaid } from "../../src/markdown/utils.ts"
import { defaultTheme } from "../../src/themes/default.ts"
import { terminalTheme } from "../../src/themes/system.ts"

const diagram = "flowchart LR\nA[Start] --> B[End]"

describe("closed Mermaid fences", () => {
  test.each(["```", "~~~", "````"])("collects %s fences and metadata", (fence) => {
    const source = `${fence}mermaid title="Diagram"\n${diagram}\n${fence}`
    const blocks: unknown[] = []
    expect(
      replaceMermaid(source, (block) => {
        blocks.push(block)
        return "IMAGE"
      })
    ).toBe("IMAGE")
    expect(blocks).toEqual([{ code: diagram, meta: { language: "mermaid", title: "Diagram" } }])
  })

  test.each([
    "```mermaid\nflowchart LR\nA --> B",
    "````text\n```mermaid\nA --> B\n```\n````",
    "```js\nconst mermaid = true\n```",
    "inline `mermaid`",
    "<pre>\n```mermaid\nA --> B\n```\n</pre>",
    "<!--\n```mermaid\nA --> B\n```\n-->",
    "<code>\n~~~mermaid\nA --> B\n~~~",
    "`literal\n~~~mermaid\nA --> B\n~~~\ntext`",
    "    ```mermaid\n    A --> B\n    ```",
  ])("leaves incomplete, nested, and unrelated code intact: %s", (source) => {
    expect(replaceMermaid(source, () => "BAD")).toBe(source)
  })

  test("handles CRLF, multiple blocks, and longer closing fences", () => {
    const source = "before\r\n```mermaid\r\nA --> B\r\n````\r\nafter\n~~~mermaid\nx\n~~~"
    const blocks: string[] = []
    expect(
      replaceMermaid(source, ({ code }) => {
        blocks.push(code)
        return "IMAGE"
      })
    ).toBe("before\r\nIMAGE\nafter\nIMAGE")
    expect(blocks).toEqual(["A --> B", "x"])
  })
})

describe("Pele SVG adapter", () => {
  test("resolves aliases and nested fallbacks without evaluating quoted text", () => {
    const vars = new Map([["--a", "var(--b, rgb(1, 2, 3))"]])
    expect(resolveSvgValue("var(--a)", vars)).toBe(" rgb(1, 2, 3)")
    expect(resolveSvgValue('"var(--a)"', vars)).toBe('"var(--a)"')
    expect(resolveSvgValue("var(--missing,var(--also-missing,#abcdef))", vars)).toBe("#abcdef")
  })

  test("rejects cycles, unknown variables, unbalanced syntax, and expansion bombs", () => {
    expect(() =>
      resolveSvgValue(
        "var(--a)",
        new Map([
          ["--a", "var(--b)"],
          ["--b", "var(--a)"],
        ])
      )
    ).toThrow()
    expect(() => resolveSvgValue("var(--missing)", new Map())).toThrow()
    expect(() => resolveSvgValue("var(--a", new Map())).toThrow()
    const vars = new Map([["--v0", ""]])
    for (let i = 1; i < 20; i++) vars.set(`--v${i}`, `var(--v${i - 1})var(--v${i - 1})`)
    expect(() => resolveSvgValue("var(--v19)", vars)).toThrow("expansion limit")
  })

  test("resolves attributes and styles, promotes radii, and preserves labels and XML", () => {
    const svg =
      '<svg style="--_fg:var(--pele-fg,#000);--_r:var(--pele-radius,4px)"><rect style="rx:var(--_r);fill:var(--_fg)"/><text fill="var(--_fg)">var(--_fg) &amp; text</text></svg>'
    const result = standaloneMermaidSvg(svg, { "--pele-fg": "#123456" })
    expect(result).toContain("fill:#123456")
    expect(result).toContain('rx="4"')
    expect(result).toContain('fill="#123456"')
    expect(result).toContain(">var(--_fg) &amp; text</text>")
    expect(result).not.toContain('style="--')
  })

  test("edge labels are unboxed with transparent padding in connector lines", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><g class="pele-edges" stroke="#ff0000" stroke-width="2"><path d="M0 50 L100 50"/></g><g class="pele-edge-label" data-id="edge1"><rect x="40" y="40" width="20" height="20" fill="#222436"/><text x="50" y="55" text-anchor="middle">X</text></g><g class="pele-node not-pele-edge-label"><rect x="10" y="10" width="10" height="10" fill="#123456"/></g></svg>'
    const result = standaloneMermaidSvg(svg, {})
    expect(result).toContain('<g class="pele-edge-label" data-id="edge1"><text')
    expect(result).toContain('mask="url(#zaly-label-gaps)"')
    expect(result).toContain('x="36" y="36" width="28" height="28"')
    expect(result).toContain(
      '<g class="pele-node not-pele-edge-label"><rect x="10" y="10" width="10" height="10"'
    )
    const pixels = await sharp(Buffer.from(result)).ensureAlpha().raw().toBuffer()
    const pixel = (x: number, y: number) => [
      ...pixels.subarray((y * 100 + x) * 4, (y * 100 + x + 1) * 4),
    ]
    expect(pixel(20, 50)).toEqual([255, 0, 0, 255])
    expect(pixel(38, 50)[3]).toBe(0)
    expect(pixel(15, 15)).toEqual([0x12, 0x34, 0x56, 255])
  })

  test("rejects unsupported SVG features and scoped properties", () => {
    expect(() => standaloneMermaidSvg("<svg><foreignObject/></svg>", {})).toThrow()
    expect(() =>
      standaloneMermaidSvg('<svg><rect style="--x:red;fill:var(--x)"/></svg>', {})
    ).toThrow()
    expect(() =>
      standaloneMermaidSvg('<svg><rect fill="color-mix(in srgb,red,blue)"/></svg>', {})
    ).toThrow()
  })
})

describe("rendering", () => {
  test.each([
    diagram,
    "sequenceDiagram\nAlice->>Bob: Hello",
    "classDiagram\nAnimal <|-- Duck",
    "erDiagram\nCUSTOMER ||--o{ ORDER : places",
    'pie\n"One" : 1\n"Two" : 2',
    'flowchart TD\nA["var(--literal)"] --> B[End]',
  ])("renders rasterizable self-contained SVG: %s", async (source) => {
    const path = await mermaidImage(source, defaultTheme, 60)
    const svg = readFileSync(path, "utf8")
    expect(svg).toContain("<svg ")
    expect(svg.match(/<[^>]+>/g)?.some((tag) => tag.includes("var("))).toBe(false)
    const metadata = await sharp(path).metadata()
    expect(metadata.width).toBeGreaterThan(0)
    expect(metadata.height).toBeGreaterThan(0)
    const png = await sharp(path).png().toBuffer()
    expect(png.length).toBeGreaterThan(0)
  })

  test("scales the whole native layout rather than enlarging fonts without padding", async () => {
    const source = "flowchart TD\nA[Capture in Mind] --> B[Move to Tasks]"
    const { renderAsync } = await import("pele/lazy")
    const native = await renderAsync(source, {
      autoDirection: false,
      fontFamily: "sans-serif",
      fontFamilyMono: "monospace",
      fontSize: 16,
      maxWidth: 80 * 8,
      responsive: false,
    })
    const path = await mermaidImage(source, defaultTheme, 80)
    const svg = readFileSync(path, "utf8")
    const metadata = await sharp(path).metadata()
    expect(metadata.width).toBe(Math.ceil(native.width * 3))
    expect(metadata.height).toBe(Math.ceil(native.height * 3))
    expect(svg).toContain(`viewBox="0 0 ${native.width} ${native.height}"`)
    expect(svg).toContain("font:16px")
    expect(svg).toContain(">Capture in Mind<")
    expect(svg).toContain(">Move to Tasks<")
  })

  test("rasterized palette colors are correct and native-only themes have a usable fallback", async () => {
    const theme = { ...defaultTheme, ui: { bg: "#123456" as const } }
    const path = await mermaidImage(diagram, theme, 80)
    const pixels = await sharp(path).ensureAlpha().raw().toBuffer()
    expect(pixels.includes(Buffer.from([0x12, 0x34, 0x56, 0xff]))).toBe(true)
    const native = await mermaidImage(diagram, terminalTheme(), 80)
    expect((await sharp(native).png().toBuffer()).length).toBeGreaterThan(0)
  })

  test("cache identity includes palette and available width but ignores unrelated theme slots", async () => {
    const first = mermaidImage(diagram, defaultTheme, 80)
    expect(mermaidImage(diagram, defaultTheme, 80)).toBe(first)
    expect(await mermaidImage(diagram, { ...defaultTheme, syntaxBracket: "red" }, 80)).toBe(
      await first
    )
    expect(await mermaidImage(diagram, { ...defaultTheme, primary: "#abcdef" }, 80)).not.toBe(
      await first
    )
    expect(await mermaidImage(diagram, defaultTheme, 30)).not.toBe(await first)
    expect(mermaidPalette(defaultTheme)["--pele-fg"]).toMatch(/^#/)
  })

  test("limits input and falls back on invalid or unsupported diagrams", async () => {
    await expect(mermaidImage("x".repeat(20_001), defaultTheme, 80)).rejects.toThrow("too large")
    await expect(mermaidImage("flowchart LR\nA -->", defaultTheme, 80)).rejects.toBeDefined()
    await expect(mermaidImage("zenuml\nA", defaultTheme, 80)).rejects.toBeDefined()
    await expect(mermaidImage(diagram, defaultTheme, NaN)).rejects.toThrow("width")
  })

  test("does not emit external links or images", async () => {
    const path = await mermaidImage(`${diagram}\nclick A "https://example.com"`, defaultTheme, 80)
    expect(readFileSync(path, "utf8")).not.toMatch(/<(?:image|a)\b/)
  })
})
