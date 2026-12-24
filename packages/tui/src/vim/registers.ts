import type { MaybePromise } from "@zaly/shared"
import type { BufferFragment } from "../input/document.ts"
import type { BufferView } from "../input/view.ts"

import { normalizeEol } from "@zaly/shared/text"
import { documentText } from "../input/document.ts"

export type VimRegister = { text: string; linewise: boolean; fragment?: BufferFragment }
export type VimClipboard = {
  /** Text infers linewise puts; fragments are characterwise; typed registers preserve their kind. */
  read: (view?: BufferView) => MaybePromise<string | BufferFragment | VimRegister | undefined>
  write: (value: VimRegister) => MaybePromise<unknown>
}
export type VimRegisterOptions = {
  /** Route unqualified register operations to the unnamed register or the system clipboard. */
  defaultRegister?: '"' | "+" | (() => '"' | "+")
  clipboard?: VimClipboard
  /** Notification after a register write. Black-hole operations do not emit it. */
  onYank?: (value: VimRegister) => void
  /** Reports clipboard-provider failures without interrupting editing. */
  onError?: (error: unknown) => void
}

/** Local registers plus an optional asynchronous system-clipboard provider. */
export class VimRegisters {
  readonly #values = new Map<string, VimRegister>()
  readonly #opts: VimRegisterOptions
  #io: Promise<void> = Promise.resolve()

  constructor(opts: VimRegisterOptions) {
    this.#opts = opts
  }

  defaultName(): '"' | "+" {
    const name = this.#opts.defaultRegister
    return (typeof name === "function" ? name() : name) ?? '"'
  }

  get(name = '"'): Readonly<VimRegister> | undefined {
    const value = this.#values.get(name)
    return value ? { ...value } : undefined
  }

  write(name: string, value: VimRegister): void {
    if (name === "_") return
    if (value.linewise && !value.text.endsWith("\n")) value = { ...value, text: `${value.text}\n` }
    this.#values.set(name, { ...value })
    this.#values.set('"', { ...value })
    if (name === "+" && this.#opts.clipboard) {
      const clipboard = this.#opts.clipboard
      const copy = { ...value }
      void this.#enqueue(() => clipboard.write(copy))
    }
    this.#opts.onYank?.({ ...value })
  }

  read(name: string, view?: BufferView): MaybePromise<Readonly<VimRegister> | undefined> {
    if (name === "_") return undefined
    if (name !== "+") return this.get(name)
    const clipboard = this.#opts.clipboard
    if (!clipboard) return undefined
    return this.#enqueue(async () => {
      const content = await clipboard.read(view)
      if (content === undefined) return undefined
      const value =
        typeof content !== "string" && "lines" in content
          ? { fragment: content, linewise: false, text: documentText(content.lines) }
          : content
      const previous = this.#values.get("+")
      const text = normalizeEol(typeof value === "string" ? value : value.text, { loneCr: "\n" })
      const register =
        typeof value === "string"
          ? {
              ...(previous?.text === text ? previous : {}),
              linewise: previous?.text === text ? previous.linewise : text.endsWith("\n"),
              text,
            }
          : { ...value, text }
      this.#values.set("+", register)
      return { ...register }
    })
  }

  async waitForIdle(): Promise<void> {
    let pending: Promise<void>
    do {
      pending = this.#io
      // oxlint-disable-next-line no-await-in-loop
      await pending
    } while (pending !== this.#io)
  }

  #enqueue<T>(fn: () => MaybePromise<T>): Promise<T | undefined> {
    const result = this.#io.then(fn).catch((error: unknown) => {
      if (this.#opts.onError) this.#opts.onError(error)
      else {
        // oxlint-disable-next-line no-console
        console.error("Vim clipboard failed:", error)
      }
      return undefined
    })
    this.#io = result.then(() => {})
    return result
  }
}
