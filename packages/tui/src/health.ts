import type { Logger } from "@zaly/shared/logger"
import type { TerminalQueries } from "./input/queries.ts"

export async function terminalHealth(logger: Logger, queries?: TerminalQueries): Promise<void> {
  const { spawnText } = await import("@zaly/shared/process")
  const { loadKittyGraphics } = await import("./image/kitty.ts")
  const { COLORTERM, TMUX } = process.env
  if (COLORTERM) logger.success(`Color capability advertised by \`COLORTERM\`: \`${COLORTERM}\`.`)
  if (TMUX) {
    const tmux = logger.child("tmux")
    const options = ["focus-events", "extended-keys"]
    await Promise.all(
      options.map(async (option) => {
        const value = await spawnText("tmux", ["show-options", "-sv", option], { timeout: 1000 })
        if (!value) tmux.warn(`Could not read \`${option}\`.`)
        else if (value === "off")
          tmux.warn(`\`${option}\` is off. Consider setting it to \`on\` in tmux.`)
        else tmux.success(`\`${option}\`: \`${value}\`.`)
      })
    )
  }
  if (!queries) {
    logger.warn("Terminal capabilities not probed: no interactive TTY.")
    return
  }
  const keyboard = await queries.keyboardFlags()
  if (keyboard !== undefined) logger.success(`Kitty keyboard protocol: supported`)
  else logger.warn(`Kitty keyboard protocol: not reply`)
  try {
    const version = await queries.xtVersion({ wrap: true })
    if (version)
      logger.success(`Terminal: ${version.name}${version.version ? ` ${version.version}` : ""}.`)
    else logger.warn("Terminal name and version not detected.")
    const kitty = await loadKittyGraphics(queries)
    if (kitty.supported) {
      logger.success(`Kitty graphics protocol: supported`)
      if (!kitty.inline)
        logger.warn(
          "Inline images unavailable: Kitty Unicode placeholder support was not detected."
        )
    } else logger.warn("Kitty graphics protocol: not supported.")
  } catch (error) {
    logger.warn("Could not probe the outer terminal:", error)
  }
}
