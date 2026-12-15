import type { App } from "../app.ts"

import { memo } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { markdown } from "@zaly/tui/widgets/markdown"
import { responsive } from "@zaly/tui/widgets/responsive"
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { whichKey } from "@zaly/tui/widgets/whichkey"
import { widget } from "@zaly/tui/widgets/widget"
import { VERSION } from "../../types.ts"
import { logo } from "./logo.ts"

const labels = {
  "app.cancel": "clear (2× quit)",
  "app.scroll-down": "scroll down",
  "app.scroll-up": "scroll up",
  "app.stop": "interrupt",
}

const GET_STARTED = `
> [!TIP] Get Started
> \`/login\` to connect a **provider**
> \`/model\` to choose a **model**
> Having trouble? Run \`/doctor\`
`.trim()

const tips = [
  `Use \`/history\` to bring back an earlier prompt.`,
  `Use \`/tree\` to browse the conversation and continue from an earlier message.`,
  `Use \`/resume\` to switch to a previous session.`,
  `Run \`/context\` to see what the model can currently see.`,
  `Run \`/help\` to see your active keybindings.`,
  `Try asking: “How do I add my own slash command?”`,
  `Having trouble with your terminal or clipboard? Run \`/doctor\`.`,
]

export const header = widget((app: App) => {
  const ids = new Set(Object.keys(labels))

  const showGetStarted = memo(() => app.state.startup.done && app.state.model === undefined)
  const showTips = memo(() => app.state.model !== undefined)

  const tip = Math.floor(Math.random() * tips.length)

  return box(
    { flexDirection: "row", gap: 1, padding: [2, 1, 1, 0] },
    responsive({
      children: () => logo(),
      when: ({ cols }) => cols >= 60,
    }),
    box(
      { gap: 1 },
      text(
        ({ style: s }) =>
          `${s.primary.bold("zaly") + s.muted(` (${VERSION})`)} can help you get set up, tweak your settings, or write a plugin.`
      ),
      whichKey(
        {
          filter: (action) => ids.has(action.id),
          labels,
        },
        text(({ style: s }) => s.accent("/") + s.muted(" commands")),
        text(({ style: s }) => s.accent("@") + s.muted(" files")),
        text(({ style: s }) => s.accent("!") + s.muted(" bash"))
      ),
      show(
        {
          children: () => markdown(GET_STARTED),
          when: showGetStarted,
        },
        {
          children: () => markdown(`> [!TIP]\n> ${tips[tip]}`),
          when: showTips,
        }
      )
    )
  )
})
