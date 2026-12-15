import { stringWidth, stripAnsi } from "@zaly/shared/ansi"
import { describe, expect, test } from "vitest"
import { createCtx } from "../../src/core/ctx.ts"
import { signal } from "../../src/core/reactive.ts"
import { box } from "../../src/widgets/box.ts"
import { show } from "../../src/widgets/show.ts"
import { text } from "../../src/widgets/text.ts"

const ctx = (width: number) => createCtx({ width })

describe("Box — flexWrap", () => {
  test("breaks before shrinking words and includes gaps between lines", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("one two"),
      text("three")
    )
    expect(await node.render(ctx(10))).toEqual(["one two   ", "          ", "three     "])
  })

  test("rowGap overrides gap without changing horizontal spacing", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1, rowGap: 0 },
      text("aaa"),
      text("bbb"),
      text("ccc")
    )
    const renderCtx = ctx(7)
    expect(await node.render(renderCtx)).toEqual(["aaa bbb", "ccc    "])
    node.state.rowGap = 2
    expect(await node.render(renderCtx)).toEqual(["aaa bbb", "       ", "       ", "ccc    "])
  })

  test("columnGap controls wrapping while rowGap falls back to gap", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 2, columnGap: 0 },
      text("aaa"),
      text("bbb"),
      text("ccc")
    )
    expect(await node.render(ctx(6))).toEqual(["aaabbb", "      ", "      ", "ccc   "])
  })

  test("column layouts use rowGap and ignore columnGap", async () => {
    const node = box({ gap: 2, rowGap: 0, columnGap: 9 }, text("a"), text("b"))
    expect(await node.render(ctx(3))).toEqual(["a  ", "b  "])
  })

  test("columnGap participates in fit and intrinsic width for nowrap rows", async () => {
    const node = box(
      { flexDirection: "row", width: "fit", gap: 9, columnGap: 1, rowGap: 9 },
      text("a"),
      text("b")
    )
    expect(await node.getLayout(ctx(10))).toEqual({ minWidth: 3, width: 3 })
    expect(await node.render(ctx(10))).toEqual(["a b"])
  })

  test("exact fits stay on one line and narrower contexts reflow", async () => {
    const node = box({ flexDirection: "row", flexWrap: "wrap", gap: 1 }, text("aaa"), text("bbb"))
    expect(await node.render(ctx(7))).toEqual(["aaa bbb"])
    expect(await node.render(ctx(6))).toEqual(["aaa   ", "      ", "bbb   "])
    expect(await node.render(ctx(7))).toEqual(["aaa bbb"])
  })

  test("hidden and inactive fragment children contribute no gaps", async () => {
    const [visible, setVisible] = signal(false)
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("aaa"),
      text("hidden", { visible: false }),
      show({ children: () => text("bbb"), when: visible }),
      text("ccc")
    )
    const renderCtx = ctx(7)
    expect(await node.render(renderCtx)).toEqual(["aaa ccc"])
    setVisible(true)
    expect(await node.render(renderCtx)).toEqual(["aaa bbb", "       ", "ccc    "])
  })

  test("an oversized child wraps internally without an empty first line", async () => {
    const node = box({ flexDirection: "row", flexWrap: "wrap" }, text("abcdefgh"), text("x"))
    expect(await node.render(ctx(4))).toEqual(["abcd", "efgh", "x   "])
  })

  test("grow weights distribute remaining space within each chosen line", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("aaa", { flexGrow: 1 }),
      text("bb"),
      text("cccc", { flexGrow: 1 })
    )
    expect(await node.render(ctx(8))).toEqual(["aaa   bb", "        ", "cccc    "])
  })

  test("fill children claim slack rather than forcing a whole line", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("left"),
      text("x", { width: "fill" })
    )
    expect(await node.render(ctx(8))).toEqual(["left x  "])
  })

  test("fixed and percentage widths participate in line breaking", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("a", { width: "50%" }),
      text("b", { width: "50%" })
    )
    expect(await node.render(ctx(8))).toEqual(["a       ", "        ", "b       "])
  })

  test("min and max widths constrain preferred item widths", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("a b c", { maxWidth: 3 }),
      text("d", { minWidth: 3 })
    )
    expect(await node.render(ctx(7))).toEqual(["a b d  ", "c      "])
  })

  test("a non-wrapping fit row wraps text within its column without stacking siblings", async () => {
    const node = box(
      { flexDirection: "row", width: "fit", gap: 1 },
      text("Z", { width: 1 }),
      text("one two")
    )
    expect(await node.render(ctx(5))).toEqual(["Z one", "  two"])
  })

  test("fit boxes use the widest wrapped line rather than the unwrapped sum", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", width: "fit", gap: 1 },
      text("aaa"),
      text("bbb")
    )
    expect(await node.render(ctx(6))).toEqual(["aaa", "   ", "bbb"])
  })

  test("a wrapping box can shrink when nested inside another row", async () => {
    const wrapped = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("aaa"),
      text("bbb")
    )
    const node = box({ flexDirection: "row" }, wrapped, text("xx", { width: 2 }))
    expect(await node.render(ctx(6))).toEqual(["aaa xx", "      ", "bbb   "])
  })

  test("multi-line items stay together and chrome reduces the available line width", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", padding: 1, border: "single" },
      text("ab\ncd"),
      text("efg")
    )
    const rows = await node.render(ctx(8))
    expect(rows.map((row) => stripAnsi(row))).toEqual([
      "┌──────┐",
      "│      │",
      "│ ab   │",
      "│ cd   │",
      "│ efg  │",
      "│      │",
      "└──────┘",
    ])
  })

  test("ANSI and wide characters are measured in terminal cells", async () => {
    const node = box(
      { flexDirection: "row", flexWrap: "wrap", gap: 1 },
      text("\x1b[31m你好\x1b[0m"),
      text("界")
    )
    const rows = await node.render(ctx(6))
    expect(rows.map((row) => stripAnsi(row))).toEqual(["你好  ", "      ", "界    "])
    expect(rows.every((row) => stringWidth(row) === 6)).toBe(true)
  })

  test("explicit nowrap retains the existing single-line allocation", async () => {
    const normal = box({ flexDirection: "row", gap: 1 }, text("one two"), text("three"))
    const nowrap = box(
      { flexDirection: "row", flexWrap: "nowrap", gap: 1 },
      text("one two"),
      text("three")
    )
    expect(await nowrap.render(ctx(10))).toEqual(await normal.render(ctx(10)))
  })

  test("zero-width rows with content remain bounded", async () => {
    const node = box({ flexDirection: "row", flexWrap: "wrap", gap: 1 }, text("a"), text("b"))
    expect(await node.render(ctx(0))).toEqual(["", "", ""])
  })

  test("columns ignore flexWrap and empty rows stay empty", async () => {
    expect(await box({ flexWrap: "wrap" }, text("a"), text("b")).render(ctx(3))).toEqual([
      "a  ",
      "b  ",
    ])
    expect(await box({ flexDirection: "row", flexWrap: "wrap" }).render(ctx(0))).toEqual([])
  })
})
