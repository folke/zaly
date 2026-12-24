import type { VimContext, VimMotionResult } from "../types.ts"
import type { Vim } from "../vim.ts"

import { lineRange } from "../positions.ts"

type Find = { character: string; direction: 1 | -1; till: boolean }
type VimFindState = { last?: Find }

const memories = new WeakMap<Vim, VimFindState>()
export function findState(vim: Vim): VimFindState {
  let value = memories.get(vim)
  if (!value) {
    value = {}
    memories.set(vim, value)
  }
  return value
}

/** A normal motion helper; neither literal input nor remembered state belongs to dispatch. */
export function findCharacter(
  ctx: VimContext,
  find: Find,
  repeat = false
): VimMotionResult | undefined {
  const buffer = ctx.buf
  const value = buffer.text
  const line = lineRange(value, ctx.offset)
  let position = ctx.offset
  let remaining = ctx.count
  for (;;) {
    const next = find.direction === 1 ? buffer.after(position) : buffer.before(position)
    if (next === position || next < line.start || next >= line.end || value[next] === "\n") return
    position = next
    if (
      !buffer.objectAt(position) &&
      value.startsWith(find.character, position) &&
      --remaining === 0
    ) {
      let target = position
      if (find.till)
        target = find.direction === 1 ? buffer.before(position) : buffer.after(position)
      if (repeat && find.till && ctx.count === 1 && target === ctx.offset) {
        remaining = 1
        continue
      }
      return { inclusive: find.direction === 1, position: buffer.positionAt(target) }
    }
  }
}

export async function characterFind(
  ctx: VimContext,
  direction: 1 | -1,
  till: boolean
): Promise<void> {
  const character = await ctx.api.getchar(ctx.view)
  if (character === undefined) return
  const find: Find = { character, direction, till }
  if (!ctx.replaying) findState(ctx.vim).last = find
  const motion = findCharacter(ctx, find)
  if (motion) ctx.api.move(ctx.view, motion.position, motion)
  else if (ctx.operator) ctx.api.cancel(ctx.view)
}

export function repeatFind(ctx: VimContext, reverse = false): void {
  const last = findState(ctx.vim).last
  const direction = last?.direction === 1 ? -1 : 1
  const find: Find | undefined = last && {
    ...last,
    direction: reverse ? direction : last.direction,
  }
  const motion = find && findCharacter(ctx, find, true)
  if (motion) ctx.api.move(ctx.view, motion.position, motion)
  else if (ctx.operator) ctx.api.cancel(ctx.view)
}
