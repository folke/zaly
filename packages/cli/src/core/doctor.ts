import type { MaybePromise } from "@zaly/shared"
import type { LogLevel } from "@zaly/shared/logger"
import type { Node } from "@zaly/tui"
import type { CliContext } from "./ctx.ts"

import { sandboxHealth } from "@zaly/agent/health"
import { compareVersions } from "@zaly/config"
import { Logger, maxLogLevel } from "@zaly/shared/logger"
import { bash, which } from "@zaly/shared/process"
import { health as clipboardHealth } from "@zaly/tui/clipboard"
import { terminalHealth } from "@zaly/tui/health"
import { TerminalQueries } from "@zaly/tui/queries"
import { TuiReporter } from "@zaly/tui/services/logger"
import { box } from "@zaly/tui/widgets/box"
import pkg from "../../package.json" with { type: "json" }

export type HealthResult =
  | {
      type: "check"
      level: LogLevel
      msg: unknown[]
    }
  | {
      type: "group"
      name: string
      level: LogLevel
      children: HealthResult[]
    }

export type HealthGroup = Extract<HealthResult, { type: "group" }>

export type HealthCheck = {
  name: string
  check: (logger: Logger) => MaybePromise<any>
}

export class Doctor {
  #ctx: CliContext

  constructor(ctx: CliContext) {
    this.#ctx = ctx
  }

  #fragment(result: HealthResult): Node {
    const node = TuiReporter.node({
      level: result.level,
      msg: result.type === "check" ? result.msg : [result.name],
      stacktrace: this.#ctx.flags.debug,
      style: "icon",
      textColor: "inherit",
    })
    if (result.type === "check") return node
    return box(
      {},
      node,
      box({ padding: [0, 0, 0, 2] }, ...result.children.map((child) => this.#fragment(child)))
    )
  }

  widget(results: readonly HealthResult[]): Node {
    return box({ gap: 1 }, ...results.map((r) => this.#fragment(r)))
  }

  async check(): Promise<readonly Readonly<HealthGroup>[]> {
    const root = new Logger({ name: "doctor" }, { level: this.#ctx.logger.level })
    const groups = new Map<Logger, HealthGroup>()

    const add = (result: HealthResult, l: Logger) => {
      let group = groups.get(l)
      if (!group) {
        // oxlint-disable-next-line sort-keys
        group = { type: "group", name: l.meta.name, level: result.level, children: [] }
        groups.set(l, group)
      }
      group.children.push(result)
    }

    root.attach("doctor", (entry, l) =>
      // oxlint-disable-next-line sort-keys
      add({ type: "check", level: entry.level, msg: entry.msg }, l)
    )

    const checks = [...this.#ctx.plugins.health]
    checks.push(
      ...Object.entries(builtinChecks).map(([name, check]) => ({
        check: (logger: Logger) => check(logger, this.#ctx),
        name,
      }))
    )

    // Run all checks in parallel
    const ret = await Promise.all(
      checks.map(async (check) => {
        const child = root.child(check.name)
        await child.try(() => check.check(child))
        return child
      })
    )

    // Link all groups to their parents
    for (const [logger, group] of groups) if (logger.parent) add(group, logger.parent)

    // Roll up the log levels from the leaves to the root
    const rollup = (group: HealthGroup): LogLevel =>
      (group.level = maxLogLevel(
        group.children.map((child) => (child.type === "group" ? rollup(child) : child.level))
      ))

    const report = groups.get(root)
    if (report) rollup(report)

    return ret.map((logger) => groups.get(logger)).filter((group): group is HealthGroup => !!group)
  }
}

export const builtinChecks: Record<string, (logger: Logger, ctx: CliContext) => MaybePromise> = {
  bash: async (logger, ctx) => {
    const configured = ctx.$.system.bash
    if (configured?.length === 0) {
      logger.error("No Bash executable specified in `config.system.bash`.")
      return
    }
    const [command] = configured ?? bash()
    const executable = which(command, { update: true })
    if (executable) logger.success(`Using Bash executable: \`${executable}\``)
    else
      logger.error(
        `Bash executable not found: \`${command}\`. Check \`config.system.bash\` or install Bash.`
      )
  },
  clipboard: clipboardHealth,
  runtime: async (logger) => {
    const { bun, node } = process.versions
    const name = bun ? "Bun" : "Node.js"
    const version = bun || node
    const minimum = pkg.engines[bun ? "bun" : "node"].replace(/^>=\s*/, "")
    if ((await compareVersions(version, minimum)) >= 0)
      logger.success(`${name} ${version} (requires ${minimum} or newer)`)
    else logger.error(`${name} ${version} is unsupported; requires ${minimum} or newer.`)
  },
  sandbox: sandboxHealth,
  terminal: (logger, ctx) => {
    const queries = ctx.renderer?.queries
    return queries
      ? terminalHealth(logger, queries)
      : TerminalQueries.withTTY((tty) => terminalHealth(logger, tty))
  },
  tools: async (h) => {
    const hh = h.child("find & grep")
    const rg = which("rg")
    if (rg) hh.success(`Found **ripgrep** (rg) at \`${rg}\``)
    else hh.error("**ripgrep** (rg) not found in `$PATH`")
  },
}
