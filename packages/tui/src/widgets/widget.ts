import type { Node } from "../core/node.ts"

import { createNode } from "../core/reactive.ts"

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

/**
 * Declare a widget factory with its own ownership scope, disposed when the
 * returned node unmounts. Factories retain their exact type and must return a Node.
 *
 * The factory body runs **once** at construction. Reactive content lives
 * in leaf thunks (`text(({ style }) => …)`), not by re-running the body
 * — this is the Solid model, not React's. `ctx` is therefore unavailable
 * inside the factory; reach for it inside leaf thunks where it belongs.
 *
 * ```ts
 * const status = widget((props: { level: "ok" | "warn"; msg: string }) =>
 *   text(({ style }) => `${style.bold[props.level]("●")} ${style.dim(props.msg)}`),
 * )
 *
 * status({ level: "ok", msg: "all systems nominal" })
 * ```
 */
export function widget<T extends Widget>(fn: T): T {
  return ((...args: Parameters<T>) => createNode(() => fn(...args))) as T
}
