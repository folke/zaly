import type { TextBuffer } from "../../input/buffer.ts"
import type { VimContext, VimMotionResult, VimOperator, VimRange } from "../types.ts"

export type OffsetRange = { start: number; end: number; linewise?: boolean; finalEmpty?: boolean }
export type OffsetContext = Omit<VimContext, "cursor"> & { cursor: number }
export type Motion = (
  ctx: OffsetContext
) => Omit<VimMotionResult, "position"> & { position: number }
export type TextObject = (ctx: OffsetContext) => OffsetRange | undefined
export type Operator = (
  range: OffsetRange,
  ctx: OffsetContext
) => { mode?: "normal" | "insert" | "visual"; cursor?: number } | void

/** Complete logical lines, excluding a phantom line after a terminal newline. */
export function context(ctx: VimContext): OffsetContext {
  return { ...ctx, cursor: ctx.offset }
}
export function publicRange(buf: TextBuffer, value: OffsetRange): VimRange {
  return {
    end: buf.positionAt(value.end),
    finalEmpty: value.finalEmpty,
    linewise: value.linewise,
    start: buf.positionAt(value.start),
  }
}
export function motion(fn: Motion): (ctx: VimContext) => VimMotionResult {
  return (ctx) => {
    const result = fn(context(ctx))
    return { ...result, position: ctx.buf.positionAt(result.position) }
  }
}
export function object(
  fn: TextObject,
  forward = false
): (ctx: VimContext) => { range: VimRange } | undefined {
  return (ctx) => {
    const current = context(ctx)
    const result = fn(current)
    ctx.column = current.column
    if (result) {
      const range = publicRange(ctx.buf, result)
      if (forward && ctx.mode === "visual") ctx.api.select(ctx.view, range)
      return { range }
    }
  }
}
export function operator(fn: Operator): VimOperator {
  return (value, ctx) => {
    const result = fn(
      {
        end: ctx.buf.offsetAt(value.end),
        finalEmpty: value.finalEmpty,
        linewise: value.linewise,
        start: ctx.buf.offsetAt(value.start),
      },
      context(ctx)
    )
    if (result)
      return {
        mode: result.mode,
        position:
          result.cursor === undefined
            ? undefined
            : ctx.buf.positionAt(Math.min(ctx.buf.length, result.cursor)),
      }
  }
}
