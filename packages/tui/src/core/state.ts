import type { Size } from "../layout/size.ts"
import type { Style } from "../style/types.ts"
import type { Reactive } from "./reactive.ts"

/**
 * Fields every Node reads off its state. Widget state types should
 * extend this (directly or transitively via `Style`, which extends
 * `BaseState`) so the base behaviour wires up automatically.
 *
 *   - `visible: false` suppresses rendering with zero layout footprint.
 *     Accepts a `Reactive<boolean>` — pass a signal accessor to toggle
 *     visibility from shared state. `Node.render` unwraps it at render
 *     time so the subscription goes through the usual tracking ctx.
 */
interface BaseState extends FlexState, LayoutState {
  /** Sticky nodes stay at the bottom of the stream and don't scroll up with the rest of the content. */
  sticky?: boolean
  /** Consecutive visible stream blocks with the same group share a zero-based groupIdx. */
  group?: Reactive<string | undefined>
}

export type State<T extends object = object> = T & BaseState

/** Widget state mixin: `Style` (fg/bg/attrs) plus `BaseState`
 *  (visibility + any future framework-level state fields). Widget state
 *  interfaces extend this so base-state concerns and pure styling stay
 *  cleanly separated at the type level without each widget having to
 *  compose the two manually. */
export type StyleState = Style<false>

export interface LayoutState {
  visible?: Reactive<boolean>
}

/**
 * Fields a flex-row child contributes to the allocator. Widget state
 * types that want to participate in `flexDirection: "row"` layout
 * (Box, Text, and anything else where per-child sizing makes sense)
 * extend this interface.
 *
 * `allocateRow` reads these fields off each child's `state` — having
 * them in one shared shape means widgets opt in explicitly without
 * Box's row code needing per-widget casts.
 */
export interface FlexState {
  /**
   * Requested width in terminal columns, subject to `minWidth` and `maxWidth`.
   *
   * - A number (e.g. `20`) requests a fixed number of columns.
   * - A percentage (e.g. `"50%"`) requests that fraction of the parent's
   *   inner width, rounded down. `"100%"` requests the entire inner width,
   *   not what's left after siblings and gaps. In a row, numbers and
   *   percentages don't grow or shrink, so `"100%"` can overflow with siblings.
   * - `"fill"` takes a share of the remaining width in a row after sibling
   *   base widths and gaps are accounted for. Multiple growing children
   *   share that space by `flexGrow` (`"fill"` defaults to weight 1).
   * - `"fit"` lets the widget size itself to its content instead of stretching.
   *   In a row, it starts at its natural width and can shrink to its minimum
   *   (or grow if you set `flexGrow`).
   * - Omitted: a row uses the child's natural width as its starting point.
   *   Outside a row, the default depends on the widget: a `box` stretches
   *   to the available width, while plain text takes only the space it needs.
   *
   * For a fixed-width label next to a flexible body, use `20` and `"fill"`,
   * not `20` and `"100%"`.
   */
  width?: Size
  /** Floor for allocated width. Combined with the node's intrinsic
   *  `Layout.minWidth` — the larger of the two wins. */
  minWidth?: Size
  /** Ceiling for allocated width. */
  maxWidth?: Size
  /** Weight used to distribute remaining space. Higher weight = more
   *  growth. Unset children default to weight 1 if requested `"fill"`. */
  flexGrow?: number
  /** Weight used to distribute the deficit when sibling bases exceed
   *  available width. Higher weight shrinks more aggressively. Defaults
   *  to `1` (CSS `flex-shrink`). Set to `0` to opt out of shrinking. */
  flexShrink?: number
}

export interface Layout {
  width: number
  minWidth: number
}
