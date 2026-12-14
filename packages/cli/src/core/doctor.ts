import type { MaybePromise } from "@zaly/shared"
import type { LogLevel } from "@zaly/shared/logger"
import type { Node } from "@zaly/tui"
import type { CliContext } from "./ctx.ts"

import { Logger, maxLogLevel } from "@zaly/shared/logger"
import { which } from "@zaly/shared/process"
import { TuiReporter } from "@zaly/tui/services/logger"
import { box } from "@zaly/tui/widgets/box"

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
    checks.push(...Object.entries(builtinChecks).map(([name, check]) => ({ check, name })))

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

export const builtinChecks: Record<string, (logger: Logger) => MaybePromise> = {
  clipboard: async (h) => {
    const hh = h.child("clipboard cli tools")
    const pb = which("pbcopy")
    if (pb) hh.success(`Found **pbcopy** at \`${pb}\``)
    else hh.error("**pbcopy** not found in `$PATH`")
    h.child("empty")
      .child("nested")
      .try(() => {
        throw new Error("nested error")
      })
  },
  tools: async (h) => {
    const hh = h.child("find & grep")
    const rg = which("rg")
    if (rg) hh.success(`Found **ripgrep** (rg) at \`${rg}\``)
    else hh.error("**ripgrep** (rg) not found in `$PATH`")
  },
}
