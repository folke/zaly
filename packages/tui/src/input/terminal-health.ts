import type { Logger } from "@zaly/shared/logger"
import type { TerminalQueries } from "./queries.ts"

import { spawnText } from "@zaly/shared/process"
import { loadKittyGraphics } from "../image/kitty.ts"

export async function terminalHealth(logger: Logger, queries?: TerminalQueries): Promise<void> {
  const { COLORTERM, TMUX } = process.env
  if (COLORTERM) logger.info(`Color capability advertised by \`COLORTERM\`: \`${COLORTERM}\`.`)
  if (TMUX) {
    const tmux = logger.child("tmux")
    const options = ["focus-events", "extended-keys"]
    await Promise.all(
      options.map(async (option) => {
        const value = await spawnText("tmux", ["show-options", "-sv", option], { timeout: 1000 })
        if (!value) tmux.warn(`Could not read \`${option}\`.`)
        else if (value === "off")
          tmux.warn(`\`${option}\` is off. Consider setting it to \`on\` in tmux.`)
        else tmux.info(`\`${option}\`: \`${value}\`.`)
      })
    )
  }
  if (!queries) {
    logger.info("Terminal capabilities not probed: no interactive TTY.")
    return
  }
  const keyboard = await queries.keyboardFlags()
  logger.info(
    keyboard === undefined
      ? "Kitty keyboard protocol: no reply."
      : "Kitty keyboard protocol: supported."
  )
  try {
    const version = await queries.xtVersion({ wrap: true })
    logger.info(
      version
        ? `Terminal: ${version.name}${version.version ? ` ${version.version}` : ""}.`
        : "Terminal name and version not detected."
    )
    const graphics = await loadKittyGraphics(queries)
    logger.info(graphics.supported ? "Graphics: Kitty." : "Graphics: Kitty support not detected.")
    if (graphics.supported && !graphics.inline)
      logger.warn("Inline images unavailable: Kitty Unicode placeholder support was not detected.")
  } catch (error) {
    logger.warn("Could not probe the outer terminal:", error)
  }
}
