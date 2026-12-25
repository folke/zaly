import type { Node } from "../core/node.ts"
import type { Action } from "../input/actions.ts"
import type { TextBuffer } from "../input/buffer.ts"
import type { InputController } from "../input/controller.ts"
import type { BufferView } from "../input/view.ts"
import type { VimApi } from "./api.ts"
import type { VimShared, VimTarget } from "./core/state.ts"
import type { VimChanges } from "./editing/change.ts"
import type { VimRegister } from "./registers.ts"
import type {
  VimContext,
  VimMap,
  VimMapping,
  VimMapOptions,
  VimMode,
  VimModeName,
  VimOpt,
  VimOptions,
} from "./types.ts"
import type { VimVariables } from "./variables.ts"

import { Emitter } from "@zaly/shared"
import { createStore, signal } from "../core/reactive.ts"
import { createVimApi } from "./api.ts"
import { registerBuiltins } from "./builtin/builtin.ts"
import { engine } from "./core/engine.ts"
import { vimKeys } from "./core/keys.ts"
import { createTarget } from "./core/state.ts"
import { defaultVimOpt, validateVimOpt } from "./opt.ts"
import { VimRegisters } from "./registers.ts"
import { scopedVariables } from "./variables.ts"

export { vimKeys } from "./core/keys.ts"

type Entry = VimMap & { builtin: boolean; default: boolean; sequence: readonly string[] }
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

/** Public Vim instance: shared configuration/registers and typed per-view editing state. */
export class Vim {
  readonly #events = new Emitter<{ change: Record<string, never> }>()
  readonly opt: VimOpt
  readonly api: VimApi
  readonly g: VimVariables = Object.create(null) as VimVariables
  readonly #bufferVariables = new WeakMap<object, VimVariables>()
  readonly #viewVariables = new WeakMap<object, VimVariables>()
  readonly #maps: Entry[] = []
  readonly #actionSequences = new WeakMap<Action, Map<string, readonly string[]>>()
  readonly #focus = signal<BufferView | undefined>(undefined)

  readonly #targets = new WeakMap<BufferView, VimTarget>()
  readonly #shared: VimShared
  readonly #registers: VimRegisters
  readonly #changes: VimChanges = {}
  readonly #pending = new Map<Promise<void>, (() => boolean) | undefined>()

  #id = 0
  #registeringBuiltins = true

  constructor({ opt = {}, clipboard, onYank, onError }: VimOptions = {}) {
    const state = createStore<VimOpt>({ ...defaultVimOpt })
    this.opt = new Proxy(state, {
      get: (target, key) => {
        if (!Object.hasOwn(defaultVimOpt, key)) return undefined
        return Reflect.get(target, key)
      },
      set: (target, key, value) => {
        if (!Object.hasOwn(defaultVimOpt, key))
          throw new Error(`Unknown Vim option: ${String(key)}`)
        validateVimOpt({ [key]: value })
        if (Reflect.get(target, key) === value) return true
        Reflect.set(target, key, value)
        void this.#events.emit("change", {})
        return true
      },
    })
    Object.assign(this.opt, opt)
    this.#registers = new VimRegisters({ clipboard, onError, onYank }, () =>
      this.opt.clipboard === "unnamedplus" ? "+" : '"'
    )
    this.#shared = {
      changes: this.#changes,
      events: this.#events,
      onError,
      registers: this.#registers,
      track: (pending, waiting) => {
        this.#pending.set(pending, waiting)
        void pending.then(
          () => this.#pending.delete(pending),
          () => this.#pending.delete(pending)
        )
      },
    }
    this.api = createVimApi(this, (view) => {
      this.attach(view)
      return this.#targets.get(view)!
    })
    registerBuiltins(this)
    this.#registeringBuiltins = false
  }

  /** Plugin-owned variables, separate from typed editor state. */
  b(buffer: TextBuffer): VimVariables {
    return scopedVariables(this.#bufferVariables, buffer)
  }
  w(view: BufferView): VimVariables {
    return scopedVariables(this.#viewVariables, view)
  }

  /** Keyboard adapter for one input. All configuration and state access stay on Vim. */
  controller(): InputController {
    let target: BufferView | undefined
    const state = (view: BufferView) => {
      target = view
      this.attach(view)
      return this.#targets.get(view)!
    }
    const cursorStyle = () => {
      const current = target ? this.#targets.get(target) : undefined
      if (current) return engine.getCursorStyle(current)
      return this.opt.initialmode === "insert" ? "bar" : "block"
    }
    const deactivate = (view: BufferView) => {
      if (this.focus === view) this.focus = undefined
      else if (this.#targets.has(view)) engine.deactivate(this.#targets.get(view)!)
    }
    const opt = this.opt
    const viewOptions = {
      get autoIndent() {
        return opt.autoindent
      },
      get expandTab() {
        return opt.expandtab
      },
      get shiftRound() {
        return opt.shiftround
      },
      get shiftWidth() {
        return opt.shiftwidth
      },
      get tabWidth() {
        return opt.tabwidth
      },
      get wrap() {
        if (!opt.wrap) return "none"
        return opt.linebreak ? "word" : "char"
      },
    }
    const defaults = new WeakMap<BufferView, () => void>()
    const bind = (view: BufferView) => {
      if (!defaults.has(view)) defaults.set(view, view.setDefaults(viewOptions))
    }
    const release = (view: BufferView) => {
      defaults.get(view)?.()
      defaults.delete(view)
    }
    return {
      attach: (view) => {
        bind(view)
        state(view)
      },
      blur: deactivate,
      capture: (key, view, context) => {
        const scope = state(view)
        let id = 0
        scope.actionMaps = context?.actions
          .bindings(context.node)
          .flatMap(({ action, dispatch, node }) => {
            let sequences = this.#actionSequences.get(action)
            if (!sequences) this.#actionSequences.set(action, (sequences = new Map()))
            return Object.entries(action.vim ?? {}).flatMap(([mode, bindings]) =>
              bindings.map((keys) => {
                let sequence = sequences.get(keys)
                if (!sequence) sequences.set(keys, (sequence = vimKeys(keys)))
                return {
                  desc: action.desc,
                  id: --id,
                  keys,
                  mapping: (ctx: VimContext) => {
                    dispatch({ count: ctx.count, explicitCount: ctx.explicitCount, key })
                  },
                  mode: mode as VimMode,
                  node,
                  remap: false,
                  sequence,
                }
              })
            )
          })
          .toReversed()
        engine.captureKey(scope, key)
      },
      get cursorStyle() {
        return cursorStyle()
      },
      detach: (view) => {
        deactivate(view)
        release(view)
      },
      focus: (view) => {
        bind(view)
        state(view)
        this.focus = view
      },
      getMode: (view) => {
        if (view.signal.aborted) return undefined
        this.attach(view)
        return this.#targets.get(view)!.state.mode.get()
      },
      key: (key, view) => engine.handleKey(state(view), key),
      unmount: (view) => {
        deactivate(view)
        release(view)
      },
      viewOptions,
    }
  }

  /** Reactive mode of the focused view; undefined when no Vim view has focus. */
  get mode(): VimMode | undefined {
    const view = this.focus
    return view ? this.#targets.get(view)?.state.mode.get() : undefined
  }

  /** Reactive description of the focused view's pending operator, without counts or motion keys. */
  get operator(): Readonly<{ keys: string; desc?: string }> | undefined {
    const view = this.focus
    return view ? engine.getOperator(this.#targets.get(view)!) : undefined
  }

  /** Read a register, consulting the clipboard provider for +. */
  async getRegister(name = '"'): Promise<Readonly<VimRegister> | undefined> {
    return this.#registers.read(name, this.focus)
  }

  async waitForIdle(): Promise<void> {
    // oxlint-disable eslint/no-await-in-loop -- Drain work added while preceding operations complete.
    do {
      const pending = [...this.#pending]
        .filter(([, waiting]) => !waiting?.())
        .map(([promise]) => promise)
      await Promise.all(pending)
      await this.#registers.waitForIdle()
    } while ([...this.#pending.values()].some((waiting) => !waiting?.()))
    // oxlint-enable eslint/no-await-in-loop
  }

  get maps(): readonly VimMap[] {
    return this.#maps.map(({ id, keys, mode, mapping, remap, desc, default: isDefault }) => ({
      default: isDefault,
      desc,
      id,
      keys,
      mapping,
      mode,
      remap,
    }))
  }

  map(keys: string, mapping: VimMapping, opts: VimMapOptions = {}): () => void {
    const abortSignal = opts.signal
    if (abortSignal?.aborted) return () => {}
    const sequence = vimKeys(keys)
    if (typeof mapping === "string") vimKeys(mapping)
    const requested = opts.mode ?? "n"
    const selected = typeof requested === "string" ? [requested] : requested
    const entries = [...new Set(selected.map((mode) => modes[mode]))].map((mode) => {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Runtime validation for JavaScript callers.
      if (!mode) throw new Error("Unknown Vim mapping mode")
      return {
        builtin: this.#registeringBuiltins,
        default: opts.default ?? this.#registeringBuiltins,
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
    let removed = false
    const remove = () => {
      if (removed) return
      removed = true
      abortSignal?.removeEventListener("abort", remove)
      for (const entry of entries) this.#maps.splice(this.#maps.indexOf(entry), 1)
      this.#changed()
    }
    abortSignal?.addEventListener("abort", remove, { once: true })
    if (abortSignal?.aborted) remove()
    else this.#changed()
    return remove
  }

  resolve(
    sequence: readonly string[],
    mode: VimMode,
    builtin = false,
    actionMaps: readonly (VimMap & { sequence: readonly string[]; node?: Node })[] = []
  ): { exact?: VimMap; prefix: boolean; timeout: boolean } {
    const seen = new Set<string>()
    let exact: VimMap | undefined
    let prefix = false
    let custom = false
    const maps: (VimMap & { builtin?: boolean; sequence: readonly string[] })[] = [
      ...this.#maps.filter((entry) => entry.default),
      ...actionMaps.filter((map) => !map.node),
      ...this.#maps.filter((entry) => !entry.default),
      ...actionMaps.filter((map) => map.node),
    ]
    for (let i = maps.length - 1; i >= 0; i--) {
      const entry = maps[i]
      if (entry.mode !== mode || (builtin && !entry.builtin)) continue
      const keys = entry.sequence.includes("<leader>")
        ? entry.sequence.flatMap((key) => (key === "<leader>" ? vimKeys(this.opt.leader) : [key]))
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
    if (this.#targets.has(view)) return
    const target = createTarget(this, view, this.#shared, engine)
    this.#targets.set(view, target)
    engine.initialize(target)
    view.signal.addEventListener(
      "abort",
      () => {
        if (this.focus === view) this.focus = undefined
        else if (this.#targets.has(view)) engine.deactivate(this.#targets.get(view)!)
        this.#targets.delete(view)
      },
      { once: true }
    )
  }

  get focus(): BufferView | undefined {
    return this.#focus.get()
  }
  set focus(view: BufferView | undefined) {
    if (view && (!this.#targets.has(view) || view.signal.aborted))
      throw new Error("Vim view is not attached")
    if (view === this.focus) return
    const previous = this.focus
    if (previous) engine.deactivate(this.#targets.get(previous)!)
    this.#focus.set(view)
  }

  #changed(): void {
    void this.#events.emit("change", {})
  }
}
