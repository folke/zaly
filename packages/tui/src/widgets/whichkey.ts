import type { Node } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"
import type { ActionFilter, Actions } from "../input/actions.ts"
import type { VimMode } from "../vim/types.ts"

import { memo, onCleanup, signal, unwrap } from "../core/reactive.ts"
import { box } from "./box.ts"
import { each } from "./each.ts"
import { text } from "./text.ts"
import { widget } from "./widget.ts"

export type WhichKeyProps = {
  filter?: Reactive<ActionFilter>
  node?: Node
  /** Override the focused input's mode when showing bindings for another context. */
  mode?: Reactive<VimMode | undefined>
  labels?: Partial<Record<string, string>>
}

export const whichKey = widget((props: WhichKeyProps, ...children: Node[]) => {
  const filter = props.filter ?? { hidden: false }
  const labels = props.labels ?? {}

  const ac = new AbortController()
  onCleanup(() => ac.abort())

  let actions: Actions | undefined
  const [gen, setGen] = signal(0)
  const update = () => setGen((g) => g + 1)

  if (props.node) props.node.once("mount", update, { signal: ac.signal })

  const getWk = memo(() => {
    gen() // track
    return (
      actions?.whichKey({
        filter: unwrap(filter),
        mode: props.mode === undefined ? undefined : unwrap(props.mode),
        node: props.node,
      }) ?? []
    )
  })

  return box(
    {
      flexDirection: "row",
      flexWrap: "wrap",
      sep: memo(() => text(({ style }) => style.delim(" • "))),
    },
    ...children,
    each({
      children: (a) =>
        text(({ style: s }) => {
          const bo = s.syntaxDelimiter.dim("<")
          const bc = s.syntaxDelimiter.dim(">")
          const name = s.muted(labels[a.id] ?? a.desc ?? a.cmd ?? a.id)
          const keys = a.keys
            .map((k) =>
              k.includes("<") && k.includes(">")
                ? s.syntaxSpecial.dim(k)
                : bo + s.syntaxSpecial.dim(k) + bc
            )
            .join(s.delim.dim("/"))
          return `${keys} ${name.toLowerCase()}`
        }),
      items: getWk,
    })
  ).once(
    "mount",
    (_, t) => {
      const a = t.ctx?.actions
      t.ctx?.input.events.on("focus", update, { signal: ac.signal })
      t.ctx?.input.events.on("blur", update, { signal: ac.signal })
      if (a) {
        actions = a.on("change", update, { signal: ac.signal })
        update()
      }
    },
    { signal: ac.signal }
  )
})
