import type { ReasoningEffort } from "@zaly/ai"
import type { ActionDef } from "@zaly/tui"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { reasoningLevels } from "@zaly/ai"
import { prettyPath } from "@zaly/shared"
import { defineAction } from "@zaly/tui"
import { getCopyHistory } from "./copy-history.ts"
import { shouldShowReasoning } from "./widgets/reasoning.ts"
import { shouldAutoCollapseTools } from "./widgets/tool-group.ts"

export type AppAction = keyof ReturnType<typeof appActions>

/**
 * UI-only actions — registered in Phase A (no agent required).
 * Composer state, help overlay toggle, process exit. Each shows up in
 * the help overlay and in `/`-triggered autocomplete.
 */
export function appActions({ app }: { app: App }) {
  const acpUnsupported = (name: string) =>
    app.notify(
      `\`/${name}\` is not supported in ACP mode (\`${app.acp?.agent.label ?? "acp"}\`).`,
      {
        level: "info",
      }
    )

  return {
    "agent.context": {
      cmd: "context",
      desc: "Show a tree view of the current session's context.",
      fn: async () => {
        if (app.acp) return acpUnsupported("context")
        const { contextTree } = await import("./context.ts")
        await contextTree(app)
      },
    },
    "agent.mode": {
      cmd: "mode",
      desc: "Switch the execution/permission mode for the current ACP agent.",
      fn: async () => {
        const acp = app.acp
        if (!acp) {
          app.notify(
            "`/mode` is available when connected to an ACP agent (e.g. `--agent agy` or `--agent claude`).",
            {
              level: "info",
            }
          )
          return
        }
        const modes = acp.listModes()
        if (modes.length === 0) {
          app.notify(`\`${acp.agent.label}\` does not expose selectable modes.`, { level: "info" })
          return
        }
        const items = modes.map((m) => ({
          desc: m.description,
          id: m.id,
          name: m.name,
          text: `${m.id} ${m.name}`,
        }))
        const active = items.findIndex((i) => i.id === acp.currentModeId)
        const picked = await app.pick({
          active: active !== -1 ? active : undefined,
          items,
          title: `Select mode (${acp.agent.label})`,
        })
        if (picked) await acp.setMode(picked.id)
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
        const acp = app.acp
        if (acp) {
          const levels = acp.listReasoningLevels()
          if (!levels.length)
            return app.notify(`\`${acp.agent.label}\` has no configurable reasoning effort.`, {
              level: "info",
            })
          const items = levels.map((l) => ({
            desc: l.description,
            id: l.id,
            name: l.name,
            text: l.id,
          }))
          const activeId = acp.currentReasoningId ?? acp.currentReasoning
          const active = items.findIndex((i) => i.id === activeId)
          const effort = await app.pick({
            active: active !== -1 ? active : undefined,
            items,
            title: `Select reasoning level (${acp.agent.label})`,
          })
          if (effort) await acp.setReasoning(effort.id)
          return
        }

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
    "agent.switch": defineAction({
      args: {
        target: {
          desc: "Agent id to switch to (e.g. agy, agy-pure, claude, opencode, local)",
          positional: true,
          type: "string",
        },
      },
      cmd: "agent",
      desc: "Switch agent between ACP agents (agy, claude, opencode, custom) and built-in non-ACP Zaly.",
      fn: async ({ args }) => {
        const { listAvailableAcpAgents } = await import("../acp/presets.ts")
        const acp = app.acp
        const curAgent = acp?.agent.id ?? "local"
        const curTools = (acp?.bridgeTools.length ?? 0) > 0
        const available = listAvailableAcpAgents(app.ctx.$.agents)

        type AgentChoice = {
          agentId: string
          agentTools?: boolean
          desc: string
          id: string
          name: string
          text: string
        }

        const items: AgentChoice[] = []
        for (const entry of available) {
          if (entry.id === "agy") {
            items.push(
              {
                agentId: "agy",
                agentTools: true,
                desc: "ACP agy with Zaly local MCP tools (grep, find, fetch)",
                id: "agy-tools",
                name: "agy + Zaly tools",
                text: "agy tools mcp grep find fetch",
              },
              {
                agentId: "agy",
                agentTools: false,
                desc: "ACP agy without Zaly MCP tools or prompt hints (pure standard agy)",
                id: "agy-pure",
                name: "agy (pure standard)",
                text: "agy pure standard default",
              }
            )
            continue
          }
          if (entry.id === "claude") {
            items.push({
              agentId: "claude",
              desc: "Claude Code subscription via Claude Agent SDK ACP (@agentclientprotocol/claude-agent-acp)",
              id: "claude",
              name: "claude (Claude Code)",
              text: "claude anthropic code agent sdk acp",
            })
            continue
          }
          if (entry.id === "opencode") {
            items.push({
              agentId: "opencode",
              desc: "OpenCode ACP server (`opencode acp`)",
              id: "opencode",
              name: "opencode",
              text: "opencode acp",
            })
            continue
          }
          items.push({
            agentId: entry.id,
            desc: `Custom ACP agent (\`${entry.config.command.join(" ")}\`)`,
            id: entry.id,
            name: entry.label,
            text: `${entry.id} ${entry.label} acp custom`,
          })
        }
        items.push({
          agentId: "local",
          desc: "Built-in non-ACP Zaly agent (also available anytime via `zaly --local`)",
          id: "local",
          name: "local (non-ACP Zaly)",
          text: "local non-acp builtin zaly",
        })

        let picked: AgentChoice | undefined
        const requested = args?.target?.trim().toLowerCase()
        if (requested) {
          picked =
            requested === "agy"
              ? items.find((i) => i.id === (curTools ? "agy-tools" : "agy-pure"))
              : items.find(
                  (i) => i.id.toLowerCase() === requested || i.agentId.toLowerCase() === requested
                )
          if (!picked) {
            const valid = items.map((i) => `\`${i.id}\``).join(", ")
            app.notify(`Unknown agent \`${requested}\`. Available: ${valid}.`, { level: "warn" })
            return
          }
        } else {
          let active = items.findIndex((i) => i.agentId === curAgent)
          if (curAgent === "agy") {
            active = items.findIndex((i) => i.id === (curTools ? "agy-tools" : "agy-pure"))
          }
          picked = await app.pick({
            active: active !== -1 ? active : undefined,
            items,
            title: "Select agent",
          })
        }
        if (!picked) return

        if (app.switching || app.state.busy || app.state.tasks?.length) {
          app.notify("Wait for the current work to finish before switching agents.", {
            level: "warn",
          })
          return
        }
        const { agentId, agentTools, name } = picked
        const patch = agentTools === undefined ? { agent: agentId } : { agent: agentId, agentTools }
        const configured = app.ctx.$.agentTools
        const tools =
          agentTools && Array.isArray(configured) && configured.length ? configured : agentTools
        app.switching = true
        try {
          let suffix = ""
          await app.withLoading(async () => {
            if (agentId === "local") {
              if (acp) await app.switchToLocal()
            } else if (acp?.agent.id === agentId) {
              if (tools !== undefined) await acp.setBridgeTools(tools)
            } else {
              const next = await app.switchAcpAgent(agentId, { agentTools: tools })
              if (next.currentModelId) suffix = ` (\`${next.currentModelId}\`)`
            }
          })
          try {
            await app.ctx.config.update(patch, "user")
          } catch (error) {
            app.notify(`Using **${name}**, but could not save the default: ${String(error)}`, {
              level: "warn",
            })
            return
          }
          app.notify(`Using **${name}**${suffix} and saved as default.`, { level: "info" })
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error)
          app.notify(`Failed to switch to **${name}**:\n${msg}`, { level: "error" })
        } finally {
          app.switching = false
        }
      },
    }),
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
        if (app.acp) return acpUnsupported("tasks")
        const { tasksInfo } = await import("./tasks.ts")
        const info = await tasksInfo(app, { includeDone: ctx.args?.all })
        app.ctx.info(info)
      },
    }),
    "agent.tools": defineAction({
      args: {
        mode: {
          desc: "on, off, or toggle",
          positional: true,
          type: "string",
        },
        save: {
          desc: "Also save as default in user config.json",
          short: "s",
          type: "boolean",
        },
      },
      cmd: "agent-tools",
      desc: "Toggle Zaly local MCP tools (grep, find, fetch) ON/OFF for the active ACP agent.",
      fn: async ({ args }) => {
        const acp = app.acp
        if (!acp) {
          app.notify(
            "`/agent-tools` is for ACP mode (e.g. `agy`, `claude`). Use `/agent` to switch default mode.",
            { level: "info" }
          )
          return
        }
        const currentlyOn = acp.bridgeTools.length > 0
        const apply = async (enable: boolean, saveDefault: boolean) => {
          const configured = app.ctx.$.agentTools
          const target =
            enable && Array.isArray(configured) && configured.length > 0 ? configured : enable
          await app.withLoading(() => acp.setBridgeTools(target))
          if (saveDefault) {
            await app.ctx.config.update({ agentTools: enable }, "user")
          }
          const suffix = saveDefault ? " (saved as default)" : " (this session)"
          app.notify(
            enable
              ? `Zaly MCP tools **ON** (\`${acp.bridgeTools.join(", ")}\`)${suffix}.`
              : `Zaly MCP tools **OFF** — pure standard \`${acp.agent.label}\`${suffix}.`,
            { level: "info" }
          )
        }

        const rawMode = args?.mode?.trim().toLowerCase()
        if (rawMode === "on" || rawMode === "off" || rawMode === "toggle") {
          const enable = rawMode === "toggle" ? !currentlyOn : rawMode === "on"
          await apply(enable, args?.save === true)
          return
        }

        const items = [
          {
            desc: "Expose Zaly grep, find, fetch over local MCP for this session",
            id: "on-session",
            name: "ON (this session)",
            text: "on session enable",
          },
          {
            desc: `Run pure standard ${acp.agent.label} without Zaly tools or prompt hints`,
            id: "off-session",
            name: "OFF (this session — pure standard)",
            text: "off session disable pure standard",
          },
          {
            desc: "Enable now and save `agentTools: true` in ~/.config/zaly/config.json",
            id: "on-default",
            name: "ON (save default)",
            text: "on save default enable",
          },
          {
            desc: "Disable now and save `agentTools: false` in ~/.config/zaly/config.json",
            id: "off-default",
            name: "OFF (save default)",
            text: "off save default disable pure standard",
          },
        ]
        const picked = await app.pick({
          active: currentlyOn ? 1 : 0,
          items,
          title: `Zaly MCP tools (${currentlyOn ? `ON: ${acp.bridgeTools.join(", ")}` : "OFF"})`,
        })
        if (!picked) return
        const enable = picked.id.startsWith("on-")
        const saveDefault = picked.id.endsWith("-default")
        await apply(enable, saveDefault)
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
      fn: ({ rawArgs }) => {
        if (app.acp) {
          if (app.acp.hasCommand("compact")) {
            const trimmed = rawArgs?.trim()
            const content = trimmed ? `/compact ${trimmed}` : "/compact"
            app.acp.send({ content, role: "user" })
            void app.acp.waitIdle()
            return
          }
          acpUnsupported("compact")
          return
        }
        app.ctx.info("Compacting history...\n")
        void app.agent
          .compact()
          .catch((error) => app.ctx.error(`Compaction failed: ${error}\n`))
          .finally(() => app.ctx.info("Compaction complete.\n"))
      },
    },
    "app.copy": {
      cmd: "copy",
      desc: app.renderer.terminal.mouse
        ? "Copy selection, or show on-screen copy hints for messages, commands, and code blocks."
        : "Show on-screen copy hints for messages, commands, and code blocks.",
      fn: async () => {
        const sel = app.renderer.selection.text
        if (sel) {
          await app.yank(sel, { mirror: true })
          return
        }

        const spans = app.renderer.stream.getSpans()
        const history = getCopyHistory(app)
        const allTargets = history?.listNewestFirst(spans) ?? []

        if (allTargets.length === 0) {
          const draft = app.composer.value
          if (!draft) return app.notify("Nothing to copy yet.", { level: "warn" })
          await app.yank(draft, { label: "draft", mirror: true })
          return
        }

        const openPicker = async () => {
          const [
            { copyEntryKindLabel, formatCopyEntryDesc, formatCopyEntryLabel, normalizeCopyText },
            {
              deduplicateCopySnippets,
              extractCopySnippets,
              formatCopySnippetDesc,
              formatCopySnippetLabel,
            },
            { getRegisteredSlashCommands },
          ] = await Promise.all([
            import("./copy-history.ts"),
            import("./copy-snippets.ts"),
            import("./widgets/copy-hints.ts"),
          ])
          const entries = app.copyHistory.listNewestFirst(app.renderer.stream.getSpans())
          if (entries.length === 0) {
            app.notify("Nothing to copy yet.", { level: "warn" })
            return
          }
          const slashCommands = getRegisteredSlashCommands(app)
          const items: {
            copyText: string
            desc: string
            entry: (typeof entries)[number]
            label: "code" | "command" | "input" | "output"
            name: string
            text: string
          }[] = []
          for (const entry of entries) {
            const raw = normalizeCopyText(entry.getText())
            const entryLabel = copyEntryKindLabel(entry.kind)
            items.push({
              copyText: raw,
              desc: formatCopyEntryDesc(entry),
              entry,
              label: entryLabel,
              name: formatCopyEntryLabel(entry),
              text: `${entryLabel} ${raw}`,
            })
            if (entry.kind === "assistant") {
              const snippets = deduplicateCopySnippets(extractCopySnippets(raw, { slashCommands }))
              for (const snippet of snippets) {
                items.push({
                  copyText: snippet.copyText,
                  desc: formatCopySnippetDesc(snippet),
                  entry,
                  label: snippet.kind,
                  name: formatCopySnippetLabel(snippet),
                  text: `${snippet.kind}${snippet.language ? ` ${snippet.language}` : ""} ${snippet.copyText}`,
                })
              }
            }
          }
          const picked = await app.pick({
            items,
            title: `Copy (${items.length})`,
          })
          if (picked) {
            await app.yank(picked.copyText, {
              label: picked.label,
              mirror: true,
            })
          }
        }

        const { openCopyHints } = await import("./widgets/copy-hints.ts")
        if (openCopyHints(app, { onFallbackList: openPicker })) {
          return
        }

        await openPicker()
      },
      keys: ["ctrl-y"],
    },
    "app.copySelection": {
      desc: "Copy selected text.",
      fn: async () => {
        const sel = app.renderer.selection.text
        if (sel) await app.yank(sel, { mirror: true })
      },
      keys: ["ctrl-shift-c"],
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
        if (app.acp) {
          app.notify(
            `Authentication is managed directly by \`${app.acp.agent.label}\` (run its own login CLI outside Zaly).`,
            { level: "info" }
          )
          return
        }
        const { listProviders, login } = await import("./provider.ts")
        // oxlint-disable-next-line unicorn/prefer-ternary
        if (args?.model) await login(app)
        else await listProviders(app)
      },
    }),
    "app.pwd": {
      cmd: "pwd",
      desc: "Show the workspace directory the agent is running in.",
      fn: () => {
        const cwd = prettyPath(app.acp?.cwd ?? app.agent.ctx.cwd, "~")
        app.ctx.info(`Current working directory: \`${cwd}\``)
      },
    },
    "app.reload": {
      cmd: "reload",
      desc: "Reload plugins & resources",
      fn: () => {
        if (app.acp) return void app.ctx.config.refresh()
        void app.reload()
      },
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
    "app.scroll-next-user": {
      desc: "Jump to the next user input at the top of the viewport.",
      fn: () => app.renderer.stream.scrollMark("user", "next"),
      keys: ["alt-d"],
    },
    "app.scroll-prev-user": {
      desc: "Jump to the previous user input at the top of the viewport.",
      fn: () => app.renderer.stream.scrollMark("user", "prev"),
      keys: ["alt-u"],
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
      fn: () => {
        if (app.hasQueuedStartupSubmits && app.cancelStartupQueue()) return
        if (app.acp) {
          app.acp.stop()
          return
        }
        try {
          app.agent.stop()
        } catch {}
      },
      keys: ["esc"],
    },
    "app.summary": defineAction({
      args: {
        mode: {
          desc: "toggle, expand, compact, on, off, or copy",
          positional: true,
          type: "string",
        },
      },
      cmd: "summary",
      desc: "Toggle, configure, or copy the top-right thread summary HUD.",
      fn: async ({ args }) => {
        const hud = app.threadSummary
        if (!hud) return
        const mode = args?.mode?.trim().toLowerCase()
        if (!mode || mode === "toggle") {
          hud.toggle()
          return
        }
        if (mode === "expand" || mode === "open" || mode === "full") {
          hud.setMode("expanded", { force: true })
          return
        }
        if (mode === "on" || mode === "show") {
          hud.setMode("expanded")
          return
        }
        if (mode === "compact" || mode === "min") {
          hud.setMode("compact")
          return
        }
        if (mode === "off" || mode === "hide" || mode === "hidden") {
          hud.setMode("hidden")
          return
        }
        if (mode === "copy") {
          await app.yank(hud.copyText(), { label: "thread summary" })
          return
        }
        app.notify(
          `Unknown summary option \`${mode}\`. Use \`toggle\`, \`expand\`, \`compact\`, \`on\`, \`off\`, or \`copy\`.`,
          { level: "warn" }
        )
      },
      keys: ["alt-s"],
    }),
    "app.theme": {
      cmd: "theme",
      desc: "Choose a color theme for the current TUI session.",
      fn: async () => {
        const { pickTheme } = await import("./themes.ts")
        await pickTheme(app)
      },
    },
    "app.thinking": defineAction({
      args: {
        mode: {
          desc: "toggle, on, off, show, or hide",
          positional: true,
          type: "string",
        },
        save: {
          desc: "Also save as default in user config.json",
          short: "s",
          type: "boolean",
        },
      },
      cmd: "thinking",
      desc: "Show or hide agent thinking / reasoning messages.",
      fn: async ({ args }) => {
        const currentlyOn = shouldShowReasoning(app)
        const rawMode = args?.mode?.trim().toLowerCase()
        let enable: boolean
        if (!rawMode || rawMode === "toggle") {
          enable = !currentlyOn
        } else if (rawMode === "on" || rawMode === "show") {
          enable = true
        } else if (rawMode === "off" || rawMode === "hide" || rawMode === "hidden") {
          enable = false
        } else {
          app.notify(
            `Unknown thinking option \`${rawMode}\`. Use \`toggle\`, \`on\`, \`off\`, \`show\`, or \`hide\`.`,
            { level: "warn" }
          )
          return
        }
        app.setShowReasoning(enable)
        const saveDefault = args?.save === true
        if (saveDefault) {
          await app.ctx.config.update({ ui: { reasoning: enable } }, "user")
        }
        const suffix = saveDefault ? " (saved as default)" : " (this session)"
        app.notify(
          enable
            ? `Thinking messages **shown**${suffix}.`
            : `Thinking messages **hidden**${suffix}.`,
          { level: "info" }
        )
      },
    }),
    "app.tool-collapse": defineAction({
      args: {
        mode: {
          desc: "toggle, on, or off",
          positional: true,
          type: "string",
        },
        save: {
          desc: "Also save as default in user config.json",
          short: "s",
          type: "boolean",
        },
      },
      cmd: "tool-collapse",
      desc: "Auto-collapse each turn's tool calls into one summary line once the reply arrives.",
      fn: async ({ args }) => {
        const currentlyOn = shouldAutoCollapseTools(app)
        const rawMode = args?.mode?.trim().toLowerCase()
        let enable: boolean
        if (!rawMode || rawMode === "toggle") {
          enable = !currentlyOn
        } else if (rawMode === "on" || rawMode === "enable") {
          enable = true
        } else if (rawMode === "off" || rawMode === "disable") {
          enable = false
        } else {
          app.notify(
            `Unknown tool-collapse option \`${rawMode}\`. Use \`toggle\`, \`on\`, or \`off\`.`,
            { level: "warn" }
          )
          return
        }
        app.setAutoCollapseTools(enable)
        const saveDefault = args?.save === true
        if (saveDefault) {
          await app.ctx.config.update({ ui: { autoCollapseTools: enable } }, "user")
        }
        const suffix = saveDefault ? " (saved as default)" : " (this session)"
        app.notify(
          enable ? `Auto-collapse tools **ON**${suffix}.` : `Auto-collapse tools **OFF**${suffix}.`,
          { level: "info" }
        )
      },
    }),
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
    "mcp.manage": defineAction({
      args: {
        action: {
          desc: "list, login, logout, or reload",
          positional: true,
          type: "string",
        },
        name: {
          desc: "Configured Remote MCP server name",
          positional: true,
          type: "string",
        },
      },
      cmd: "mcp",
      desc: "Inspect, authenticate (OAuth 2.1), or reload Remote MCP servers.",
      fn: async ({ args }) => {
        const rawAction = args?.action?.trim().toLowerCase()
        const targetName = args?.name?.trim()

        if (rawAction === "reload") {
          if (app.acp) {
            app.notify(
              "Remote MCP servers are not forwarded to ACP by default (`acp: false`). Use `zaly --local` or set `acp: true` and restart.",
              { level: "info" }
            )
            return
          }
          const list = await app.withLoading(() => app.ctx.mcp.connectAll())
          const ok = list.filter((s) => s.state === "connected").length
          app.notify(`Reloaded Remote MCP servers (${ok}/${list.length} connected).`, {
            level: "info",
          })
          return
        }

        if (rawAction === "login") {
          const names = app.ctx.mcp.configuredNames()
          if (names.length === 0) {
            app.notify("No `mcpServers` configured in `~/.config/zaly/config.json`.", {
              level: "info",
            })
            return
          }
          let name = targetName
          if (!name) {
            const picked = await app.pick({
              items: names.map((n) => ({ id: n, name: n, text: n })),
              title: "Select Remote MCP server to log in",
            })
            if (!picked) return
            name = picked.id
          }
          const summary = await app.withLoading(() =>
            app.ctx.mcp.login(name, {
              notify: (msg) => {
                app.ctx.info(msg)
              },
            })
          )
          if (summary.state === "connected") {
            app.notify(
              `Connected Remote MCP **${summary.name}** (${summary.tools.length} tools).`,
              { level: "info" }
            )
          } else {
            app.notify(summary.error ?? `Failed to connect **${summary.name}**.`, {
              level: "error",
            })
          }
          return
        }

        if (rawAction === "logout") {
          const names = app.ctx.mcp.configuredNames()
          let name = targetName
          if (!name && names.length > 0) {
            const picked = await app.pick({
              items: names.map((n) => ({ id: n, name: n, text: n })),
              title: "Select Remote MCP server to log out",
            })
            if (!picked) return
            name = picked.id
          }
          if (!name) {
            app.notify("No `mcpServers` configured.", { level: "info" })
            return
          }
          const removed = await app.ctx.mcp.logout(name)
          app.notify(
            removed
              ? `Cleared OAuth token for Remote MCP **${name}**.`
              : `No stored OAuth token for **${name}**.`,
            { level: "info" }
          )
          return
        }

        const summaries = app.ctx.mcp.list()
        if (summaries.length === 0) {
          app.ctx.info(
            "No Remote MCP servers configured. Add `mcpServers` to `~/.config/zaly/config.json`.\n"
          )
          return
        }
        const rows = [
          "## Remote MCP Servers",
          "| Server | State | Tools | ACP Forward | URL |",
          "|-|-|-:|-|-|",
          ...summaries.map(
            (s) =>
              `| **${s.name}** | \`${s.state}\` | ${s.tools.length} | ${s.acp ? "yes" : "no (default)"} | \`${s.url}\` |`
          ),
        ]
        app.ctx.info(`${rows.join("\n")}\n`)
      },
    }),
    "plugins.install": defineAction({
      args: {
        plugins: {
          desc: "The plugin URI(s) to install.",
          multiple: true,
          positional: true,
          type: "string",
        },
        project: {
          desc: "Install a plugin in the current project.",
          short: "p",
          type: "boolean",
        },
        user: {
          desc: "Install a plugin in the user config.",
          short: "u",
          type: "boolean",
        },
      },
      cmd: "install",
      desc: "Install one or more plugins",
      fn: async ({ args }) => {
        const { installPlugins } = await import("./plugins.ts")
        await installPlugins(app, {
          plugins: args?.plugins,
          // oxlint-disable-next-line no-nested-ternary
          scope: args?.project ? "project" : args?.user ? "user" : undefined,
        })
      },
    }),
    "plugins.manage": {
      cmd: "plugins",
      desc: "Manage installed plugins.",
      fn: async () => {
        const { managePlugins } = await import("./plugins.ts")
        await managePlugins(app)
      },
    },
    "plugins.update": {
      cmd: "update",
      desc: "Update all installed plugins.",
      fn: async () => {
        const { updatePlugins: pluginUpdate } = await import("./plugins.ts")
        await pluginUpdate(app)
      },
    },
    "resources.pick": defineAction({
      args: {
        plugin: {
          desc: "Configure plugin resources only.",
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
    "session.btw": {
      cmd: "btw",
      desc: "Open an inline `/btw` side-branch overlay forked from this conversation (--new, --close, --list).",
      fn: async ({ rawArgs, source }) => {
        if (!app.ready) {
          app.notify("Wait until the session finishes loading before opening a side branch.", {
            level: "info",
          })
          return
        }
        const btw = app.btw
        if (!btw) return
        const canTryExternalBase =
          !btw.preferInline &&
          Boolean(app.ctx) &&
          app.ctx.systemEnv.ZALY_BTW_MODE?.trim().toLowerCase() === "ghostty"

        if (source === "key" && !canTryExternalBase) {
          await btw.toggle()
          return
        }

        const { parseBtwCommandArgs } = await import("./btw.ts")
        const parsed =
          source === "key" ? parseBtwCommandArgs(undefined) : parseBtwCommandArgs(rawArgs)

        const canTryExternal = !parsed.inline && canTryExternalBase

        if (canTryExternal) {
          const { closeExternalBtwPanels, launchExternalBtw, toggleHyprlandBtwPanel } =
            await import("./btw-launcher.ts")

          if (parsed.mode === "close") {
            const closedWindows = await closeExternalBtwPanels({ env: app.ctx.systemEnv })
            if (btw.branches.length > 0) await btw.closeBranch()
            if (closedWindows === 0 && btw.branches.length === 0) {
              app.notify("No side-branch panels are open.", { level: "info" })
            }
            return
          }

          if (parsed.mode === "list") {
            if (btw.branches.length > 0) {
              await btw.pickBranch()
              return
            }
            if (await toggleHyprlandBtwPanel()) return
            app.notify("No side-branch panels are open. Run `/btw` to open one.", { level: "info" })
            return
          }

          try {
            const res = await launchExternalBtw(app, {
              forceNew: parsed.mode === "new",
              initialPrompt: parsed.prompt,
            })
            if (res.kind !== "fallback") return
          } catch (error) {
            app.notify(
              `Failed to open Ghostty btw panel (${error instanceof Error ? error.message : String(error)}); falling back to inline overlay.`,
              { level: "warn" }
            )
          }
        }

        if (source === "key") {
          await btw.toggle()
          return
        }
        switch (parsed.mode) {
          case "list": {
            await btw.pickBranch()
            return
          }
          case "close": {
            if (btw.branches.length === 0) {
              app.notify("No side branches are open.", { level: "info" })
              return
            }
            await btw.closeBranch()
            return
          }
          case "new": {
            await btw.newBranch(parsed.prompt)
            return
          }
          case "open": {
            await btw.open({ initialPrompt: parsed.prompt })
            return
          }
        }
      },
      keys: ["alt-b"],
    },
    "session.new": {
      cmd: "new",
      desc: "Start a new session in the current workspace.",
      fn: async () => {
        if (app.acp) {
          await app.withLoading(() => app.acp!.newSession())
          return
        }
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
        if (app.acp) return acpUnsupported("tree")
        const { sessionTree } = await import("./session.ts")
        await sessionTree(app, { filter: app.$.ui.sessionTree })
      },
    },
    "tool.inspect": defineAction({
      args: {
        id: {
          desc: "Tool hint number (e.g. 3 or #3); omit for on-screen hints",
          positional: true,
          type: "string",
        },
      },
      cmd: "tool",
      desc: "Show on-screen hint labels over visible tools (or inspect #N directly) to view full output.",
      fn: async ({ args }) => {
        const [{ formatToolEntryDesc, formatToolEntryLabel, parseToolHint }, { openToolViewer }] =
          await Promise.all([import("./tool-history.ts"), import("./widgets/tool-viewer.ts")])
        const history = app.toolHistory
        if (history.size === 0) {
          app.notify("No tool calls recorded in this session yet.", { level: "info" })
          return
        }

        const rawId = args?.id?.trim()
        if (rawId) {
          const hint = parseToolHint(rawId)
          if (hint === undefined) {
            app.notify(`Invalid tool hint \`${rawId}\`. Use a number like \`/tool 3\`.`, {
              level: "warn",
            })
            return
          }
          const entry = history.get(hint)
          if (!entry) {
            app.notify(`Tool \`#${hint}\` was not found in this session.`, { level: "warn" })
            return
          }
          openToolViewer(app, entry)
          return
        }

        const openPicker = async () => {
          const entries = history.list()
          const picked = await app.pick({
            items: entries.map((entry) => ({
              desc: formatToolEntryDesc(entry),
              entry,
              name: formatToolEntryLabel(entry),
              text: `${entry.hint} ${entry.view.name} ${formatToolEntryLabel(entry)} ${entry.view.desc}`,
            })),
            title: `Inspect tool output (${entries.length})`,
          })
          if (picked) openToolViewer(app, picked.entry)
        }

        const { openToolHints } = await import("./widgets/tool-hints.ts")
        if (openToolHints(app, { onFallbackList: openPicker })) {
          return
        }

        await openPicker()
      },
      keys: ["ctrl-o"],
    }),
  } as const satisfies Record<string, ActionDef>
}
