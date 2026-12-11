import type { Node } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"
import type { Text, TextCtx } from "./text.ts"

import { createNode, memo, onCleanup, unwrap } from "../core/reactive.ts"
import { text } from "./text.ts"

export type Props = Record<string, unknown>

/**
 * A widget factory: takes some args, returns a `Node`.
 *
 * The default `A = never[]` makes the *bare* `Widget` the universal
 * "any widget" type — the `(...args: never[]) => Node` idiom. Every
 * concrete factory (zero-arg, `state + ...children`, single-props) is
 * assignable to it, so it works both as the `widget()` constraint and
 * as a stored value type (`details?: Widget`, invoked zero-arg). Supply
 * `A` explicitly for a precise signature: `Widget<[State<LogState>]>`.
 */
export type Widget<A extends unknown[] = never[], N extends Node = Node> = (...args: A) => N

export type WidgetFactory<P extends Props = {}, N extends Node = Node> =
  | {
      widget: Widget<[Readonly<P>], N>
      render?: never
    }
  | {
      widget?: never
      render: (props: Readonly<P>, ctx: TextCtx) => string
      visible?: (props: Readonly<P>) => Reactive<boolean>
      dispose?: (props: Readonly<P>) => void
    }
  | Widget<[Readonly<P>], N>

export type PropsOf<T> = T extends { widget: infer W }
  ? PropsOf<W>
  : T extends { render: infer R }
    ? PropsOf<R>
    : T extends (props: infer P, ...args: never[]) => unknown
      ? P
      : never

export type NodeOf<T> = T extends { widget: infer W }
  ? NodeOf<W>
  : T extends { render: unknown }
    ? Text
    : T extends (...args: never[]) => infer N
      ? N
      : never

// Existing function form—including generic functions.
// Object form producing a node: preserve its exact factory type.
export function widget<T extends Widget>(factory: T | { widget: T; render?: never }): T

// Render shorthand always produces Text.
export function widget<P extends Props>(factory: {
  widget?: never
  render: (props: Readonly<P>, ctx: TextCtx) => string
  visible?: (props: Readonly<P>) => Reactive<boolean>
  dispose?: (props: Readonly<P>) => void
}): Widget<[Readonly<P>], Text>

// A factory whose branch isn't known statically.
export function widget<P extends Props, N extends Node>(
  factory: WidgetFactory<P, N>
): Widget<[Readonly<P>], N | Text>

// Heterogeneous factory unions may return different concrete node types.
export function widget<P extends Props>(factory: WidgetFactory<P>): Widget<[Readonly<P>]>

export function widget(input: Widget | WidgetFactory<never>): Widget {
  let factory: Widget

  if (typeof input === "function") {
    factory = input
  } else if (input.widget) {
    factory = input.widget
  } else {
    const render = input.render
    const visible = input.visible
    factory = (props: never) => {
      if (input.dispose) onCleanup(() => input.dispose?.(props))
      return text((ctx) => render(props, ctx), {
        visible: visible ? memo(() => unwrap(visible(props))) : undefined,
      })
    }
  }

  return (...args: never[]) => createNode(() => factory(...args))
}
