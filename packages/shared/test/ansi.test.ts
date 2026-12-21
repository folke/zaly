import { describe, expect, test } from "vitest"
import {
  fitAnsi,
  hasAnsi,
  sliceAnsi,
  splitAnsi,
  stringWidth,
  stripAnsi,
  stripTextAnchors,
  textAnchor,
  textAnchors,
  truncateAnsi,
  wrapAnsi,
} from "../src/ansi.ts"

describe("ANSI primitives", () => {
  test("stringWidth ignores APC escape payloads", () => {
    expect(stringWidth("\x1b_image-data\x1b\\hello")).toBe(5)
  })

  test("stripAnsi removes control sequences", () => {
    const text = "\x1b]8;;https://example.com\x07\x1b[31mred\x1b[0m\x1b[2K\x1b_hidden\x1b\\"
    expect(stripAnsi(text)).toBe("red")
  })

  test("stripAnsi keepStyles preserves SGR but drops other controls", () => {
    expect(stripAnsi("\x1b[31mred\x1b[2K\x1b[0m", { keepStyles: true })).toBe("\x1b[31mred\x1b[0m")
  })

  test("sliceAnsi preserves APC payloads while slicing visible cells", () => {
    expect(sliceAnsi("\x1b_apc\x1b\\abcdef", 1, 4)).toBe("\x1b_apc\x1b\\bcd")
  })

  test("wrapAnsi preserves line-local APC payloads", () => {
    expect(wrapAnsi("\x1b_a\x1b\\hello world", 5, { mode: "char" }).split("\n")[0]).toBe(
      "\x1b_a\x1b\\hello"
    )
  })

  test("hasAnsi detects SGR escapes only", () => {
    expect(hasAnsi("\x1b[31mred")).toBe(true)
    expect(hasAnsi("\x1b[2Kclear")).toBe(false)
  })

  test("truncateAnsi and fitAnsi size strings to visible width", () => {
    expect(truncateAnsi("abcdef", 4)).toBe("abc…")
    expect(fitAnsi("abc", 5)).toBe("abc  ")
    expect(fitAnsi("abc", 3)).toBe("abc")
    expect(fitAnsi("abcdef", 4)).toBe("abc…")
  })
})

describe("splitAnsi", () => {
  test("splits plain strings", () => {
    expect(splitAnsi("a\nb\n")).toEqual(["a", "b", ""])
  })

  test("closes and reopens foreground across lines", () => {
    expect(splitAnsi("\x1b[31mfoo\nbar\x1b[0m")).toEqual([
      "\x1b[31mfoo\x1b[39m",
      "\x1b[31mbar\x1b[0m",
    ])
  })

  test("closes and reopens multiple styles across lines", () => {
    expect(splitAnsi("\x1b[31;44mfoo\nbar\x1b[0m")).toEqual([
      "\x1b[31m\x1b[44mfoo\x1b[49m\x1b[39m",
      "\x1b[31m\x1b[44mbar\x1b[0m",
    ])
  })

  test("preserves non-color sgr state across lines", () => {
    expect(splitAnsi("\x1b[1mfoo\nbar\x1b[22m")).toEqual([
      "\x1b[1mfoo\x1b[22m",
      "\x1b[1mbar\x1b[22m",
    ])
  })

  test("keeps explicit line-ending reset", () => {
    expect(splitAnsi("\x1b[31mfoo\x1b[39m\nbar")).toEqual(["\x1b[31mfoo\x1b[39m", "bar"])
  })

  test("keeps plain text content", () => {
    expect(splitAnsi("\x1b[31mfoo\nbar\x1b[0m").map((row) => stripAnsi(row))).toEqual([
      "foo",
      "bar",
    ])
  })
})

describe("text position anchors", () => {
  test("are zero-width and can be removed without removing styles", () => {
    const text = `\x1b[31m中${textAnchor(42)}🙂x\x1b[0m`
    expect(stringWidth(text)).toBe(5)
    expect(textAnchors(text)).toEqual([{ column: 2, id: 42 }])
    expect(stripTextAnchors(text)).toBe("\x1b[31m中🙂x\x1b[0m")
    expect(stripAnsi(text)).toBe("中🙂x")
  })

  test("slices retain anchors only when their following cell is included", () => {
    const text = `ab${textAnchor(7)}cdef`
    expect(textAnchors(sliceAnsi(text, 0, 2))).toEqual([])
    expect(textAnchors(sliceAnsi(text, 2, 5))).toEqual([{ column: 0, id: 7 }])
    expect(textAnchors(sliceAnsi(text, 1, 4))).toEqual([{ column: 1, id: 7 }])
    expect(textAnchors(sliceAnsi(text, 3))).toEqual([])
    expect(stripAnsi(sliceAnsi(text, 1, 4))).toBe("bcd")
  })

  test("slicing styled wide text preserves the actual rendered column", () => {
    const clean = "\x1b[32ma中🙂z\x1b[0m"
    const marked = `\x1b[32ma中${textAnchor(3)}🙂z\x1b[0m`
    for (const start of [0, 1, 2, 3]) {
      const slice = sliceAnsi(marked, start)
      expect(stripAnsi(slice)).toBe(stripAnsi(sliceAnsi(clean, start)))
      expect(textAnchors(slice)).toEqual([
        { column: stringWidth(sliceAnsi(clean, start, 3)), id: 3 },
      ])
    }
  })

  test("multiple anchors retain their relative positions", () => {
    const text = `${textAnchor(1)}a${textAnchor(2)}bc${textAnchor(3)}d`
    expect(textAnchors(sliceAnsi(text, 1, 4))).toEqual([
      { column: 0, id: 2 },
      { column: 2, id: 3 },
    ])
  })

  test("anchor-aware slicing does not duplicate image payloads", () => {
    const apc = "\x1b_image-data\x1b\\"
    const text = sliceAnsi(`${apc}ab${textAnchor(4)}cd`, 1, 4)
    expect(text.split(apc)).toHaveLength(2)
    expect(textAnchors(text)).toEqual([{ column: 1, id: 4 }])
    expect(stripAnsi(text)).toBe("bcd")
  })

  test("wrapping and splitting keep anchors on their own rows", () => {
    const rows = splitAnsi(wrapAnsi(`\x1b[31mab${textAnchor(6)}c def\x1b[0m`, 3))
    expect(textAnchors(rows[0])).toEqual([{ column: 2, id: 6 }])
    expect(rows.slice(1).flatMap(textAnchors)).toEqual([])
  })
})
