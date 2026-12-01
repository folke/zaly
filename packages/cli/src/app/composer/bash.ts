import type { BashTool } from "@zaly/agent"
import type { ComposerFormatCtx, ComposerPlugin, ComposerSubmitCtx } from "../composer.ts"

import { codeToAnsi, shikiTheme } from "@zaly/tui"

const bashCmdRe = () => /^(\s*!\s*)(.*)$/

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
    value = await codeToAnsi(command, "bash", { theme: shikiTheme(s.theme) })
    return `${s.divider(prefix)}${value}`
  }

  async submit(value: string, ctx: ComposerSubmitCtx): Promise<void> {
    const bashMatch = value.match(bashCmdRe())
    if (!bashMatch) return
    const command = bashMatch[2]
    const toolUse = await ctx.agent.useTool<BashTool>(
      "bash",
      { command },
      "Bash command from the previous user message was executed automatically",
      { sandbox: false }
    )
    ctx.agent.send(toolUse.messages, { run: false })
  }
}
