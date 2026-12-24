import type { TextBuffer } from "../../input/buffer.ts"
import type { VimContext } from "../types.ts"

const cursors = new WeakMap<TextBuffer["lines"], number>()

/** Line operations restore their pre-operation column on redo, not their final caret. */
export function rememberRedo(buffer: TextBuffer, cursor: number): void {
  cursors.set(buffer.lines, cursor)
}

export function redo(ctx: VimContext): void {
  for (let i = 0; i < ctx.count; i++) {
    if (!ctx.buf.saveHistory().redo.length) break
    ctx.buf.redo()
    const cursor = cursors.get(ctx.buf.lines)
    if (cursor !== undefined) ctx.buf.cursor = cursor
  }
  ctx.api.setMode(ctx.view, "normal")
}
