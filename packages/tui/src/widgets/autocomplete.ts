import type { RenderCtx } from "../core/ctx.ts"
import type { BaseEvents } from "../core/node.ts"
import type { Accessor, Reactive, Ref } from "../core/reactive.ts"
import type { StyleState } from "../core/state.ts"
import type { BufferFragment } from "../input/buffer.ts"
import type { SearchItems, SearchOptions } from "../search/search.ts"
import type { InputObject } from "./input.ts"
import type { Option, OptionRender, Select } from "./select.ts"

import { Node } from "../core/node.ts"
import { effect, memo, signal, unwrap } from "../core/reactive.ts"
import { documentText } from "../input/document.ts"
import { Input } from "./input.ts"
import { picker } from "./picker.ts"

/** Produce text or a rich fragment to replace the trigger + query range.
 *  Return `undefined`
 *  when the source handled the selection itself (dispatched an action,
 *  opened a modal, …) and the trigger range should just be removed. */
export type AcceptFn<T> = (
  item: T,
  query: string
) => string | BufferFragment<InputObject> | undefined

/** Single completion source. `triggers` are regexes run against the text
 *  *before the cursor*; the first regex whose match ends in the trailing
 *  word wins. The slice between match-end and the cursor becomes the
 *  `query` passed to `complete`.
 *
 *  `complete` receives a `match` helper bound to `query` — call it on
 *  whatever string the source considers the matching field (action id,
 *  file basename, contact email, etc.) and either filter or rank.
 *
 *  `insert` supplies pure insertion for Tab and Enter. `accept` overrides
 *  Enter selection; the default inserts `item.text + " "`. Return `undefined`
 *  from `accept` to have the source do its own
 *  side effect (dispatch an action, open a picker, …) and just clear
 *  the trigger range in the input.
 *
 *  `render` is forwarded to the internal `Menu` so the source can carry
 *  its own row presentation — handy when `T` isn't a plain `MenuItem`. */
export interface CompletionSource<T extends Option = Option> {
  triggers: readonly RegExp[]
  complete: Reactive<SearchItems<T>>
  accept?: AcceptFn<T>
  /** Pure insertion used by both Tab completion and acceptance. */
  insert?: AcceptFn<T>
  /** Allow whitespace in an active completion query. Default: false. */
  allowSpaces?: boolean
  render?: OptionRender<T>
}

// oxlint-disable-next-line no-empty-interface
export interface AutocompleteState extends StyleState {}

export interface AutocompleteOptions extends SearchOptions {
  /** The `Input` to watch. Pass the node directly, or a `Ref<Input>`
   *  populated by `node.ref(ref)` elsewhere in the tree — the latter
   *  enables fully inline composition where the input doesn't need a
   *  local binding. The ref is dereferenced on mount, so wiring is
   *  type-safe and ordering-flexible (autocomplete can be constructed
   *  before the Input is). */
  input: Input | Ref<Input>
  // Per-source item types are erased at this level — each source
  // declares its own `T` which is preserved within its own `complete`
  // / `accept` / `render` callbacks. The `complete` event payload is
  // consequently typed as `unknown`; callers discriminate by source
  // name and cast.
  sources: Record<string, CompletionSource<any>>
  /** Cap on rows the popup shows at once. Default: 8. */
  maxHeight?: Reactive<number>
  enabled?: Reactive<boolean>
  reverse?: boolean
}

export interface AutocompleteEvents extends BaseEvents {
  /** Fired after an item is inserted into the input. Payload item type
   *  is `unknown` because sources may have different `T`; discriminate
   *  by source name and cast. */
  complete: { source: string; item: Option }
}

interface Match {
  source: string
  /** Absolute start index of the trigger in the input value. */
  start: number
  /** Absolute end index of the trigger in the input value. */
  end: number
  /** The query (text between trigger-end and cursor). */
  query: string
}

// const AutocompleteBase = Node as unknown as abstract new <T extends MenuItem>(
//   ...args: ConstructorParameters<typeof Menu<T>>
// ) => Node<MenuState<T>> & Emitter<MenuEvents<T> & EventMap>

/**
 * Autocomplete popup bound to an `Input`. Watches the input's value and
 * cursor; when one of the configured sources' trigger regexes matches
 * the text before the cursor, the source's `complete(query)` is called
 * and the resulting items are shown in a `Menu` child.
 *
 * Selecting an item replaces the matched trigger-prefix + query with
 * the item's `value` and fires `"complete"` for apps that want to react
 * beyond plain text insertion.
 *
 * ```ts
 * autocomplete({
 *   input: "chat-input",
 *   sources: {
 *     slash: {
 *       triggers: [/^\s*\//],
 *       complete: (q) => slashCommands.filter((c) => c.startsWith(q)),
 *     },
 *   },
 * }).on("complete", (src, item) => { ... })
 * ```
 *
 * Positioning is layout-based — place the `Autocomplete` in your tree
 * (typically directly above the input inside the UI footer) and it
 * takes as many rows as it has items (up to `maxHeight`). When no
 * source matches, `visible` flips to `false` and the widget takes
 * zero rows, so the footer naturally collapses.
 */
export class Autocomplete extends Node<AutocompleteState, AutocompleteEvents> {
  static readonly type = "autocomplete"
  override readonly type = Autocomplete.type

  readonly select: Select
  #opts: AutocompleteOptions
  readonly #sources: Record<string, CompletionSource<any>>
  #match: Accessor<Match | undefined>

  constructor(opts: AutocompleteOptions) {
    super({ visible: false })
    this.#opts = opts
    this.#sources = opts.sources

    const [cancelled, cancel] = signal(false)

    this.#match = memo(() => {
      const ret = this.#detect()
      if (ret) cancel(false)
      return ret
    })

    const source = memo(() => {
      const m = this.#match()
      return m ? this.#sources[m.source] : undefined
    })

    this.select = picker({
      ...opts,
      items: memo(() => unwrap(source()?.complete) ?? []),
      maxHeight: opts.maxHeight ?? 8,
      pattern: memo(() => this.#match()?.query ?? ""),
      render: memo(() => source()?.render),
    })
    const visible = memo(
      () => this.enabled && this.#match() !== undefined && !cancelled() && this.select.count > 0
    )
    this.select.state.visible = visible
    // Use an effect instead of setting a signal, since Node.show/hide overwrites the signal.
    effect(() => {
      if (visible()) this.show()
      else this.hide()
    })

    this.add(this.select)
    this.select.bind(this.#opts.input)

    // Bridge menu events to input rewrite. Tab completes by inserting the
    // item's value; Enter selects, giving the source a chance to execute.
    this.select.on("complete", ({ item }) => this.#complete(item))
    this.select.on("accept", ({ item }) => this.#accept(item))
    this.select.on("close", () => cancel(true))
  }

  get #input(): Input | undefined {
    if (this.#opts.input instanceof Input) return this.#opts.input
    return this.#opts.input()
  }

  get enabled(): boolean {
    return unwrap(this.#opts.enabled) ?? true
  }

  #detect(): Match | undefined {
    if (!this.#input) return undefined
    const value = this.#input.buffer.text
    const cursor = this.#input.buffer.cursor
    const before = value.slice(0, cursor)
    for (const [name, src] of Object.entries(this.#sources)) {
      for (const rx of src.triggers) {
        // `exec` with /g wouldn't help — we want the *last* match whose
        // tail reaches the cursor, since the relevant trigger is the one
        // just typed. Scan with a sticky-ish loop and keep the latest hit.
        const re = new RegExp(rx.source, rx.flags.replace("g", ""))
        let searchFrom = 0
        let best: { start: number; end: number } | undefined
        while (searchFrom <= before.length) {
          const m = re.exec(before.slice(searchFrom))
          if (m === null) break
          const start = searchFrom + m.index
          const end = start + m[0].length
          best = { end, start }
          searchFrom = end
        }
        if (best === undefined) continue
        // The query is text from trigger-end to cursor. Reject if there's
        // whitespace between them — that means the trigger word is over.
        const query = before.slice(best.end)
        if (!src.allowSpaces && /\s/.test(query)) continue
        return { end: best.end, query, source: name, start: best.start }
      }
    }
    return undefined
  }

  #complete(item: Option): void {
    const match = this.#match()
    if (match === undefined) return
    const source = this.#sources[match.source]
    // Pure insertion can replace the trigger too, including with structured objects.
    this.#replace(
      item,
      source.insert ? source.insert(item, match.query) : defaultAccept(item),
      source.insert ? match.start : match.end
    )
  }

  #accept(item: Option): void {
    const match = this.#match()
    if (match === undefined) return
    const source = this.#sources[match.source]
    const accept = source.accept ?? source.insert
    this.#replace(item, accept ? accept(item, match.query) : defaultAccept(item), match.start)
  }

  #replace(
    item: Option,
    accepted: string | BufferFragment<InputObject> | undefined,
    start: number
  ): void {
    const match = this.#match()
    if (match === undefined || !this.#input) return
    const value = this.#input.buffer.text
    const cursor = this.#input.buffer.cursor
    const tail = value.slice(cursor)
    accepted ??= ""
    const newValue =
      value.slice(0, start) +
      (typeof accepted === "string" ? accepted : documentText(accepted.lines)) +
      tail

    if (newValue.trim() === "") {
      // In case the source fully consumed the input, add the fully completed value
      // to the input history. When not fully consumed, submit will add the completed
      // value to the history, so we don't need to do it here.
      const completed = value.slice(0, match.end) + defaultAccept(item) + tail
      if (completed.trim() !== "") this.#input.historyAdd(completed)
    }

    if (typeof accepted === "string") this.#input.buffer.replaceRange(start, cursor, accepted)
    else this.#input.buffer.replaceFragment(start, cursor, accepted)
    void this.emit("complete", { item, source: match.source })
    this.hide()
  }

  protected _render(ctx: RenderCtx): string[] | Promise<string[]> {
    // Menu does all the layout. We're just a wrapper node so callers
    // can place the popup in their tree and so the `visible` toggle
    // flows through one handle.
    return this.select.render(ctx)
  }
}

/** Default `accept` fallback used when a source doesn't provide one.
 *  Assumes the item is `MenuItem`-shaped and inserts `value + " "` —
 *  matches the old `trailingSpace: true` behaviour. Returns `undefined`
 *  (clear-only) when the item has no `text`. */
function defaultAccept(item: Option): string {
  return `${item.text} `
}

/**
 * Factory for `Autocomplete`. See the class doc for the full API.
 */
export function autocomplete(opts: AutocompleteOptions): Autocomplete {
  return new Autocomplete(opts)
}
