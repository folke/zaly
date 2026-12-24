import type { InputController } from "../controller.ts"
import type { BufferView } from "../view.ts"
import type { VimChanges } from "./change.ts"
import type { VimRegister } from "./registers.ts"
import type { VimFindState } from "./runtime.ts"
import type {
  VimMap,
  VimMapping,
  VimMapOptions,
  VimMode,
  VimModeName,
  VimOptionValues,
  VimOptions,
} from "./types.ts"

import { Emitter } from "@zaly/shared"
import { createStore, signal } from "../../core/reactive.ts"
import { registerDefaults } from "./defaults.ts"
import { vimKeys } from "./keys.ts"
import { VimRegisters } from "./registers.ts"
import { VimRuntime } from "./runtime.ts"

export { vimKeys } from "./keys.ts"

type Entry = VimMap & { builtin: boolean; sequence: readonly string[] }
const modes: Record<VimModeName, VimMode> = {
  i: "insert",
  insert: "insert",
  n: "normal",
  normal: "normal",
  o: "operator",
  operator: "operator",
  v: "visual",
  visual: "visual",
}

/** Public Vim instance: shared configuration/registers and view-local editing runtimes. */
export class Vim {
  readonly #events = new Emitter<{ change: Record<string, never> }>()
  readonly opts: VimOptionValues
  readonly #maps: Entry[] = []
  readonly #focus = signal<BufferView | undefined>(undefined)

  readonly #runtimes = new WeakMap<BufferView, VimRuntime>()
  readonly #registers: VimRegisters
  readonly #find: VimFindState = {}
  readonly #changes: VimChanges = {}
  readonly #pending = new Set<Promise<void>>()
  readonly #initialMode: "normal" | "insert"
  readonly #onError?: VimOptions["onError"]

  #id = 0
  #defaults = true

  constructor({
    initialMode = "insert",
    clipboard,
    defaultRegister,
    onYank,
    onError,
    ...opts
  }: VimOptions = {}) {
    if (!["normal", "insert"].includes(initialMode)) throw new Error("Invalid Vim initial mode")
    this.#initialMode = initialMode
    this.#onError = onError
    this.#registers = new VimRegisters({ clipboard, defaultRegister, onError, onYank })
    const state = createStore<VimOptionValues>({
      leader: " ",
      tabWidth: 4,
      timeoutlen: 1000,
      wrap: "word",
    })
    this.opts = new Proxy(state, {
      get: (target, key) => {
        if (!["leader", "wrap", "tabWidth", "timeoutlen"].includes(String(key))) return undefined
        return Reflect.get(target, key)
      },
      set: (target, key, value) => {
        if (!["leader", "wrap", "tabWidth", "timeoutlen"].includes(String(key)))
          throw new Error(`Unknown Vim option: ${String(key)}`)
        if (
          key === "leader" &&
          (typeof value !== "string" || !value || value.toLowerCase().includes("<leader>"))
        )
          throw new Error("Invalid Vim leader")
        if (key === "wrap" && !["word", "char", "none"].includes(value))
          throw new Error("Invalid Vim wrap mode")
        if (
          (key === "tabWidth" || key === "timeoutlen") &&
          (!Number.isFinite(value) || value < (key === "tabWidth" ? 1 : 0))
        )
          throw new Error(`Invalid Vim ${key}`)
        if (Reflect.get(target, key) === value) return true
        Reflect.set(target, key, value)
        void this.#events.emit("change", {})
        return true
      },
    })
    Object.assign(this.opts, opts)
    registerDefaults(this)
    this.#defaults = false
  }

  /** Keyboard adapter for one input. All configuration and state access stay on Vim. */
  controller(): InputController {
    let target: BufferView | undefined
    const runtime = (view: BufferView) => {
      target = view
      this.attach(view)
      return this.#runtimes.get(view)!
    }
    const cursorStyle = () =>
      (target ? this.#runtimes.get(target)?.cursorStyle : undefined) ??
      (this.#initialMode === "insert" ? "bar" : "block")
    const deactivate = (view: BufferView) => {
      if (this.focus === view) this.focus = undefined
      else this.#runtimes.get(view)?.deactivate()
    }
    return {
      attach: (view) => {
        runtime(view)
      },
      blur: deactivate,
      capture: (key, view) => runtime(view).capture(key),
      get cursorStyle() {
        return cursorStyle()
      },
      detach: deactivate,
      focus: (view) => {
        runtime(view)
        this.focus = view
      },
      key: (key, view) => runtime(view).key(key),
      unmount: deactivate,
      viewOptions: this.opts,
    }
  }

  /** Reactive mode of the focused view; undefined when no Vim view has focus. */
  get mode(): VimMode | undefined {
    const view = this.focus
    return view ? this.#runtimes.get(view)?.mode : undefined
  }

  /** Reactive description of the focused view's pending operator, without counts or motion keys. */
  get operator(): Readonly<{ keys: string; desc?: string }> | undefined {
    const view = this.focus
    return view ? this.#runtimes.get(view)?.operator : undefined
  }

  /** Read a register, consulting the clipboard provider for +. */
  async getRegister(name = '"'): Promise<Readonly<VimRegister> | undefined> {
    return this.#registers.read(name, this.focus)
  }

  async waitForIdle(): Promise<void> {
    // oxlint-disable eslint/no-await-in-loop -- Drain work added while preceding operations complete.
    do {
      await Promise.all(this.#pending)
      await this.#registers.waitForIdle()
    } while (this.#pending.size)
    // oxlint-enable eslint/no-await-in-loop
  }

  get maps(): readonly VimMap[] {
    return this.#maps.map(({ id, keys, mode, mapping, remap, desc }) => ({
      desc,
      id,
      keys,
      mapping,
      mode,
      remap,
    }))
  }

  map(keys: string, mapping: VimMapping, opts: VimMapOptions = {}): () => void {
    const sequence = vimKeys(keys)
    if (typeof mapping === "string") vimKeys(mapping)
    const requested = opts.mode ?? "n"
    const selected = typeof requested === "string" ? [requested] : requested
    const entries = [...new Set(selected.map((mode) => modes[mode]))].map((mode) => {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Runtime validation for JavaScript callers.
      if (!mode) throw new Error("Unknown Vim mapping mode")
      return {
        builtin: this.#defaults,
        desc: opts.desc,
        id: ++this.#id,
        keys,
        mapping,
        mode,
        remap: opts.remap ?? false,
        sequence,
      }
    })
    this.#maps.push(...entries)
    this.#changed()
    let removed = false
    return () => {
      if (removed) return
      removed = true
      for (const entry of entries) this.#maps.splice(this.#maps.indexOf(entry), 1)
      this.#changed()
    }
  }

  resolve(
    sequence: readonly string[],
    mode: VimMode,
    builtin = false
  ): { exact?: VimMap; prefix: boolean; timeout: boolean } {
    const seen = new Set<string>()
    let exact: VimMap | undefined
    let prefix = false
    let custom = false
    for (let i = this.#maps.length - 1; i >= 0; i--) {
      const entry = this.#maps[i]
      if (entry.mode !== mode || (builtin && !entry.builtin)) continue
      const keys = entry.sequence.includes("<leader>")
        ? entry.sequence.flatMap((key) => (key === "<leader>" ? vimKeys(this.opts.leader) : [key]))
        : entry.sequence
      const id = JSON.stringify(keys)
      if (seen.has(id)) continue
      seen.add(id)
      if (!sequence.every((key, index) => keys[index] === key)) continue
      custom ||= !entry.builtin
      if (keys.length === sequence.length) exact = entry
      else if (keys.length > sequence.length) prefix = true
    }
    return { exact, prefix, timeout: !!exact || custom }
  }

  /** Initialize this view's runtime once for its lifetime. */
  attach(view: BufferView): void {
    if (view.buffer.signal.aborted || view.signal.aborted)
      throw new Error("Cannot attach a removed Vim surface")
    if (this.#runtimes.has(view)) return
    this.#runtimes.set(
      view,
      new VimRuntime(this, view, this.#registers, {
        changes: this.#changes,
        events: this.#events,
        find: this.#find,
        initialMode: this.#initialMode,
        onError: this.#onError,
        track: (pending) => {
          this.#pending.add(pending)
          void pending.then(
            () => this.#pending.delete(pending),
            () => this.#pending.delete(pending)
          )
        },
      })
    )
    view.signal.addEventListener(
      "abort",
      () => {
        if (this.focus === view) this.focus = undefined
        else this.#runtimes.get(view)?.deactivate()
        this.#runtimes.delete(view)
      },
      { once: true }
    )
  }

  get focus(): BufferView | undefined {
    return this.#focus.get()
  }
  set focus(view: BufferView | undefined) {
    if (view && (!this.#runtimes.has(view) || view.signal.aborted))
      throw new Error("Vim view is not attached")
    if (view === this.focus) return
    const previous = this.focus
    if (previous) this.#runtimes.get(previous)?.deactivate()
    this.#focus.set(view)
  }

  #changed(): void {
    void this.#events.emit("change", {})
  }
}
