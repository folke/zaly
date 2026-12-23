import type { Vim } from "@zaly/tui/vim"
import type { App } from "./app.ts"

import { Input } from "@zaly/tui/widgets/input"

/** App-wide editing configuration, shared by every input on the renderer. */
export class AppInput {
  readonly #app: App
  #vim?: Vim

  constructor(app: App) {
    this.#app = app
  }

  get vim(): Vim | undefined {
    return this.#vim
  }

  async update(): Promise<void> {
    if (this.#app.$.vim.enabled && !this.#vim) {
      const { Vim } = await import("@zaly/tui/vim")
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Settings/instance may change while importing.
      if (!this.#app.$.vim.enabled || this.#vim) return
      const vim = new Vim({
        clipboard: {
          read: async () => {
            const input = this.#app.renderer.input.focused
            if (input instanceof Input) return input.readClipboard()
            const { clipboard } = await import("@zaly/tui/clipboard")
            const content = await clipboard.read("text")
            return content?.text
          },
          write: (reg) => this.#app.yank(reg.text, { notify: false }),
        },
        defaultRegister: () => (this.#app.$.vim.clipboard ? "+" : '"'),
        initialMode: "insert",
        onError: (error) => this.#app.ctx.logger.error(error),
      })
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
    if (!this.#app.$.vim.enabled && this.#vim) {
      this.#app.renderer.input.controllerFactory = undefined
      this.#vim = undefined
      this.#app.state.vim = undefined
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
