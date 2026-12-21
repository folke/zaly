import type { ReasoningEffort } from "@zaly/ai"
import type { ActionDef } from "@zaly/tui"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"
import type { BubbleType } from "./widgets/bubble.ts"

import { reasoningLevels } from "@zaly/ai"
import { prettyPath } from "@zaly/shared"
import { fitAnsi, stringWidth } from "@zaly/shared/ansi"
import { maxLogLevel } from "@zaly/shared/logger"
import { defineAction, inspect } from "@zaly/tui"
import { bubble } from "./widgets/bubble.ts"

export type AppAction = keyof ReturnType<typeof appActions>

/**
 * UI-only actions — registered in Phase A (no agent required).
 * Composer state, help overlay toggle, process exit. Each shows up in
 * the help overlay and in `/`-triggered autocomplete.
 */
export function appActions({ app }: { app: App }) {
  return {
    "agent.context": {
      cmd: "context",
      desc: "Show a tree view of the current session's context.",
      fn: async () => {
        const { contextTree } = await import("./context.ts")
        await contextTree(app)
      },
    },
    "agent.model": defineAction({
      args: {
        all: {
          desc: "Show all models, including non-authenticated ones",
          short: "a",
          type: "boolean",
        },
        refresh: {
          desc: "Refresh the model list from the provider",
          short: "r",
          type: "boolean",
        },
      },
      cmd: "model",
      desc: "Switch the model used for future agent turns.",
      fn: async (ctx) => {
        const { pickModel } = await import("./model.ts")
        await pickModel(app, {
          all: ctx.args?.all,
          filter: ctx.args?._.join(" "),
          refresh: ctx.args?.refresh,
        })
      },
    }),
    "agent.reasoning": {
      cmd: "reasoning",
      desc: "Change how much reasoning the model uses for future turns.",
      fn: async () => {
        const model = app.agent.model
        if (!model) return
        const items: (Option & { text: ReasoningEffort })[] = reasoningLevels(model.spec).map(
          (level) => ({
            name: level,
            text: level,
          })
        )
        if (!items.length)
          return app.notify("This model has no configurable reasoning effort.", { level: "info" })
        const effort = await app.pick({
          active: items.findIndex((i) => i.text === app.agent.ctx.reasoning),
          items,
        })
        if (effort) app.agent.ctx.reasoning = effort.text
      },
    },
    "agent.session": {
      cmd: "session",
      desc: "Show the current session's id, path, and settings.",
      fn: async () => {
        const { sessionInfo } = await import("./session.ts")
        await sessionInfo(app)
      },
    },
    "agent.tasks": defineAction({
      args: {
        all: {
          desc: "Show all tasks, including completed ones",
          short: "a",
          type: "boolean",
        },
      },
      cmd: "tasks",
      desc: "Show the current tasks.",
      fn: async (ctx) => {
        const { tasksInfo } = await import("./tasks.ts")
        const info = await tasksInfo(app, { includeDone: ctx.args?.all })
        app.ctx.info(info)
      },
    }),
    "app.cancel": {
      cmd: "cancel",
      desc: "Clear the composer, close the picker, or press twice to exit zaly.",
      fn: (() => {
        let exit = false
        return () => {
          if (exit) app.ctx.exit()
          else {
            if (app.composer.value.length > 0) return (app.composer.value = "")
            if (app.picker.isOpen()) return app.picker.close()
            exit = true
            app.notify("Press `Ctrl-C` again to exit.", {
              level: "warn",
              onClose: () => (exit = false),
              timeout: 500,
            })
          }
        }
      })(),
      hidden: true,
      keys: ["ctrl-c"],
    },
    "app.clear": {
      cmd: "clear",
      desc: "Clear the current composer input.",
      fn: () => (app.composer.value = ""),
    },
    "app.compact": {
      cmd: "compact",
      desc: "Summarize older history while preserving recent messages.",
      fn: () => {
        app.ctx.info("Compacting history...\n")
        void app.agent
          .compact()
          .catch((error) => app.ctx.error(`Compaction failed: ${error}\n`))
          .finally(() => app.ctx.info("Compaction complete.\n"))
      },
    },
    "app.copy": {
      desc: app.renderer.terminal.mouse
        ? "Copy (yank) the current selection or composer input to the clipboard."
        : "Copy (yank) the composer input to the clipboard.",
      fn: async () => {
        const sel = app.renderer.selection.text ?? app.composer.value
        if (!sel) return app.notify("Nothing selected to copy.", { level: "warn" })
        await app.yank(sel)
      },
      keys: ["ctrl-y"],
    },
    "app.doctor": {
      cmd: "doctor",
      desc: "Run health checks",
      fn: async () => {
        const { Doctor } = await import("../core/doctor.ts")
        const doctor = new Doctor(app.ctx)
        const ret = await doctor.check()
        const level = maxLogLevel(ret.map((r) => r.level))
        let style: BubbleType = "info"
        if (level === "warn") style = "warn"
        else if (level === "error") style = "error"
        app.renderer.stream.append(() => bubble({ style }, doctor.widget(ret)))
      },
    },
    "app.help": {
      cmd: "help",
      desc: "Show or hide the keyboard shortcut help overlay.",
      fn: async () => {
        const { help } = await import("./widgets/help.ts")
        app.ctx.info(help(app.actions))
      },
    },
    "app.login": defineAction({
      args: {
        model: {
          desc: "Authenticate with the current model provider",
          short: "m",
          type: "boolean",
        },
      },
      cmd: "login",
      desc: "Authenticate with a model provider",
      fn: async ({ args }) => {
        const { listProviders, login } = await import("./provider.ts")
        // oxlint-disable-next-line unicorn/prefer-ternary
        if (args?.model) await login(app)
        else await listProviders(app)
      },
    }),
    "app.mcp": {
      cmd: "mcp",
      desc: "Connect to MCP servers and select tools.",
      fn: async () => {
        const { pickMcp } = await import("./mcp.ts")
        await pickMcp(app)
      },
    },
    "app.pwd": {
      cmd: "pwd",
      desc: "Show the workspace directory the agent is running in.",
      fn: () => {
        const cwd = prettyPath(app.agent.ctx.cwd, "~")
        app.ctx.info(`Current working directory: \`${cwd}\``)
      },
    },
    "app.reload": {
      cmd: "reload",
      desc: "Reload plugins & resources",
      fn: () => void app.reload(),
    },
    "app.scroll-bottom": {
      cmd: "scroll-bottom",
      desc: "Scroll to the bottom of the message history.",
      fn: () => app.renderer.stream.scrollBottom(),
      keys: ["end", "ctrl-down"],
    },
    "app.scroll-down": {
      desc: "Scroll down in the message history.",
      fn: () => app.renderer.stream.scrollDown(),
      keys: ["pagedown", "ctrl-d"],
    },
    "app.scroll-top": {
      cmd: "scroll-top",
      desc: "Scroll to the top of the message history.",
      fn: () => app.renderer.stream.scrollTop(),
      keys: ["home", "ctrl-up"],
    },
    "app.scroll-up": {
      desc: "Scroll up in the message history.",
      fn: () => app.renderer.stream.scrollUp(),
      keys: ["pageup", "ctrl-u"],
    },
    "app.stop": {
      cmd: "stop",
      desc: "Stop the current agent turn or running tool batch.",
      fn: () => app.agent.stop(),
      keys: ["esc"],
    },
    "app.suspend": {
      desc: "Suspend zaly to the shell; run fg to resume (Unix only).",
      fn: async () => {
        if (process.platform === "win32") return
        await app.renderer.withTerminal(() => app.renderer.terminal.suspend())
      },
      keys: process.platform === "win32" ? [] : ["ctrl-z"],
    },
    "app.theme": {
      cmd: "theme",
      desc: "Choose a color theme for the current TUI session.",
      fn: async () => {
        const { pickTheme } = await import("./themes.ts")
        await pickTheme(app)
      },
    },
    "app.view": {
      cmd: "view",
      desc: "Cycle through the stream views",
      fn: async (action) => {
        let next: string | undefined
        if (action.key) {
          const views: string[] = []
          for (const v of app.$.ui.viewCycle) {
            if (!app.$.ui.views[v]) {
              app.notify(
                `View **${v}** from \`config.ui.viewCycle\` is not defined in \`config.ui.views\`.`,
                {
                  level: "warn",
                  title: "Widget View",
                }
              )
              continue
            }
            views.push(v)
          }
          if (views.length) next = views[(views.indexOf(app.state.view) + 1) % views.length]
        } else {
          const items = Object.entries(app.$.ui.views)
            .filter(([, view]) => !!view)
            .map(([name, view]) => ({
              desc: inspect(view, { colors: true, indent: 0, style: app.renderer.ctx.style }),
              name,
              text: name,
              view,
            }))
          const labelWidth = Math.max(...items.map((i) => stringWidth(i.name))) + 2
          const sel = await app.pick({
            active: items.findIndex((i) => i.name === app.state.view),
            items,
            render: (item, ctx) => {
              const ret: string[] = []
              ret.push(fitAnsi(ctx.style.optionName(item.name), labelWidth))
              ret.push(
                ctx.style.dim(inspect(item.view, { colors: true, indent: 0, style: ctx.style }))
              )
              return ret.join(" ")
            },
            restoreInput: false,
          })
          if (sel) next = sel.name
        }
        if (!next || next === app.state.view) return

        app.state.view = next
        app.notify(() => `- **view:** \`${app.state.view}\``, {
          id: "widget-mode",
          level: "info",
          title: "Widget View",
        })
      },
      keys: ["ctrl-o"],
    },
    "composer.edit": {
      cmd: "edit",
      desc: "Edit the draft in an external editor.",
      fn: async ({ source, target }) => {
        const input = app.composer.input
        if (source === "key" && target !== input) return
        const { editDraft } = await import("./composer/editor.ts")
        await input.edit((draft) => editDraft(app, draft))
      },
      keys: ["ctrl-g"],
    },
    "composer.history": {
      cmd: "history",
      desc: "Browse and pick from recent composer inputs.",
      fn: () => void app.composer.pickHistory(),
      keys: ["ctrl-r"],
    },
    "config.edit": defineAction({
      args: {
        project: {
          desc: "Edit the project config file",
          short: "p",
          type: "boolean",
        },
        user: {
          desc: "Edit the user config file.",
          short: "u",
          type: "boolean",
        },
      },
      cmd: "config",
      desc: "Open settings",
      fn: async ({ args }) => {
        const { editConfig } = await import("./config.ts")
        await editConfig(app, {
          // oxlint-disable-next-line no-nested-ternary
          scope: args?.project ? "project" : args?.user ? "user" : undefined,
        })
      },
    }),
    "global.quit": {
      cmd: "quit",
      desc: "Quit zaly.",
      fn: () => app.ctx.exit(),
      keys: [],
    },
    "packs.install": defineAction({
      args: {
        packs: {
          desc: "The pack URI(s) to install.",
          multiple: true,
          positional: true,
          type: "string",
        },
        project: {
          desc: "Install a pack in the current project.",
          short: "p",
          type: "boolean",
        },
        user: {
          desc: "Install a pack in the user config.",
          short: "u",
          type: "boolean",
        },
      },
      cmd: "install",
      desc: "Install one or more packs.",
      fn: async ({ args }) => {
        const { installPacks } = await import("./packs.ts")
        await installPacks(app, {
          packs: args?.packs,
          // oxlint-disable-next-line no-nested-ternary
          scope: args?.project ? "project" : args?.user ? "user" : undefined,
        })
      },
    }),
    "packs.manage": {
      cmd: "packs",
      desc: "Manage packs that provide plugins, skills, commands, or themes.",
      fn: async () => {
        const { managePacks } = await import("./packs.ts")
        await managePacks(app)
      },
    },
    "packs.update": {
      cmd: "update",
      desc: "Update enabled packs.",
      fn: async () => {
        const { updatePacks } = await import("./packs.ts")
        await updatePacks(app)
      },
    },
    "resources.pick": defineAction({
      args: {
        plugin: {
          desc: "Configure resources from packs only.",
          type: "boolean",
        },
        project: {
          desc: "Configure project resources only.",
          short: "p",
          type: "boolean",
        },
        user: {
          desc: "Configure user resources only.",
          short: "u",
          type: "boolean",
        },
      },
      cmd: "resources",
      desc: "Pick which resources are enabled in the current workspace.",
      fn: async ({ args }) => {
        const { pickResources } = await import("./resources.ts")
        await pickResources(app, {
          plugin: args?.plugin ? true : undefined,
          // oxlint-disable-next-line no-nested-ternary
          scope: args?.project ? "project" : args?.user ? "user" : undefined,
        })
      },
    }),
    "session.new": {
      cmd: "new",
      desc: "Start a new session in the current workspace.",
      fn: async () => {
        const { newSession } = await import("../core/session.ts")
        await newSession(app.ctx)
      },
    },
    "session.resume": {
      cmd: "resume",
      desc: "Resume a session in the current workspace.",
      fn: async () => {
        const { pickSession } = await import("./session.ts")
        await pickSession(app)
      },
    },
    "session.tree": {
      cmd: "tree",
      desc: "Show a tree view of the current session's message history.",
      fn: async () => {
        const { sessionTree } = await import("./session.ts")
        await sessionTree(app, { filter: app.$.ui.sessionTree })
      },
    },
  } as const satisfies Record<string, ActionDef>
}
