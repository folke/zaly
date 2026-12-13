// oxlint-disable sort-keys

import type { CliArgsRaw } from "./types.ts"

import { defineCommand } from "citty"
import { CliContext } from "./core/ctx.ts"
import { createTimings } from "./core/timings.ts"
import { PERMISSION_PRESETS, REASONING_EFFORTS } from "./types.ts"

/**
 * `Cli` normalizes parsed args and shares a lazily-created runtime context
 * between citty's hooks and lazy-loaded command modules.
 */
export class Cli {
  #ctx?: CliContext
  #errors = new Set<unknown>()
  #removeHandlers?: () => void

  async setup(args: CliArgsRaw) {
    if (this.#ctx) throw new Error("Cli.setup() called more than once")
    const tools = args.tools
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    const flags = {
      ...args,
      format: args.json ? "json" : args.format,
      tools: tools?.length ? tools : undefined,
    }
    this.#ctx = new CliContext(flags, createTimings({ parallel: flags.debug !== true }))
    const onWarning = (warning: Error) => this.ctx.warn(warning)
    process.on("warning", onWarning)
    // Cover both TUI startup still unwinding and awaited resource cleanup.
    let deadline: ReturnType<typeof setTimeout> | undefined
    this.ctx.events.once("exit", ({ code }) => {
      deadline = setTimeout(() => process.exit(code === 0 ? 1 : code), 8000)
    })
    this.#removeHandlers = () => {
      clearTimeout(deadline)
      process.off("warning", onWarning)
    }
    await this.run(() => this.ctx.loadConfig())
  }

  get ctx(): CliContext {
    if (!this.#ctx) throw new Error("Cli.setup() must be called before ctx is accessed")
    return this.#ctx
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (error) {
      try {
        this.ctx.logger.detach("tui")
        this.ctx.logger.error("Error:", error)
        this.#errors.add(error) // track errors that have been logged
      } catch {}
      throw error
    }
  }

  async cleanup(): Promise<void> {
    const ctx = this.#ctx
    if (!ctx) return
    try {
      await ctx.cleanup()
    } catch (error) {
      // A cleanup failure must not turn SIGINT/SIGTERM into Citty's status 1.
      if (!ctx.exitCode) throw error
    } finally {
      this.#removeHandlers?.()
      if (this.#errors.size) {
        const e = console.error.bind(console)
        console.error = (...msg: unknown[]) => {
          if (this.#errors.has(msg[0])) return
          e(...msg)
        }
      }
    }
  }
}

export function mainCommand(cli = new Cli()) {
  return defineCommand({
    meta: {
      name: "zaly",
      version: typeof __VERSION__ === "string" ? __VERSION__ : "dev",
      description: "Conversational coding agent",
    },
    args: {
      prompt: {
        type: "string",
        description: "Prompt to send to the agent in non-interactive mode",
        alias: ["p"],
      },
      "initial-prompt": {
        type: "string",
        description: "Prompt to submit automatically once interactive TUI startup completes",
      },
      "btw-file": {
        type: "string",
        description:
          "Internal handoff JSON path used when launching a forked `/btw` side-panel window",
      },
      format: {
        type: "string",
        description: "Ask the agent to reply in the given format (json, yaml, html, etc.)",
      },
      json: {
        type: "boolean",
        description: "Ask the agent to reply in JSON format (shorthand for `--format json`)",
      },
      debug: {
        type: "boolean",
        description: "Enable debug logging",
      },
      agent: {
        type: "string",
        description:
          "External ACP agent to run instead of zaly's built-in agent (e.g. agy, claude, opencode, or a key from `agents` in config.json)",
      },
      "agent-cmd": {
        type: "string",
        description: "Custom command line to launch an external ACP stdio server",
      },
      "agent-mode": {
        type: "string",
        description:
          "Initial execution/permission mode for an ACP agent (e.g. default, accept-edits, auto, plan)",
      },
      "agent-tools": {
        type: "boolean",
        description:
          "Expose Zaly tools (grep, find, fetch) to ACP agents over local MCP; pass --no-agent-tools for pure standard agent mode",
      },
      local: {
        type: "boolean",
        description:
          "Use Zaly's built-in non-ACP agent even when `agent` is set in config.json (shorthand for `--agent local`)",
      },
      model: {
        type: "string",
        alias: ["m"],
        description:
          "Model id (provider/model). When omitted: uses the resumed session's model, else the last model saved in the user state directory, else a built-in fallback.",
      },
      new: {
        alias: ["n"],
        type: "boolean",
        description: "Start a new session (default; overrides `--resume` and `--session`)",
      },
      resume: {
        alias: ["r"],
        type: "boolean",
        description: "Resume the most recent session for this workspace",
      },
      session: {
        type: "string",
        description: "Session id, file path, cwd or glob pattern to resume",
      },
      "no-skills": {
        type: "boolean",
        description: "Don't load any skills",
      },
      "no-plugins": {
        type: "boolean",
        description: "Don't load any plugins",
      },
      "no-themes": {
        type: "boolean",
        description: "Don't load any themes",
      },
      "no-commands": {
        type: "boolean",
        description: "Don't load any commands",
      },
      "no-packs": {
        type: "boolean",
        description: "Don't load any resource packs",
      },
      "no-mcp": {
        type: "boolean",
        description: "Don't connect Remote MCP servers configured in config.json",
      },
      "forward-mcp": {
        type: "boolean",
        description:
          "Forward configured Remote MCP servers to external ACP agents (by default only entries with `acp: true` are forwarded)",
      },
      tools: {
        type: "string",
        description: "Tools to enable (comma-separated). Defaults to the standard tool list.",
      },
      plugin: {
        type: "string",
        description: "Load an extra plugin file (mainly for development)",
      },
      reasoning: {
        type: "enum",
        alias: ["thinking"],
        options: [...REASONING_EFFORTS],
        description: "Reasoning / thinking effort level",
      },
      theme: {
        type: "string",
        description: "Theme name (bundled) or path to a theme file",
      },
      yolo: {
        type: "boolean",
        alias: ["y"],
        description: "Use the yolo permissions preset (allow everything)",
      },
      permission: {
        type: "enum",
        options: [...PERMISSION_PRESETS],
        description:
          "Permission preset (strict=ask for file access, readonly=allow reads anywhere, permissive=allow reads anywhere and workspace writes, yolo=allow all file access). Overrides `yolo` if both are present.",
      },
      "print-config": {
        type: "boolean",
        description: "Print the resolved config and exit",
      },
      mode: {
        type: "enum",
        options: ["scrollback", "fullscreen"],
        description: "Terminal mode",
      },
    },

    setup: ({ args }) => cli.setup(args),

    // Lazy subcommand loading — each module is only imported when its
    // command name appears on the cli. The factory pattern lets us hand
    // each subcommand the shared `cli` so it can read `cli.config`.
    subCommands: {
      mcp: () => import("./commands/mcp.ts").then((m) => m.mcpCommand(cli)),
      models: () => import("./commands/models.ts").then((m) => m.modelsCommand(cli)),
      reopen: () => import("./commands/reopen.ts").then((m) => m.reopenCommand(cli)),
    },

    // Citty fires `run` AFTER a subcommand returns, so guard against the
    // TUI launching on top of `zaly models`, `zaly session list`, …
    // `args._.length > 0` means a non-flag positional was present, i.e.
    // a subcommand consumed the invocation.
    async run({ args }) {
      if (args._.length > 0) return

      if (cli.ctx.flags.plugin && !cli.ctx.flags.plugin.match(/\.m?(js|ts)$/)) {
        await cli.run(() => {
          throw new Error(
            `Invalid plugin file: ${cli.ctx.flags.plugin}. Must be a .js, .mjs, .ts, or .mts file.`
          )
        })
      }

      if (cli.ctx.flags.printConfig)
        return await import("./commands/config.ts").then(({ run }) => cli.run(() => run(cli.ctx)))

      if (cli.ctx.headless)
        return await import("./commands/headless.ts").then(({ run }) => cli.run(() => run(cli.ctx)))

      await import("./commands/tui.ts").then(({ run }) => cli.run(() => run(cli.ctx)))
    },

    async cleanup() {
      await cli.cleanup()
    },
  })
}
