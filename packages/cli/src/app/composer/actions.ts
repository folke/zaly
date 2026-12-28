import type { ArgsOpts } from "@zaly/shared/args"
import type { Action, ActionCtx } from "@zaly/tui"
import type { ArgsDef } from "citty"
import type {
  ComposerCtx,
  ComposerFormatCtx,
  ComposerPlugin,
  ComposerSubmitCtx,
} from "../composer.ts"

import { toError } from "@zaly/shared"

const actionRe = () => /^(\/)([a-zA-Z_:-]+)(?:\s+(.*))?$/

export class ActionsComposer implements ComposerPlugin {
  name = "actions"
  when = actionRe()

  async format(value: string, ctx: ComposerFormatCtx) {
    const actionMatch = value.match(actionRe())
    if (!actionMatch) return
    ctx.stop()

    const { sliceAnsi } = await import("@zaly/shared/ansi")
    const { codeToAnsi, shikiTheme } = await import("@zaly/tui")
    const s = ctx.style
    const cmd = actionMatch[2]
    const highlighted = await codeToAnsi(value.slice(1), "bash", { theme: shikiTheme(s.theme) })
    return `${s.delim(actionMatch[1])}${s.primary(cmd)}${sliceAnsi(highlighted, cmd.length)}`
  }

  validate(value: string, ctx: ComposerCtx): true | string {
    const actionMatch = value.match(actionRe())
    if (!actionMatch) return true
    ctx.stop()

    const action = ctx.app.actions.find({ cmd: actionMatch[2] })
    if (!action) return `Unknown action: \`${actionMatch[2]}\`.`
    return true
  }

  async submit(value: string, ctx: ComposerSubmitCtx): Promise<void> {
    const actionMatch = value.match(actionRe())
    if (!actionMatch) return
    ctx.stop()

    const name = actionMatch[2]
    const args = actionMatch[3] || ""
    const action = ctx.app.actions.find({ cmd: name })
    if (!action) {
      ctx.app.notify(`Unknown action: \`${name}\`.`, { level: "error" })
      return
    }
    const actionCtx: ActionCtx = { id: action.id, source: "input" }
    if (action.args) {
      const { argsParse } = await import("@zaly/shared/args")
      const def: ArgsOpts = { help: { short: "h", type: "boolean" }, ...action.args }
      let err: string | undefined

      try {
        actionCtx.args = await argsParse(args, def)
      } catch (error) {
        err = toError(error).message
      }

      if (err !== undefined || actionCtx.args?.help) {
        const { argsUsage } = await import("@zaly/shared/args")
        const usage = argsUsage(`:${name}`, def)
        const style = ctx.app.renderer.ctx.style

        const { text } = await import("@zaly/tui/widgets/text")
        ctx.app.ctx[err === undefined ? "success" : "error"](
          ...(err === undefined ? [] : [err]),
          text((await this.format(usage, { ...ctx, style })) ?? usage),
          text(await renderHelp(action, def))
        )
        return
      }
    }
    ctx.app.actions.dispatch(action, actionCtx)
  }
}

async function renderHelp(action: Action, args: ArgsOpts): Promise<string> {
  const { defineCommand, renderUsage } = await import("citty")
  const { help: _, ...def } = args
  delete def.help
  const cmd = defineCommand({
    args: Object.fromEntries(
      Object.entries(def).map(([k, v]) => [
        k,
        {
          alias: v.short ? [v.short] : undefined,
          default: v.default,
          description: v.desc,
          required: v.required ?? false,
          type: v.positional ? "positional" : v.type,
        },
      ])
    ) as ArgsDef,
    meta: {
      description: action.desc,
      name: action.cmd,
    },
  })
  const ret = await renderUsage(cmd)
  return ret.trimEnd()
}
