import type { BufferView } from "@zaly/tui/edit"
import type { Vim, VimOpt } from "@zaly/tui/vim"
import type { App } from "./app.ts"

/** App-wide editing configuration, shared by every input on the renderer. */
export class AppInput {
  readonly #app: App
  #vim?: Vim
  #applied?: VimOpt
  #extras?: () => void

  constructor(app: App) {
    this.#app = app
  }

  get vim(): Vim | undefined {
    return this.#vim
  }

  async update(): Promise<void> {
    if (!this.#app.$.vim.enabled) {
      if (this.#vim) {
        this.#app.renderer.input.controllerFactory = undefined
        this.#extras?.()
        this.#extras = undefined
        this.#vim = undefined
        this.#applied = undefined
        this.#app.state.vim = undefined
      }
      return
    }
    const { Vim, registerExtras } = await import("@zaly/tui/vim")
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- Settings may change while importing.
    if (!this.#app.$.vim.enabled) return
    if (!this.#vim) {
      const vim = new Vim({
        clipboard: {
          read: async (view?: BufferView) => {
            const { readClipboard } = await import("@zaly/tui/edit")
            return readClipboard(view)
          },
          write: (reg) => this.#app.yank(reg.text, { notify: false }),
        },
        onError: (error) => this.#app.ctx.logger.error(error),
        opt: this.#app.$.vim.opt,
      })
      this.#applied = { ...this.#app.$.vim.opt }
      this.#vim = vim
      this.#app.state.vim = {
        get mode() {
          return vim.mode
        },
        get operator() {
          return vim.operator
        },
      }
      this.#app.renderer.input.controllerFactory = () => vim.controller()
    }
    const vim = this.#vim
    const opt = this.#app.$.vim.opt
    for (const key of Object.keys(opt) as (keyof VimOpt)[]) {
      if (opt[key] !== this.#applied?.[key]) Reflect.set(vim.opt, key, opt[key])
    }
    this.#applied = { ...opt }
    if (this.#app.$.vim.extras && !this.#extras) this.#extras = registerExtras(vim)
    else if (!this.#app.$.vim.extras && this.#extras) {
      this.#extras()
      this.#extras = undefined
    }
  }
}

export async function createAppInput(app: App): Promise<AppInput> {
  const input = new AppInput(app)
  await input.update()
  app.config.on("refresh", () => input.update())
  app.config.on("update", () => input.update())
  return input
}
