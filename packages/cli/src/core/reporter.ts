import type { Node, RenderCtx } from "@zaly/tui"
import type { TuiReporterOpts } from "@zaly/tui/services/logger"
import type { CliContext } from "./ctx.ts"

import { TuiReporter } from "@zaly/tui/services/logger"

/**
 * `Cli` carries parsed args + lazily-resolved config between citty's
 * `setup` hook and the lazy-loaded subcommand modules. Subcommands grab
 * `cli.config` when they run; bare invocation falls through to the TUI.
 */
export class CliReporter extends TuiReporter {
  #ctx: CliContext
  #renderCtx?: RenderCtx
  #queue: Promise<unknown> = Promise.resolve()

  constructor(ctx: CliContext, opts: TuiReporterOpts = {}) {
    super({ stacktrace: ctx.flags.debug, styles: { log: { style: "text" } }, ...opts })
    this.#ctx = ctx
    this.attach({
      append: (node, log) =>
        void this.append(node, {
          stderr: this.#ctx.headless && log.level !== "log",
        }),
    })
  }

  async append(node: () => Node, opts: { stderr?: boolean } = {}): Promise<void> {
    // Reassign so `exit()` (and the next append) can await the tail.
    // Discarding the chained promise — as `void this.#queue.then(...)`
    // did — leaves `#queue` as the original `Promise.resolve()`,
    // making `await this.#queue` a no-op and racing process.exit().
    this.#queue = this.#queue
      .then(() => this.#append(node, opts))
      .catch((error) => process.stderr.write(`Logger error: ${error}\n`))
    await this.#queue
  }

  async #append(node: () => Node, opts: { stderr?: boolean } = {}): Promise<void> {
    const { createCtx, createRender } = await import("@zaly/tui")
    this.#renderCtx ??= await createCtx({ theme: await this.#ctx.theme().catch(() => undefined) })
    const rows = await createRender(node, this.#renderCtx)
    const stream = opts.stderr ? process.stderr : process.stdout
    stream.write(`${rows.join("\n")}\n`)
  }

  async flush(): Promise<void> {
    await this.#queue
  }
}
