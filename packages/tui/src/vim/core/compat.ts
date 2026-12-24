import type { VimResult } from "../types.ts"
import type { VimCommand, VimTarget } from "./state.ts"

import { characterFind, repeatFind } from "../builtin/find.ts"
import { replaceCharacter } from "../builtin/replace.ts"

/** Existing result forms are adapters to the same API used by ordinary callbacks. */
export function compatibleResult(
  _scope: VimTarget,
  value: VimResult,
  command: VimCommand
): VimResult | Promise<VimResult> {
  if (value === undefined || typeof value === "string") return value
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extension results.
  if (!value || typeof value !== "object") throw new Error("Invalid Vim mapping result")
  const shapes = [
    "position",
    "range",
    "operator",
    "mode",
    "put",
    "find",
    "replace",
    "repeat",
    "visual",
  ].filter((key) => key in value)
  if (shapes.filter((key) => !(key === "position" && "mode" in value)).length !== 1)
    throw new Error("Ambiguous Vim mapping result")
  const { ctx } = command
  if ("operator" in value) ctx.api.operator(ctx.view, value.operator)
  else if ("mode" in value) {
    const { mode, ...opts } = value
    ctx.api.setMode(ctx.view, mode, opts)
  } else if ("put" in value) {
    if (!["before", "after"].includes(value.put)) throw new Error("Invalid Vim put")
    ctx.api.put(ctx.view, value.put === "after")
  } else if ("repeat" in value) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extensions.
    if (value.repeat !== "change") throw new Error("Invalid Vim change repeat")
    ctx.api.repeat(ctx.view)
  } else if ("visual" in value) {
    if (value.visual === "swap") ctx.api.swapSelection(ctx.view)
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extensions.
    else if (value.visual === "restore") ctx.api.restoreSelection(ctx.view)
    else throw new Error("Invalid Vim Visual action")
  } else if ("replace" in value) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- Validate JavaScript extensions.
    if (value.replace !== "character") throw new Error("Invalid Vim replacement")
    return replaceCharacter(ctx)
  } else if ("find" in value) {
    if (value.find === "next" || value.find === "previous")
      repeatFind(ctx, value.find === "previous")
    else if (["f", "F", "t", "T"].includes(value.find))
      return characterFind(
        ctx,
        value.find === "f" || value.find === "t" ? 1 : -1,
        value.find === "t" || value.find === "T"
      )
    else throw new Error("Invalid Vim character find")
  } else return value
}
