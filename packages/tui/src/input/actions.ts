import type { MaybePromise } from "@zaly/shared"
import type { ArgsOpts, ArgsResult } from "@zaly/shared/args"
import type { Node } from "../core/node.ts"
import type { VimMode } from "../vim/types.ts"
import type { KeyPattern } from "./keys.ts"
import type { RoutedKey } from "./router.ts"

import { Emitter } from "@zaly/shared"
import { Logger } from "@zaly/shared/logger"
import { vimKeys } from "../vim/core/keys.ts"
import { canonical } from "./keys.ts"

/**
 * Context handed to every action handler. Whether the action was
 * fired by a key, programmatic dispatch, command palette, or a plugin,
 * handlers see a uniform payload.
 */
export type ActionCtx<T extends ArgsOpts = ArgsOpts, N = void> = {
  /** The action id being dispatched. */
  readonly id: string
  readonly node?: Node
  /** The node dispatch started from — typically the focused node for
   *  key- or palette-triggered actions. `undefined` for purely
   *  programmatic dispatch with no anchor. */
  readonly target?: Node
  /** What triggered the dispatch. Open string for extensibility. */
  readonly source: "key" | "programmatic" | (string & {})
  /** When `source === "key"`, the originating routed key event. */
  readonly key?: RoutedKey
  /** Vim count; omitted for ordinary dispatch. */
  readonly count?: number
  readonly explicitCount?: boolean
  args?: ArgsResult<T>
} & (N extends Node
  ? {
      /** The node whose `actions[id]` handler matched, or `undefined` when
       *  the action was handled by a catalog-level `fn` (not tied to a
       *  specific node). */
      readonly node: N
    }
  : {})

export type ActionFn<T extends ArgsOpts = ArgsOpts, N = void> = (
  ctx: ActionCtx<T, N>
) => MaybePromise<unknown>

export type KeyBinding = Omit<ActionDef, "fn" | "keys"> & {
  id: string
  fn: ActionFn
  keys?: string | NonNullable<ActionDef["keys"]>
}

export type ActionKeySpec = {
  keys?: readonly string[]
} & Partial<Record<VimMode, readonly string[]>>

export type ActionKey = {
  keys?: readonly KeyPattern[]
  vim?: Partial<Record<VimMode, readonly string[]>>
}

const vimModes: readonly VimMode[] = ["normal", "insert", "visual", "operator"]

/**
 * Metadata + default bindings for a single action. Used as catalog
 * entries inside the `Actions` registry.
 *
 * - `desc` / `name`: human-facing copy for help screens, command palette.
 * - `keys`: default key pattern(s). The registry builds the router's
 *   keymap from these so apps don't have to wire bindings themselves.
 * - `hidden`: omit from command palette enumeration.
 * - `fn`: optional handler. When present, `dispatch(id)` calls it
 *   directly (used for global/app actions that aren't anchored to a
 *   widget instance). When absent, dispatch walks the focus chain
 *   looking for a node with `actions[id]`.
 */
export interface ActionDef<T extends ArgsOpts = ArgsOpts, N = void> extends ActionKeySpec {
  cmd?: string
  desc?: string
  hidden?: boolean
  args?: T
  source?: string
  fn?: ActionFn<T, N>
  /** Optional numeric priority for ordering in the command palette.
   * Higher number is higher priority. Defaults to 0 */
  priority?: number
}

/** Authored action definition including its registration id. */
export type ActionSpec<T extends ArgsOpts = ArgsOpts, N = void> = ActionDef<T, N> & { id: string }

export type Action<T extends ArgsOpts = ArgsOpts, N = void> = Omit<
  ActionDef<T, N>,
  keyof ActionKeySpec
> &
  ActionKey & {
    id: string
  }

export type ActionMap = Record<string, ActionDef>

/** Active ordinary or Vim bindings presented by which-key. */
export type ActionHint = Omit<Action, "keys"> & { keys: readonly string[] }

export type ActionFilter =
  | {
      cmd?: string
      id?: string | RegExp
      hidden?: boolean
      source?: string
      filter?: (info: Action) => boolean
    }
  | ((info: Action) => boolean)

function resolveKeys(action: ActionKeySpec): ActionKey {
  const keys = action.keys?.map(canonical)
  const explicit = vimModes.some((mode) => action[mode] !== undefined)
  const resolved: ActionKey = {}
  if (keys !== undefined) resolved.keys = keys
  if (explicit) {
    resolved.vim = {}
    for (const mode of vimModes)
      if (action[mode] !== undefined)
        resolved.vim[mode] = action[mode].map((sequence) => {
          vimKeys(sequence)
          return sequence
        })
  } else if (keys !== undefined) {
    const fallback = keys.map((key) => {
      if (key.length === 1 && key !== "<") return key
      let notation: string = key
      if (key.endsWith("<")) notation = `${key.slice(0, -1)}lt`
      else if (key.endsWith(">")) notation = `${key.slice(0, -1)}gt`
      return `<${notation}>`
    })
    resolved.vim = Object.fromEntries(vimModes.map((mode) => [mode, [...fallback]]))
  }
  return resolved
}

function filterAction(action?: Action, filter?: ActionFilter): action is Action {
  if (!action) return false
  if (!filter) return true
  if (typeof filter === "function") return filter(action)
  if (filter.cmd && filter.cmd !== action.cmd) return false
  if (filter.id) {
    if (typeof filter.id === "string" && filter.id !== action.id) return false
    if (filter.id instanceof RegExp && !filter.id.test(action.id)) return false
  }
  if (filter.hidden !== undefined && filter.hidden !== (action.hidden ?? false)) return false
  if (filter.filter && !filter.filter(action)) return false
  if (filter.source && filter.source !== action.source) return false
  return true
}

/** A single entry in a Node's `actions` dict.
 *
 *  Either a bare handler — the historical form, ideal for built-in
 *  widgets whose metadata lives in `defaultActions` — or the full
 *  `ActionInfo` shape (with a *required* `fn`). The object form lets
 *  widget / plugin authors colocate desc + keys + impl in one place;
 *  on mount, the metadata (everything except `fn`) is auto-registered
 *  into `ctx.actions` with `extend: false`, so it contributes defaults
 *  without clobbering anything the user already configured. */
export type NodeAction<T extends Node = Node> =
  | ActionFn<ArgsOpts, T>
  | (ActionDef<ArgsOpts, T> & { fn: ActionFn<ArgsOpts, T> })

/** Shape of a Node's `actions` dict — full action ids as keys. */
export type NodeActionMap<T extends Node = Node> = Record<string, NodeAction<T>>

type ActionEvents = {
  change: {}
}

type ActionRegistration = { action: Action; default: boolean }

/**
 * Runtime registry of action metadata + impls.
 *
 * `register(entries)` merges new `ActionInfo` objects into the catalog
 * by id — passing `{ "x": { keys: [...] } }` updates only the `keys`
 * field of `x`, preserving existing `fn`/`desc`. That lets docs,
 * bindings, and impls be registered in separate calls / from different
 * layers (bundled defaults, app-level overrides, plugin contributions).
 *
 * `dispatch(id, ctx)` runs the action:
 *   - If the catalog entry has `fn`, it's called directly (global
 *     actions).
 *   - Otherwise, the focus chain is walked from `ctx.target` (default:
 *     the router's focused node) up to the root, and the first node
 *     with `actions[id]` handles it.
 *
 * `list()` returns the catalog for command palette / help enumeration.
 */
export class Actions extends Emitter<ActionEvents> {
  readonly #registrations = new Map<string, ActionRegistration[]>()
  readonly #catalog = new Map<string, Action>()
  /** Optional focus-chain walker. Supplied by the Renderer so Actions
   *  doesn't have to know about the router directly. Returns the
   *  starting node (focused by default) so dispatch can walk up. */
  #getTarget: () => Node | undefined = () => undefined
  #logger: Logger
  #keymap: ReadonlyMap<string, string[]> = new Map()

  constructor(logger?: Logger) {
    super()
    this.#logger = logger ?? new Logger()
    this.on("change", () => this.#updateKeymap())
  }

  /** Internal — the Renderer wires this after construction. */
  setTargetResolver(fn: () => Node | undefined): void {
    this.#getTarget = fn
  }

  bind(binding: KeyBinding): () => void {
    const { id, keys, ...info } = binding
    return this.register({
      [id]: {
        ...info,
        ...(keys === undefined ? {} : { keys: typeof keys === "string" ? [keys] : keys }),
      },
    })
  }

  /**
   * Register or merge catalog entries. Values are shallow-merged into
   * existing entries by id.
   *
   * When `opts.default` is `true`, the new entry is merged *before* the
   * existing one, so it provides defaults.
   *
   * When `opts.default` is `false` (the default), the new entry is merged
   * *after* the existing one, so it overrides prior values.
   *
   * Returns an unregister function that rolls this call back.
   */
  register(actions: ActionMap | ActionSpec[], opts: { default?: boolean } = {}): () => void {
    const entries = Array.isArray(actions)
      ? Object.fromEntries(actions.map((a) => [a.id, a]))
      : actions
    const isDefault = opts.default ?? false
    const registered = Object.entries(entries).map(([id, info]) => {
      const {
        keys: _keys,
        normal: _normal,
        insert: _insert,
        visual: _visual,
        operator: _operator,
        ...metadata
      } = info
      const action: Action = { ...metadata, id, ...resolveKeys(info) }
      const entry: ActionRegistration = { action, default: isDefault }
      return { entry, id }
    })
    for (const { id, entry } of registered) {
      const layers = this.#registrations.get(id) ?? []
      layers.push(entry)
      this.#registrations.set(id, layers)
      this.#refresh(id)
    }
    void this.emit("change")
    return () => {
      let changed = false
      for (const { id, entry } of registered) {
        const layers = this.#registrations.get(id)
        const index = layers?.indexOf(entry) ?? -1
        if (!layers || index === -1) continue
        layers.splice(index, 1)
        if (layers.length === 0) this.#registrations.delete(id)
        this.#refresh(id)
        changed = true
      }
      if (changed) void this.emit("change")
    }
  }

  #refresh(id: string): void {
    const layers = this.#registrations.get(id)
    if (!layers?.length) {
      this.#catalog.delete(id)
      return
    }
    let action: Action = { id }
    for (const entry of layers) {
      action = entry.default ? { ...entry.action, ...action } : { ...action, ...entry.action }
    }
    this.#catalog.set(id, action)
  }

  /** Remove entries by id. */
  delete(filter: string[] | ActionFilter): void {
    const ids = Array.isArray(filter) ? filter : this.list(filter).map((a) => a.id)
    let changed = false
    for (const id of ids) {
      this.#registrations.delete(id)
      if (this.#catalog.delete(id)) changed = true
    }
    if (changed) void this.emit("change")
  }

  get(id: string): Action | undefined {
    return this.#catalog.get(id)
  }

  list(opts?: ActionFilter): Action[] {
    return [...this.#catalog.values()].filter((action) =>
      opts ? filterAction(action, opts) : true
    )
  }

  find(opts?: ActionFilter): Action | undefined {
    return this.list(opts)[0]
  }

  /**
   * Fire the action `id`. Returns `true` if anything handled it.
   *
   * Order:
   *   1. If the catalog entry has `fn`, call it with the full ctx.
   *   2. Otherwise walk `target` → root and fire the first node's
   *      `actions[id]`.
   *   3. Return `false` if nothing consumed.
   */
  dispatch(id: string, ctx?: Partial<ActionCtx>): boolean
  // oxlint-disable-next-line typescript/unified-signatures
  dispatch(action: Action, ctx?: Partial<ActionCtx>): boolean
  dispatch(idOrAction: string | Action, partial: Partial<ActionCtx> = {}): boolean {
    const id = typeof idOrAction === "string" ? idOrAction : idOrAction.id
    const action = typeof idOrAction === "string" ? this.#catalog.get(id) : idOrAction
    const target = partial.target ?? this.#getTarget()
    const source = partial.source ?? "programmatic"
    if (action?.fn) {
      const ctx: ActionCtx = { id, source, target, ...partial }
      const fn = action.fn
      this.#logger.try(() => fn(ctx), { id, name: "dispatch", source })
      return true
    }
    for (let node: Node | undefined = target; node !== undefined; node = node.parent) {
      if (this.#dispatchNode(id, node, { source, target, ...partial })) return true
    }
    return false
  }

  #dispatchNode(id: string, node: Node, partial: Partial<ActionCtx>): boolean {
    if (!node.isVisible() || !node.mounted) return false
    const entry = node.actions?.[id]
    const fn = typeof entry === "function" ? entry : entry?.fn
    if (typeof fn !== "function") return false
    const ctx = { id, node, source: "programmatic", ...partial }
    this.#logger.try(() => fn(ctx), { id, name: "dispatch", source: ctx.source })
    return true
  }

  /** Reachable bindings, highest precedence first. Shared by ordinary and Vim routing. */
  bindings(
    target = this.#getTarget()
  ): { action: Action; node?: Node; dispatch: (ctx: Partial<ActionCtx>) => boolean }[] {
    const actions = this.list().toSorted((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    const ret: { action: Action; node?: Node; dispatch: (ctx: Partial<ActionCtx>) => boolean }[] =
      []
    const nodes = [...(target?.actionTargets ?? [])]
    for (let node = target; node; node = node.parent) nodes.push(node)
    for (const node of new Set(nodes)) {
      if (!node.isVisible() || !node.mounted) continue
      for (const action of actions) {
        if (action.fn || !node.actions?.[action.id]) continue
        ret.push({
          action,
          dispatch: (ctx) =>
            this.get(action.id) === action &&
            this.#dispatchNode(action.id, node, { source: "key", target, ...ctx }),
          node,
        })
      }
    }
    for (const action of actions) {
      if (action.fn)
        ret.push({
          action,
          dispatch: (ctx) =>
            this.get(action.id) === action &&
            this.dispatch(action, { source: "key", target, ...ctx }),
        })
    }
    return ret
  }

  dispatchKey(
    routed: RoutedKey,
    opts: { targets?: boolean; node?: boolean; global?: boolean } = {}
  ): boolean {
    const target = this.#getTarget()
    const candidates = this.#keymap.get(routed.pattern) ?? []

    const actions = candidates
      .map((id) => this.get(id))
      .filter((a) => filterAction(a))
      .toSorted((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    if (!actions.length) return false
    const nodeActions = actions.filter((a) => !a.fn)
    const globalActions = (opts.global ?? true) ? actions.filter((a) => a.fn) : []

    // Explicit targets get first refusal, but do not bubble into ordinary input actions.
    if (opts.targets ?? opts.node ?? true) {
      for (const t of target?.actionTargets ?? []) {
        for (const a of nodeActions)
          if (this.#dispatchNode(a.id, t, { key: routed, source: "key", target: t })) return true
      }
    }
    if ((opts.node ?? true) && target) {
      for (const a of nodeActions)
        if (this.dispatch(a, { key: routed, source: "key", target })) return true
    }

    // Global actions
    for (const a of globalActions) if (this.dispatch(a, { key: routed, source: "key" })) return true

    return false
  }

  /**
   * Build a `canonical-key → action-id[]` keymap from every catalog
   * entry's `keys` field. Multiple actions can share the same default
   * binding (e.g. both `input.submit` and `menu.select` default to
   * `enter`) — the router's dispatch tries each candidate in order
   * and the first whose handler is reachable on the focus chain
   * wins. Registration order defines priority; later wins.
   */
  #updateKeymap(): void {
    const out = new Map<string, string[]>()
    for (const [id, info] of this.#catalog) {
      if (!info.keys) continue
      for (const key of info.keys) {
        const c = key
        const list = out.get(c) ?? []
        list.push(id)
        out.set(c, list)
      }
    }
    this.#keymap = out
  }

  whichKey(opts: { filter?: ActionFilter; node?: Node; mode?: VimMode } = {}): ActionHint[] {
    const ret: ActionHint[] = []
    const actions = (
      opts.node
        ? Object.keys(opts.node.actions ?? {})
            .map((id) => this.get(id))
            .filter((a) => filterAction(a, opts.filter))
        : this.list(opts.filter)
    ).toSorted((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    const mode = opts.mode ?? this.#getTarget()?.mode
    const used = new Set<string>()
    for (const action of actions) {
      const keys: string[] = []
      for (const key of (mode ? action.vim?.[mode] : action.keys) ?? []) {
        const id = mode ? JSON.stringify(vimKeys(key)) : key
        if (used.has(id)) continue
        used.add(id)
        keys.push(key)
      }
      if (keys.length === 0) continue
      ret.push({ ...action, keys })
    }
    return ret
  }
}
