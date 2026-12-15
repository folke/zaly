import type { ResolvedConfig } from "@zaly/config"
import type { App } from "../app.ts"
import type { LayoutWidgets } from "./layout.ts"

import { defaultSettings } from "@zaly/config"
import { memo, RenderContext, useContext } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { each } from "@zaly/tui/widgets/each"
import { markdown } from "@zaly/tui/widgets/markdown"
import { responsive } from "@zaly/tui/widgets/responsive"
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { whichKey } from "@zaly/tui/widgets/whichkey"
import { widget } from "@zaly/tui/widgets/widget"
import { VERSION } from "../../types.ts"
import { WidgetLayout } from "./layout.ts"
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

const builtin = {
  logo: {
    desc: "zaly logo in ascii art",
    widget: () =>
      responsive({
        children: () => logo(),
        when: ({ cols }) => cols >= 60,
      }),
  },
  welcome: {
    desc: "Welcome message with version and tips",
    widget: (props) => {
      const ctx = useContext(RenderContext)

      const ids = memo(
        () =>
          new Set((ctx?.layout?.cols ?? 0) > 80 ? Object.keys(labels) : ["app.cancel", "app.stop"])
      )

      const showGetStarted = memo(() => props.startup.ready.agent && props.model === undefined)

      const tip = Math.floor(Math.random() * tips.length)

      return box(
        { gap: 1 },
        text(
          ({ style: s }) =>
            `${s.primary.bold("zaly") + s.muted(` (${VERSION})`)} can help you get set up, tweak your settings, or write a plugin.`
        ),
        whichKey(
          {
            filter: (action) => ids().has(action.id),
            labels,
          },
          text(({ style: s }) => s.accent("/") + s.muted(" commands")),
          text(({ style: s }) => s.accent("@") + s.muted(" files")),
          text(({ style: s }) => s.accent("!") + s.muted(" bash"))
        ),
        show({
          children: () => markdown(GET_STARTED),
          fallback: () => markdown(`> [!TIP]\n> ${tips[tip]}`),
          when: showGetStarted,
        })
      )
    },
  },
} satisfies LayoutWidgets

export class HeaderLayout extends WidgetLayout<"header"> {
  constructor(app: App) {
    super("header", app, builtin)
  }

  get defaults() {
    return [...defaultSettings.ui.header]
  }

  update(config: ResolvedConfig) {
    this.state.header = structuredClone(config.ui.header)
  }

  resolve() {
    const [ret] = this.$resolve([this.state.header])
    return ret
  }
}

export const header = widget((app: App) => {
  const layout = new HeaderLayout(app)
  layout.attach()

  const items = memo(() => layout.resolve())

  return box(
    { flexDirection: "column", gap: 1, padding: [2, 1, 1, 1] },
    each({
      children: (item) => item.widget(app.state),
      items,
      key: (item) => item.id,
    })
  )
})
