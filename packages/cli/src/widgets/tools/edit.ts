import type { EditTool } from "@zaly/agent"
import type { ToolRenderer } from "./registry.ts"

import { prettyPath } from "@zaly/shared"
import { memo, toAccessor } from "@zaly/tui"
import { diff } from "@zaly/tui/widgets/diff"
import { show } from "@zaly/tui/widgets/show"
import { fileCall } from "./default.ts"

/** Render patch-backed edits and legacy full-content snapshots through the
 *  same full-file syntax-highlighting path. */
export const editRenderer: ToolRenderer<EditTool> = {
  call: fileCall,
  result(props) {
    const path = memo(() => {
      const p = props.result?.meta?.path ?? props.params.path
      return p ? prettyPath(p) : "unknown path"
    })
    const original = toAccessor(() => props.result?.meta?.original ?? "")
    return show(
      {
        use: () =>
          diff({
            original,
            patch: toAccessor(() => props.result?.meta?.patch ?? ""),
            path,
          }),
        when: toAccessor(() => props.result?.meta?.patch !== undefined),
      },
      () =>
        diff({
          modified: toAccessor(() => props.result?.meta?.content ?? ""),
          original,
          path,
        })
    )
  },
}
