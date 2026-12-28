import type { BashTool } from "@zaly/agent"
import type { ComposerFormatCtx, ComposerPlugin, ComposerSubmitCtx } from "../composer.ts"

const bashCmdRe = () => /^(\s*!!?\s*)(.*)$/s

export class BashComposer implements ComposerPlugin {
  name = "bash"
  when = bashCmdRe()

  async format(value: string, ctx: ComposerFormatCtx) {
    const bashMatch = value.match(bashCmdRe())
    if (!bashMatch) return
    ctx.stop()
    const s = ctx.style
    const prefix = bashMatch[1]
    const command = bashMatch[2]
    const { codeToAnsi, shikiTheme } = await import("@zaly/tui")
    value = await codeToAnsi(command, "bash", { theme: shikiTheme(s.theme) })
    return `${s.divider(prefix)}${value}`
  }

  async submit(value: string, ctx: ComposerSubmitCtx): Promise<void> {
    const bashMatch = value.match(bashCmdRe())
    if (!bashMatch) return
    const prefix = bashMatch[1].trim()
    const command = bashMatch[2]
    const toolUse = await ctx.agent.useTool<BashTool>(
      "bash",
      { command },
      "Bash command from the previous user message was executed automatically",
      { sandbox: false }
    )
    if (prefix === "!!") {
      ctx.message = undefined
      const [, call, result] = toolUse.messages
      await ctx.agent.session.addCustom({
        data: { cwd: ctx.agent.ctx.cwd, messages: [call, result] },
        kind: "composer:messages",
      })
      return
    }
    if (ctx.message) ctx.message.kind = "user-bash"
    ctx.extra.push(...toolUse.messages)
  }
}
