import type { Node } from "../core/node.ts"
import type { RenderLayout } from "../renderer/renderer.ts"

import { memo, useContext } from "../core/reactive.ts"
import { RenderContext } from "../core/render.ts"
import { each } from "./each.ts"
import { widget } from "./widget.ts"

export type ResponsiveQuery = {
  when: (layout: RenderLayout) => boolean
  children: () => Node | Node[]
  fallback?: () => Node | Node[]
}

export const responsive = widget((...queries: ResponsiveQuery[]) => {
  const ctx = useContext(RenderContext)

  const items = memo(() => {
    const l = ctx?.layout
    for (const q of queries) {
      const c = l && q.when(l) ? q.children : q.fallback
      if (c) return [c]
    }
    return []
  })

  return each({
    children: (c) => c(),
    items,
  })
})
