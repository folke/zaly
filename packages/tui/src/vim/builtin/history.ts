import type { VimContext } from "../types.ts"

import { restoreRedo } from "../editing/history.ts"

export function redo(ctx: VimContext): void {
  for (let i = 0; i < ctx.count; i++) {
    if (!ctx.buf.saveHistory().redo.length) break
    ctx.buf.redo()
    restoreRedo(ctx.buf)
  }
  ctx.api.setMode(ctx.view, "normal")
}
