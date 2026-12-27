// oxlint-disable no-await-in-loop
import type { Agent } from "@zaly/agent"
import type { Message } from "@zaly/ai"
import type { MaybePromise } from "@zaly/shared"
import type { StyleBuilder } from "@zaly/tui/style"
import type { CompletionSource } from "@zaly/tui/widgets/autocomplete"
import type { Input, InputValue } from "@zaly/tui/widgets/input"
import type { App } from "./app.ts"

import { toAccessor } from "@zaly/tui"
import { renderFileRef } from "@zaly/tui/widgets/completions"
import { input } from "@zaly/tui/widgets/input"
import { ActionsComposer } from "./composer/actions.ts"
import { BashComposer } from "./composer/bash.ts"
import { FilesComposer } from "./composer/files.ts"
import { persistHistory } from "./composer/history.ts"
import { MessageComposer } from "./composer/message.ts"

export type { FileRef } from "./composer/files.ts"

export type ComposerCtx = {
  cwd?: string
  value: string
  app: App
  message?: Message<"user">
  stop: () => void
}

export type ComposerFormatCtx = ComposerCtx & {
  style: StyleBuilder
}

export type ComposerSubmitCtx = ComposerCtx &
  InputValue & {
    extra: Message[]
    agent: Agent
  }

export type ComposerPlugin = {
  complete?: CompletionSource
  name: string
  when?: RegExp | ((value: string, ctx: ComposerCtx) => boolean)
  format?: (value: string, ctx: ComposerFormatCtx) => MaybePromise<string | undefined>
  validate?: (value: string, ctx: ComposerCtx) => true | string
  submit?: (value: string, ctx: ComposerSubmitCtx) => MaybePromise
}

type PluginFeat = "format" | "validate" | "submit"

export class Composer {
  #app: App
  #plugins: ComposerPlugin[] = []
  #input?: Input

  constructor(app: App) {
    this.#app = app
  }

  ctx<T extends { value: string }>(ctx: T): ComposerCtx & T {
    return {
      app: this.#app,
      message: undefined,
      stop: () => true,
      ...ctx,
    }
  }

  get input(): Input {
    if (!this.#input) throw new Error("Composer input is not initialized yet.")
    return this.#input
  }

  get value(): string {
    return this.#input?.text ?? ""
  }

  set value(v: string) {
    if (!this.#input) throw new Error("Composer input is not initialized yet.")
    this.#input.replace(v)
  }

  add(plugin: ComposerPlugin): void {
    this.#plugins.push(plugin)
  }

  match<T extends PluginFeat>(
    feat: T,
    plugin: ComposerPlugin,
    ctx: ComposerCtx
  ): plugin is ComposerPlugin & Record<T, NonNullable<ComposerPlugin[T]>> {
    if (typeof plugin[feat] !== "function") return false
    if (plugin.when instanceof RegExp) {
      plugin.when.lastIndex = 0
      return plugin.when.test(ctx.value)
    }
    if (typeof plugin.when === "function") return plugin.when(ctx.value, ctx)
    return true
  }

  *plugins<T extends PluginFeat>(feat: T, ctx: ComposerCtx) {
    let stopped = false
    ctx.stop = () => (stopped = true)
    for (const p of this.#plugins) {
      if (this.match(feat, p, ctx)) yield p
      // oxlint-disable-next-line typescript/no-unnecessary-condition
      if (stopped) {
        yield false
        return
      }
    }
  }

  async format(value: string, opts: { cwd?: string; style: StyleBuilder }): Promise<string> {
    const ctx = this.ctx({ value, ...opts })
    for (const plugin of this.plugins("format", ctx)) {
      if (plugin === false) break
      const formatted = await plugin.format(value, ctx)
      value = formatted ?? value
    }
    return value
  }

  validate(value: string): boolean {
    const ctx = this.ctx({ value })
    for (const plugin of this.plugins("validate", ctx)) {
      if (plugin === false) break
      const valid = plugin.validate(value, ctx)
      if (valid !== true) {
        this.#app.notify(valid, { level: "error" })
        return false
      }
    }
    return true
  }

  async submit(value: InputValue): Promise<void> {
    if (value.value.trim() === "" && value.attachments.length === 0) return
    const ctx = this.ctx({ ...value, agent: this.#app.agent, extra: [] })
    for (const plugin of this.plugins("submit", ctx)) {
      if (plugin === false) return
      await plugin.submit(value.value, ctx)
    }
    void this.#app.renderer.stream.scrollBottom()

    if (!ctx.message) return
    ctx.agent.send([ctx.message, ...ctx.extra])
    void ctx.agent.waitIdle()
  }

  get ui() {
    const ret = (this.#input = input({
      canAttach: (att) => {
        const model = this.#app.agent.model
        if (!model) return false
        if (att.type === "image" && model.canAttach("image")) return true
        if (att.type === "pdf" && model.canAttach("pdf")) return true
        return false
      },
      format: (value, ctx) => this.format(value, ctx),
      history: this.#app.config.state.$.inputHistory ?? [],
      maxHeight: toAccessor(() => Math.max(1, Math.floor(this.#app.renderer.terminal.rows / 3))),
      placeholder: " Ask zaly anything… (/ for actions)",
      renderObject: renderFileRef,
      validate: (value: string) => this.validate(value),
    }).on("submit", (value) => this.submit(value)))
      .on("attach", ({ attachment }) => {
        if (attachment.type === "paste")
          this.#app.notify("Paste again to expand the content.", { level: "info" })
      })
      .on("history", ({ added }) =>
        this.#app.config.state.update(async (s) => {
          const entry = await persistHistory(added, this.#app.config.state.dir)
          const history = [...(s?.inputHistory ?? []), entry].slice(-100)
          ret.history = history
          return { ...s, inputHistory: history }
        })
      )
    return this.#input
  }

  async pickHistory(): Promise<void> {
    if (!this.#input) return
    await this.#app.config.state.refresh()
    const history = this.#app.config.state.$.inputHistory ?? []
    const items = history
      .map((entry) => ({ entry, text: typeof entry === "string" ? entry : entry.value }))
      .toReversed()
    const ret = await this.#app.pick({
      clearInput: false,
      items,
      reverse: true,
      sort: true,
    })
    if (ret) this.#input.replace(typeof ret.entry === "string" ? ret.entry : ret.entry.fragment)
  }
}

export async function createComposer(app: App): Promise<Composer> {
  const composer = new Composer(app)
  composer.add(new ActionsComposer())
  composer.add(new MessageComposer())
  composer.add(new BashComposer())
  composer.add(new FilesComposer())
  return composer
}
