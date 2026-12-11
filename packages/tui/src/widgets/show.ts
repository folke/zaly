import type { Node } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"

import { memo, unwrap } from "../core/reactive.ts"
import { each } from "./each.ts"
import { widget } from "./widget.ts"

export type ShowChildren = () => Node | Node[]
export type ShowGuard = { guard: Reactive<unknown> }
export type ShowBranch = {
  when: Reactive<unknown>
} & (
  | { children: ShowChildren; fallback: ShowChildren }
  | { children: ShowChildren; fallback?: never }
  | { children?: never; fallback: ShowChildren }
)
export type ShowSpec = (ShowGuard | ShowBranch)[]

function isGuard(branch: ShowGuard | ShowBranch): branch is ShowGuard {
  return "guard" in branch
}

/** Conditional fragment rendering every selected branch in declaration order.
 *
 * - `{ guard }` stops evaluation when falsy, retaining earlier selections.
 * - `{ when, children, fallback }` selects children when truthy, otherwise
 *   its local fallback. At least one of children or fallback is required.
 *
 * Only selected factories run. Their nodes and owned resources are disposed
 * when deselected; selecting them again creates fresh instances. Ordinary
 * updates that keep a factory selected reuse its nodes.
 *
 * ```ts
 * show(
 *   { guard: result },
 *   { when: warning, children: () => warningView() },
 *   { when: loading, children: () => spinner(), fallback: () => content() }
 * )
 * ```
 */
export const show = widget((...spec: ShowSpec) => {
  const active = memo(() => {
    const ret: ShowChildren[] = []
    for (const branch of spec) {
      if (isGuard(branch)) {
        if (!unwrap(branch.guard)) break
        continue
      }
      const _if = unwrap(branch.when)
      const fn = _if ? branch.children : branch.fallback
      if (fn) ret.push(fn)
    }
    return ret
  })

  return each({
    children: (branch) => branch(),
    items: active,
  })
})

export const fragment = (...children: Node[]) => show({ children: () => children, when: true })
