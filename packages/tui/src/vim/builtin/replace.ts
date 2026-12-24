import type { VimContext } from "../types.ts"

export async function replaceCharacter(ctx: VimContext): Promise<void> {
  if (ctx.operator) {
    ctx.api.cancel(ctx.view)
    return
  }
  const character = await ctx.api.getchar(ctx.view, { newline: true })
  if (character !== undefined) ctx.api.replace(ctx.view, character)
}
