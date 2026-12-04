import type { RenderCtx } from "../core/ctx.ts"
import type { State } from "../core/state.ts"
import type { BorderSpec, TitleAlign } from "../layout/border.ts"
import type { RowItem } from "../layout/flex.ts"
import type { AnyStyle, Style } from "../style/types.ts"
import type { TextContent } from "./text.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { Node } from "../core/node.ts"
import { unwrap, useActiveOwner, withOwner } from "../core/reactive.ts"
import { drawBorder, resolveBorder } from "../layout/border.ts"
import { allocateRow, isFixedWidth, padRow, stackColumn, zipRow } from "../layout/flex.ts"
import { clamp, resolveSize } from "../layout/size.ts"
import { textContent } from "./text.ts"

export type Padding =
  | number
  | readonly [v: number, h: number]
  | readonly [t: number, r: number, b: number, l: number]

export interface BoxStyle extends Style {
  flexDirection?: "row" | "column"
  /** Break row children into lines before flex allocation. Ignored for columns. */
  flexWrap?: "nowrap" | "wrap"
  /** Default spacing on both axes, overridden by columnGap and rowGap. */
  gap?: number
  /** Horizontal spacing between row children. Falls back to gap. */
  columnGap?: number
  /** Vertical spacing between column children or wrapped lines. Falls back to gap. */
  rowGap?: number
  /** Fixed outer height in rows. When unset, the box's height emerges
   *  naturally from its content + padding + border. When set, the
   *  content area is truncated or padded with blank rows to land at
   *  exactly this many rows of *outer* height. Pair with
   *  `verticalAlign` to control which edge is anchored. */
  height?: number
  /** Anchor for the content when `height` truncates or extends.
   *  `"top"` (default) keeps the top edge: extra rows added at the
   *  bottom, overflow truncated from the bottom. `"bottom"` keeps the
   *  bottom edge: extra rows prepended, overflow truncated from the
   *  top. Other CSS-like values (`middle`) are not implemented. */
  verticalAlign?: "top" | "bottom"
  padding?: Padding
  border?: BorderSpec
  borderTitle?: TextContent
  /** Placement of `borderTitle` along the top border. Defaults to `"left"`. */
  borderTitleAlign?: TitleAlign
  /**
   * Style applied to the border glyphs. Either a theme slot name (resolved
   * via the active theme) or an inline `Style`. Defaults to the `"border"`
   * theme slot when a border is drawn.
   */
  borderStyle?: AnyStyle
  /**
   * Style applied to the border title. Defaults to the `"borderTitle"` theme
   * slot when a title is set.
   */
  borderTitleStyle?: AnyStyle
  /** Create a box-owned separator per boundary. Wrapping rows omit it at line breaks. */
  sep?: () => Node
}

export class Box<T extends object = {}> extends Node<BoxStyle & T> {
  #separators = new Set<Node>()
  #owner = useActiveOwner()
  #sepFactory?: () => Node

  constructor(state: State<BoxStyle & T>, ...children: Node[]) {
    super(state, ...children)
    this.on("childremoved", ({ child }) => this.#separators.delete(child))
  }

  #checkSeps(size: number) {
    const factory = this.state.sep
    if (factory !== this.#sepFactory) {
      this.#sepFactory = factory
      for (const node of this.#separators) this.remove(node)
    }
    if (this.#separators.size >= size || !factory) return [...this.#separators]
    const want = size - this.#separators.size
    for (let i = 0; i < want; i++) {
      const n = this.#owner ? withOwner(this.#owner, factory) : factory()
      if (this.#separators.has(n)) throw new Error("Box sep factory returned the same node twice")
      this.#separators.add(n)
      this.add(n)
    }
    return [...this.#separators]
  }

  #layoutNodes(): readonly Node[] {
    const children = layoutNodes(this.children.filter((node) => !this.#separators.has(node)))
    const seps = this.#checkSeps(Math.max(0, children.length - 1))
    return children.flatMap((node, i) => {
      const separator = i > 0 ? seps.at(i - 1) : undefined
      return separator?.visible && separator.layoutNodes.length > 0 ? [separator, node] : [node]
    })
  }

  protected async _render(ctx: RenderCtx): Promise<string[]> {
    const style = this.state

    const [padT, padR, padB, padL] = resolvePadding(style.padding)
    const bchars = resolveBorder(style.border)
    const hasBorder = bchars !== undefined
    const chrome = padL + padR + (hasBorder ? 2 : 0)

    let outer: number
    let contentRows: string[]
    let inner: number

    if (style.width === "fit") {
      // `fit`: render children at the parent's max inner width, measure
      // the natural max-row width, then clamp the box to that. Two-pass
      // — the first pass uses the upper bound as a measuring window,
      // the second re-pads each row to the chosen inner width.
      const upper = Math.max(0, ctx.width - chrome)
      const tentative = await this.#layoutChildren(upper, ctx)
      const natural = tentative.reduce((m, r) => Math.max(m, stringWidth(r)), 0)
      const fit = Math.min(ctx.width, natural + chrome)
      outer = clamp(fit, {
        available: ctx.width,
        max: style.maxWidth,
        min: style.minWidth,
      })
      inner = Math.max(0, outer - chrome)
      contentRows = tentative
    } else {
      const requested = resolveSize(style.width ?? "fill", ctx.width) ?? ctx.width
      outer = clamp(requested, {
        available: ctx.width,
        max: style.maxWidth,
        min: style.minWidth,
      })
      inner = Math.max(0, outer - chrome)
      contentRows = await this.#layoutChildren(inner, ctx)
    }

    const paddedWidth = Math.max(0, outer - (hasBorder ? 2 : 0))

    // Ensure each content row is exactly `inner` cells wide (absorbs slack).
    contentRows = contentRows.map((row) => padRow(row, inner))

    // Horizontal padding.
    if (padL > 0 || padR > 0) {
      const lp = " ".repeat(padL)
      const rp = " ".repeat(padR)
      contentRows = contentRows.map((row) => lp + row + rp)
    }

    // Vertical padding.
    const blank = " ".repeat(paddedWidth)
    const top = Array.from({ length: padT }, () => blank)
    const bot = Array.from({ length: padB }, () => blank)
    let rows = [...top, ...contentRows, ...bot]

    // Fixed-height fit. The `height` field is the outer dimension —
    // border takes its 2 rows out before we measure against the
    // content area; padding is already baked into `rows`. `verticalAlign`
    // decides which end gets clipped (when too tall) or padded (when
    // too short). Default `"top"` matches the natural reading flow.
    if (style.height !== undefined) {
      const innerH = Math.max(0, style.height - (hasBorder ? 2 : 0))
      if (rows.length > innerH) {
        rows = style.verticalAlign === "bottom" ? rows.slice(-innerH) : rows.slice(0, innerH)
      } else if (rows.length < innerH) {
        const filler = Array.from({ length: innerH - rows.length }, () => blank)
        rows = style.verticalAlign === "bottom" ? [...filler, ...rows] : [...rows, ...filler]
      }
    }

    if (bchars) {
      rows = drawBorder(rows, bchars, {
        borderStyle: ctx.style.add(style.borderStyle ?? "border"),
        title: textContent(style.borderTitle, ctx),
        titleAlign: style.borderTitleAlign,
        titleStyle: ctx.style.add(style.borderTitleStyle ?? "borderTitle"),
      })
    }

    const wrap = ctx.style.add(style)
    return rows.map((row) => wrap(row))
  }

  /**
   * Intrinsic content width derived from children (or the explicit
   * `width` when fixed). Lets parent flex containers size this Box
   * without falling back to a measure-render — important for
   * side-effecting children like `Image` whose first render allocates
   * a KGP placement: rendering twice would emit two placements and the
   * second render's `transmitOnce` returns no bytes, so the bytes from
   * the discarded measure pass would be lost.
   *
   * Row direction → bases sum (plus gaps). Wrapping rows need only
   * the widest child's minimum to fit on a line. Column direction →
   * bases max. Both add chrome (padding + border) at the end.
   *
   * Children without `layout()` contribute 0 — the row allocator's
   * render-measure fallback still kicks in for them at allocation
   * time, but their absence here just means this Box reports a
   * smaller intrinsic. That's the safe direction: under-report and
   * let shrink/grow handle slack, never over-report.
   */
  override async layout(ctx: RenderCtx) {
    const s = this.state
    const [, padR, , padL] = resolvePadding(s.padding)
    const chrome = padL + padR + (resolveBorder(s.border) ? 2 : 0)

    // Fixed width wins outright.
    if (isFixedWidth(s.width)) {
      const w = resolveSize(s.width, ctx.width) ?? 0
      return { minWidth: w, width: w }
    }

    const kids = this.#layoutNodes()
    if (kids.length === 0) return { minWidth: chrome, width: chrome }

    const isRow = (s.flexDirection ?? "column") === "row"
    const totalGap = isRow ? (s.columnGap ?? s.gap ?? 0) * Math.max(0, kids.length - 1) : 0

    const wrap = isRow && s.flexWrap === "wrap"
    let widthAcc = 0
    let minAcc = 0
    for (const k of kids) {
      // oxlint-disable-next-line no-await-in-loop
      const l = (await k.getLayout(ctx)) ?? { minWidth: 0, width: 0 }
      if (isRow) {
        widthAcc += l.width
        if (!wrap) minAcc += l.minWidth
        else if (!this.#separators.has(k)) minAcc = Math.max(minAcc, l.minWidth)
      } else {
        widthAcc = Math.max(widthAcc, l.width)
        minAcc = Math.max(minAcc, l.minWidth)
      }
    }

    const minWidth = wrap
      ? Math.min(minAcc, Math.max(0, ctx.width - chrome)) + chrome
      : minAcc + totalGap + chrome
    return { minWidth, width: widthAcc + totalGap + chrome }
  }

  async #layoutChildren(innerWidth: number, ctx: RenderCtx): Promise<string[]> {
    const children = this.#layoutNodes()
    if (children.length === 0) return []
    return (this.state.flexDirection ?? "column") === "row"
      ? this.#layoutRow(children, innerWidth, ctx)
      : this.#layoutColumn(children, innerWidth, ctx)
  }

  /**
   * Row direction — main axis is horizontal. CSS-style flex:
   * each child sizes to its intrinsic content width unless it claims
   * slack via `flexGrow > 0` or `width: "fill"`. Slack distributes by
   * grow weights; deficit distributes by `basis * flexShrink` clamped
   * at each child's `min-content` floor.
   *
   * Sizing strategy per child:
   *   1. Use `node.layout(ctx)` when available. Fixed-width children and
   *      non-fit `fill` children don't need a measurement render either.
   *   2. If a natural width is still needed, render at innerWidth and
   *      measure the widest row. Node caches measurement and paint widths.
   *
   * Wrapping chooses lines from constrained preferred widths before
   * allocating flex space independently on each line. Fill children have
   * a zero basis (subject to minima), so growth does not force a line break.
   * In `fit` mode the allocator's available is capped at the natural sum.
   */
  async #layoutRow(
    children: readonly Node[],
    innerWidth: number,
    ctx: RenderCtx
  ): Promise<string[]> {
    const gap = this.state.columnGap ?? this.state.gap ?? 0
    const rowGap = this.state.rowGap ?? this.state.gap ?? 0
    const fit = this.state.width === "fit"
    const wrap = this.state.flexWrap === "wrap"
    const intrinsics = await Promise.all(children.map((c) => c.getLayout(ctx)))
    const measureRows = await Promise.all(
      children.map((c, i) => {
        const width = c.state.width
        if (intrinsics[i] !== undefined || isFixedWidth(width) || (!fit && width === "fill"))
          return Promise.resolve(undefined)
        return c.render({ ...ctx, width: innerWidth })
      })
    )
    const naturals = children.map((c, i) => {
      // A fixed `state.width` is what the allocator will actually
      // assign this child — use it directly so the fit-mode
      // `allocAvailable` sum below matches what we'll consume. Falling
      // back to intrinsic when there's no override under-reports a
      // child like `text("x", { width: 2 })` and shrinks every sibling
      // by the missing cells.
      if (isFixedWidth(c.state.width)) {
        return resolveSize(c.state.width, innerWidth) ?? 0
      }
      const intr = intrinsics[i]
      if (intr) return intr.width
      return (measureRows[i] ?? []).reduce((m, r) => Math.max(m, stringWidth(r)), 0)
    })
    const items: RowItem[] = children.map((c, i) => {
      const s = c.state
      return {
        flexGrow: s.flexGrow,
        flexShrink: s.flexShrink,
        intrinsicMin: wrap
          ? Math.min(intrinsics[i]?.minWidth ?? 0, innerWidth)
          : intrinsics[i]?.minWidth,
        maxWidth: s.maxWidth,
        minWidth: s.minWidth,
        natural: naturals[i],
        width: s.width,
      }
    })
    const preferred = items.map((item, i) =>
      clamp(item.width === "fill" ? 0 : naturals[i], {
        available: innerWidth,
        max: item.maxWidth,
        min: Math.max(item.intrinsicMin ?? 0, resolveSize(item.minWidth, innerWidth) ?? 0),
      })
    )
    const lines: number[][] = [[]]
    let used = 0
    for (let i = 0; i < children.length; i++) {
      if (this.#separators.has(children[i])) continue
      const separator = i > 0 && this.#separators.has(children[i - 1]) ? i - 1 : undefined
      let line = lines.at(-1)!
      const spacing = separator === undefined ? gap : gap * 2 + preferred[separator]
      if (wrap && line.length > 0 && used + spacing + preferred[i] > innerWidth) {
        line = []
        lines.push(line)
        used = 0
      }
      if (line.length > 0 && separator !== undefined) {
        used += gap + preferred[separator]
        line.push(separator)
      }
      used += (line.length > 0 ? gap : 0) + preferred[i]
      line.push(i)
    }

    const rows = await Promise.all(
      lines.map(async (line) => {
        const natural =
          line.reduce((sum, i) => sum + naturals[i], 0) + gap * Math.max(0, line.length - 1)
        const available = fit ? natural : innerWidth
        const allocAvailable = wrap ? Math.min(innerWidth, available) : available
        const widths = allocateRow(
          line.map((i) => items[i]),
          { contentWidth: allocAvailable, gap }
        )
        // Reuse a measurement render when its width matches the final allocation.
        const childRows = await Promise.all(
          line.map((i, j) => {
            const cached = measureRows[i]
            return cached !== undefined && widths[j] === innerWidth
              ? Promise.resolve(cached)
              : children[i].render({ ...ctx, width: widths[j] })
          })
        )
        const padded = childRows.map((child, i) => child.map((row) => padRow(row, widths[i])))
        return zipRow(padded, { gap, widths })
      })
    )
    if (!wrap) return rows[0]
    const target = fit
      ? rows.reduce(
          (max, line) => line.reduce((width, row) => Math.max(width, stringWidth(row)), max),
          0
        )
      : innerWidth
    return stackColumn(
      rows.map((line) => line.map((row) => padRow(row, target))),
      { gap: rowGap, width: target }
    )
  }

  /**
   * Column direction — main axis is vertical, cross axis horizontal.
   * Per CSS `align-items: stretch` (default), children with no
   * explicit `width` fill the cross axis. A child with a fixed `width`
   * (number / `Pct`) takes that width as its cross-axis size, with the
   * leftover padded as right slack (default `flex-start`). `min`/`max`
   * clamp the resolved width.
   *
   * In fit-mode (`width: "fit"`), the cross-axis target shrinks to the
   * widest child row instead of stretching to `innerWidth` — symmetric
   * to how row-direction caps allocator-available at the natural sum.
   */
  async #layoutColumn(
    children: readonly Node[],
    innerWidth: number,
    ctx: RenderCtx
  ): Promise<string[]> {
    const gap = this.state.rowGap ?? this.state.gap ?? 0
    const widths = children.map((c) => {
      const s = c.state
      const fixed = isFixedWidth(s.width) ? resolveSize(s.width, innerWidth) : undefined
      const w = fixed ?? innerWidth
      return clamp(w, { available: innerWidth, max: s.maxWidth, min: s.minWidth })
    })
    const childRows = await Promise.all(
      children.map((c, i) => c.render({ ...ctx, width: widths[i] }))
    )
    const target =
      this.state.width === "fit"
        ? childRows.reduce((m, rows) => rows.reduce((mm, r) => Math.max(mm, stringWidth(r)), m), 0)
        : innerWidth
    // Pad each child's rows to the cross-axis target. For full-stretch
    // children this absorbs natural-row slack; for fixed-width
    // children it adds right-side slack (default `flex-start`
    // alignment). `stackColumn`'s contract requires uniform width.
    const padded = childRows.map((rows) => rows.map((row) => padRow(row, target)))
    return stackColumn(padded, { gap, width: target })
  }
}

type Child = Node | false | null | undefined

/**
 * Factory for `Box`. The style object is required (use `{}` if you don't
 * need any styling) — the previous style-less overload caused TS to fail
 * to discriminate between a Node child and an inferred-empty-state node
 * like `WidgetNode`. Pass `box({}, child1, child2)` for un-styled boxes.
 *
 * Falsy children (`false`, `null`, `undefined`) are filtered out, enabling
 * conditional JSX-like composition: `box({}, cond && child)`.
 */
export function box(style: State<BoxStyle>, ...children: Child[]): Box {
  return new Box(style, ...children.filter((c): c is Node => !!c))
}

/**
 * Flatten fragment nodes (those that implement the `layoutChildren`
 * protocol — `show`, `errorBoundary`, `suspense`) into their currently
 * active leaves. Recursive: a fragment whose `layoutChildren()`
 * itself contains fragments unfolds completely.
 *
 * The fragment Node still lives in the tree (mounted, propagating
 * invalidates) — layout just sees through it so its children share
 * the parent box's flex distribution, gap, and cross-axis sizing
 * instead of collapsing into a single slot.
 */
function layoutNodes(children: readonly Node[]): readonly Node[] {
  return children.flatMap((c) => c.layoutNodes).filter((c) => unwrap(c.state.visible) ?? true)
}

function resolvePadding(p: Padding | undefined): [t: number, r: number, b: number, l: number] {
  if (p === undefined) return [0, 0, 0, 0]
  if (typeof p === "number") return [p, p, p, p]
  if (p.length === 2) return [p[0], p[1], p[0], p[1]]
  return [p[0], p[1], p[2], p[3]]
}
