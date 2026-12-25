import type { ArgsOpts } from "@zaly/shared/args"
import type { ActionSpec, ActionDef } from "./actions.ts"

export function defineAction<T extends ArgsOpts = ArgsOpts>(action: ActionSpec<T>): ActionSpec<T>
export function defineAction<T extends ArgsOpts = ArgsOpts>(action: ActionDef<T>): ActionDef<T>
export function defineAction<T extends ArgsOpts = ArgsOpts>(
  action: ActionDef<T> | ActionSpec<T>
): ActionDef<T> | ActionSpec<T> {
  return action
}
