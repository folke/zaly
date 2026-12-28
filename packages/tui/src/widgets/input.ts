import type { Emitter, MaybePromise } from "@zaly/shared"
import type { RenderCtx } from "../core/ctx.ts"
import type { BaseEvents } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"
import type { StyleState } from "../core/state.ts"
import type {
  BufferFragment,
  BufferHistory,
  BufferLine,
  BufferObject,
  BufferSegment,
  BufferUpdate,
} from "../edit/buffer.ts"
import type { InputController, InputControllerFactory } from "../edit/controller.ts"
import type {
  EditingObjectRenderer,
  EditingAttachment as InputAttachment,
  EditingCustom as InputCustom,
  EditingObject as InputObject,
  EditingPaste as Paste,
} from "../edit/edit.ts"
import type { NodeActionMap } from "../input/actions.ts"
import type { InputRouterEvents } from "../input/router.ts"
import type { Size } from "../layout/size.ts"
import type { WrapMode } from "../layout/text.ts"
import type { StyleBuilder } from "../style/builder.ts"
import type { VimMode } from "../vim/types.ts"

import { hash, isPromiseLike } from "@zaly/shared"
import { sliceAnsi, stringWidth, textAnchor } from "@zaly/shared/ansi"
import { Node } from "../core/node.ts"
import { effect, signal, untrack, unwrap } from "../core/reactive.ts"
import { TextBuffer } from "../edit/buffer.ts"
import { defaultInputController } from "../edit/controller.ts"
import { bufferLines } from "../edit/document.ts"
import {
  configureEditing,
  editingObjectText,
  insertNewline,
  insertTab,
  pasteText,
  prepareAttachment,
  readClipboard,
} from "../edit/edit.ts"
import { BufferView } from "../edit/view.ts"
import { stripAnsiBg } from "../style/ansi.ts"

export type {
  EditingAttachment as InputAttachment,
  EditingCustom as InputCustom,
  EditingObject as InputObject,
} from "../edit/edit.ts"

export interface InputState extends StyleState {
  /** Explicit keyboard controller. Omit to inherit the router default. */
  controller?: InputController
  /** Shown dim when `value` is empty. */
  placeholder?: Reactive<string | undefined>
  /** Render width. Defaults to `fill`. */
  width?: Size
  /** Logical-line wrapping policy. Defaults to word wrapping. */
  wrap?: WrapMode
  /** Tab-stop width in terminal cells. Defaults to 4. */
  tabWidth?: number
  /** Insert spaces up to the next tab stop instead of a literal tab. */
  expandTab?: boolean
  /** Copy leading indentation when inserting or opening a line. */
  autoIndent?: boolean
  /** Columns per indentation shift; zero follows the effective tab width. */
  shiftWidth?: number
  /** Round indentation shifts to a shift-width boundary. */
  shiftRound?: boolean
  /** Maximum visible rows, including an overflow indicator. Defaults to unlimited. */
  maxHeight?: Reactive<number> | (() => number)
  /** Submitted input history, newest last. */
  history?: readonly InputHistoryEntry[]
  /** Threshold for showing pasted content as an attachment rather than raw text */
  pasteMaxLines?: number
  pasteMaxChars?: number
  canAttach?: (file: InputAttachment) => boolean
  format?: (value: string, ctx: { style: StyleBuilder }) => MaybePromise<string>
  renderObject?: EditingObjectRenderer
  validate?: (value: string) => boolean
}

export type InputHistoryEntry<T extends InputObject = InputObject> =
  | string
  | { value: string; fragment: BufferFragment<T> }
export type InputValue = {
  value: string
  attachments: InputAttachment[]
  document?: BufferFragment<InputCustom>
}

export type InputEvents = BaseEvents & {
  /** Fired when the submitted history changes. */
  history: { history: InputHistoryEntry[]; added: InputHistoryEntry }
  /** Fired when plain Enter is pressed. Payload is the current value. */
  submit: InputValue
  /** Fired when an image, file reference, or long text paste is staged as a marker.
   * Check `attachment.type === "paste"` for collapsed text; otherwise `attachment.kind`
   * distinguishes images from files. Expanding a paste marker does not emit this event.
   * The `attachment` wrapper keeps its `type` separate from the event discriminator. */
  attach: { attachment: InputAttachment | Paste }
}

export type InputInitial = InputState & {
  value?: string
  cursor?: number
  lines?: readonly BufferLine<InputObject>[]
}

function objectLabel({ data, id }: BufferObject<InputObject>): string {
  return editingObjectText(data, id)
}

type FormatEntry = { promise?: Promise<void>; result?: string; input: string }

/**
 * Multi-line text input with auto-grow.
 *
 * Editing commands (`cursorLeft`, `deleteWordBack`, `submit`, …) live on
 * `this.actions` as zero-arg methods. The input router maps keymap
 * bindings like `"input.cursorLeft"` onto those methods — users bind
 * different keys by configuring the keymap, not by patching the class.
 * The methods are also callable directly (`input.actions.submit()`),
 * which is handy in tests or for higher-level macros.
 *
 * The buffer owns editing and undo. The default controller handles
 * printable insertion through the `key` event; custom controllers can
 * intercept keys before action dispatch through `key-capture`.
 *
 * The widget also integrates:
 *   - **Printable character insertion.** An unbound keystroke whose
 *     `text` is set and has no ctrl/alt/meta modifier becomes a literal
 *     insert at the cursor. There's no action for every printable char
 *     in the keymap; the raw-key fallback handles them.
 *   - **Paste events.** Whole payload inserted at cursor; always.
 *
 * Everything else (navigation, editing, submit/newline) goes through
 * the router → actions pipeline. Unbound non-printable keys fall back
 * to `emit("key", …)` and bubble to the parent chain.
 *
 * Rendering word-wraps each logical line to `ctx.width`, so long
 * messages naturally grow vertically. The UI surface resizes its
 * reserved footer when the Input's row count changes, so the stream
 * above shifts accordingly.
 */
export class Input extends Node<InputState, InputEvents> {
  /** Class-level scope tag used by the input router to bind keymaps. */
  static readonly type = "input"

  override readonly type = Input.type
  #inputEvents?: Emitter<InputRouterEvents>
  readonly #controller = signal<InputController>(defaultInputController)
  #controllerAttached = false
  #inheritedFactory?: InputControllerFactory
  #inheritedController?: InputController
  #focused = false
  #history: InputHistoryEntry[] = []
  #historyDraft?: BufferHistory<InputObject>
  #historyIndex: number | undefined
  readonly buffer: TextBuffer<InputObject>
  readonly view: BufferView<InputObject>
  #editing = false
  #formatCache: Map<string, FormatEntry> & { version?: number } = new Map<string, FormatEntry>()
  #formatGen = 0

  /**
   * Editing actions. Parameterless — they close over `this` — so both
   * the router (via keymap dispatch) and application code can invoke
   * them. Add to the keymap in `src/input/actions.ts` to give them
   * default key bindings.
   */
  override actions = {
    "input.cursorDown": (): void => this.#moveVertical(1),
    "input.cursorLeft": (): void => {
      this.view.resetColumn()
      this.buffer.moveLeft()
    },
    "input.cursorLineEnd": (): void => {
      this.view.resetColumn()
      this.buffer.moveLineEnd()
    },
    "input.cursorLineStart": (): void => {
      this.view.resetColumn()
      this.buffer.moveLineStart()
    },
    "input.cursorRight": (): void => {
      this.view.resetColumn()
      this.buffer.moveRight()
    },
    "input.cursorUp": (): void => this.#moveVertical(-1),
    "input.deleteCharBack": (): void => {
      this.view.resetColumn()
      this.buffer.deleteBack()
    },
    "input.deleteCharForward": (): void => {
      this.view.resetColumn()
      this.buffer.deleteForward()
    },
    "input.deleteWordBack": (): void => {
      this.view.resetColumn()
      this.buffer.deleteWordBack()
    },
    "input.insertNewline": (): void => {
      this.view.resetColumn()
      insertNewline(this.view)
    },
    "input.insertTab": (): void => {
      insertTab(this.view)
    },
    // `ctrl-v` queries the OS clipboard (via xclip / wl-paste / pbpaste /
    // PowerShell depending on platform). The richest content wins:
    //
    //   - **image bytes** → one `attach` event with a temp PNG path.
    //   - **file references** → one `attach` event per file.
    //   - **plain text** → inserted at the cursor like a regular paste.
    //
    // Fire-and-forget async — we await the probe and commit the
    // result in a microtask.
    "input.paste": (): void => {
      void (async (): Promise<void> => {
        const content = await this.readClipboard({ collapseText: false })
        if (content === undefined) return

        // Route through the regular paste handler
        if (typeof content === "string") {
          void this.emit("paste", {
            paste: {
              stop: () => void 0,
              stopped: false,
              text: content,
            },
          })
          return
        }

        this.#insertAttachments(content)
      })()
    },
    "input.redo": (): void => this.redo(),
    "input.submit": (): void => {
      const value = this.#expandedValue()
      if (this.state.validate?.(value) === false) return
      const history = this.#historyValue()
      const ret = this.consume()
      this.#historyAdd(history)
      void this.emit("submit", ret)
    },
    "input.undo": (): void => this.undo(),
  } satisfies NodeActionMap

  constructor(initial: InputInitial = {}) {
    const { value = "", cursor = value.length, lines, ...state } = initial
    super(state)
    this.#controller.set(initial.controller ?? defaultInputController)
    this.#history = [...(initial.history ?? [])]
    this.buffer = new TextBuffer<InputObject>({ cursor, lines, text: value }, (update) =>
      this.#bufferUpdate(update)
    )
    const options = () => this.state
    const defaults = () => this.controller.viewOptions
    this.view = new BufferView(this.buffer, {
      get autoIndent() {
        return options().autoIndent ?? defaults()?.autoIndent
      },
      get expandTab() {
        return options().expandTab ?? defaults()?.expandTab
      },
      objectText: objectLabel,
      get shiftRound() {
        return options().shiftRound ?? defaults()?.shiftRound
      },
      get shiftWidth() {
        return options().shiftWidth ?? defaults()?.shiftWidth
      },
      get tabWidth() {
        return options().tabWidth ?? defaults()?.tabWidth
      },
      get wrap() {
        return options().wrap ?? defaults()?.wrap
      },
    })
    configureEditing(this.view, () => this.state)
    this.view.signal.addEventListener(
      "abort",
      () => {
        this.state.visible = false
        this.ctx?.input.blur(this)
        this.invalidate()
        void this.#inputEvents?.emit("input:close", { input: this })
        this.#inputEvents = undefined
      },
      { once: true }
    )
    this.on("key-capture", ({ key }) =>
      this.controller.capture?.(
        key,
        this.view,
        this.ctx ? { actions: this.ctx.actions, node: this } : undefined
      )
    )
    this.on("key", ({ key }) => {
      this.controller.key(key, this.view)
    })
    this.on("paste", ({ paste }) => {
      this.paste(paste.text)
      paste.stop()
    })
    this.on("focus", () => {
      if (this.ctx?.input.terminalFocus) this.controller.focus?.(this.view)
      this.#focused = true
      this.invalidate()
    })
    this.on("blur", () => {
      this.controller.blur?.(this.view)
      this.#focused = false
      this.invalidate()
    })

    this.on("unmount", () => {
      this.controller.blur?.(this.view)
      this.controller.unmount?.(this.view)
      this.#controllerAttached = false
    })
    this.on("mount", () => {
      if (!this.view.signal.aborted && this.ctx && this.#inputEvents !== this.ctx.input.events) {
        void this.#inputEvents?.emit("input:close", { input: this })
        this.#inputEvents = this.ctx.input.events
        void this.#inputEvents.emit("input:open", { input: this })
      }
      if (this.view.signal.aborted) return
      const dispose = effect(() => {
        const explicit = this.state.controller
        const factory = explicit ? undefined : this.ctx?.input.controllerFactory
        untrack(() => {
          if (!explicit && factory !== this.#inheritedFactory) {
            this.#inheritedFactory = factory
            this.#inheritedController = factory?.()
          }
          this.#applyController(explicit ?? this.#inheritedController ?? defaultInputController)
        })
      })
      this.mountSignal.addEventListener("abort", dispose, { once: true })
      this.view.signal.addEventListener("abort", dispose, { once: true, signal: this.mountSignal })
      if (!this.#controllerAttached) {
        this.controller.attach?.(this.view)
        this.#controllerAttached = true
        if (this.#focused && this.ctx?.input.terminalFocus) this.controller.focus?.(this.view)
      }
      this.ctx?.input.events.on(
        "terminal-focus",
        ({ gained }) => {
          if (!gained) this.controller.blur?.(this.view)
          else if (this.#focused) this.controller.focus?.(this.view)
          this.invalidate()
        },
        {
          signal: this.mountSignal,
        }
      )
    })
  }

  #bufferUpdate(update: BufferUpdate): void {
    if (this.view.signal.aborted) return
    if (update.text) {
      this.view.resetColumn()
      if (update.reason !== "load") this.#historyEdit()
      this.invalidate()
    }
    const selection = this.buffer.selection ? { ...this.buffer.selection } : undefined
    if (update.text) void this.#inputEvents?.emit("input:change", { input: this })
    if (update.cursor)
      void this.#inputEvents?.emit("input:cursor", { cursor: update.cursor, input: this })
    if (update.selection)
      void this.#inputEvents?.emit("input:selection", { input: this, selection })
  }

  override get mode(): VimMode | undefined {
    return this.controller.getMode?.(this.view)
  }

  override get cursorStyle() {
    return this.controller.cursorStyle ?? "bar"
  }

  get controller(): InputController {
    return this.#controller.get()
  }

  /** Undefined clears the explicit override and resumes the router's default. */
  set controller(controller: InputController | undefined) {
    this.state.controller = controller
    if (!this.ctx)
      this.#applyController(controller ?? this.#inheritedController ?? defaultInputController)
  }

  #applyController(controller: InputController): void {
    if (controller === this.controller) return
    this.controller.detach?.(this.view)
    this.buffer.breakUndoGroup()
    this.#controller.set(controller)
    this.#controllerAttached = false
    if (this.ctx && !this.view.signal.aborted) {
      controller.attach?.(this.view)
      this.#controllerAttached = true
      if (this.#focused && this.ctx.input.terminalFocus) controller.focus?.(this.view)
    }
  }

  get history(): readonly InputHistoryEntry[] {
    return this.#history
  }

  set history(v: readonly InputHistoryEntry[]) {
    this.#history = [...v]
    this.#historyDraft = undefined
    this.#historyIndex = undefined
    this.buffer.breakUndoGroup()
  }

  /** Prepare clipboard text or a fragment without editing. Large text collapses by default. */
  readClipboard(
    opts: { collapseText?: boolean } = {}
  ): Promise<string | BufferFragment<InputObject> | undefined> {
    return readClipboard(this.view, opts)
  }

  #insertAttachments(fragment: BufferFragment<InputObject>): void {
    this.buffer.transaction(() => {
      this.buffer.insertFragment(fragment)
      for (const line of fragment.lines)
        for (const part of line)
          if (part.type === "object" && part.data.type !== "custom")
            void this.emit("attach", { attachment: part.data })
    })
  }

  attach(att: InputAttachment | Paste): void {
    this.#insertAttachments(prepareAttachment(this.view, att))
  }

  paste(text: string): void {
    this.buffer.transaction(() => {
      const attachment = pasteText(this.view, text)
      if (attachment) void this.emit("attach", { attachment })
    })
  }

  get text(): string {
    return this.view.text
  }

  insert(text: string): void {
    this.buffer.insert(text)
  }

  /** Replace the draft as one undoable edit. Cursor defaults to the end. */
  replace(value: string | BufferFragment<InputObject>, cursor?: number): void {
    if (typeof value === "string") this.buffer.replace(value, cursor ?? value.length)
    else
      this.buffer.transaction(() => {
        this.buffer.replaceFragment(0, this.buffer.length, value)
        if (cursor !== undefined) this.buffer.cursor = cursor
      })
  }

  /** Edit the draft with expanded pastes and attachment markers, without submitting.
   * Return undefined to leave it untouched, or an empty string to clear it. */
  async edit(editor: (draft: string) => MaybePromise<string | undefined>): Promise<void> {
    if (this.#editing) return
    this.buffer.breakUndoGroup()
    this.#editing = true
    try {
      const edited = await editor(this.#expandedValue())
      if (edited === undefined) return
      const objects = this.buffer.objects
        .map(({ object }) => object)
        .filter((object) => object.data.type !== "paste")
      const parts: BufferSegment<InputObject>[] = []
      let from = 0
      while (from < edited.length) {
        let match: { object: BufferObject<InputObject>; at: number; label: string } | undefined
        for (const object of objects) {
          const label = objectLabel(object)
          const at = edited.indexOf(label, from)
          if (at !== -1 && (!match || at < match.at)) match = { at, label, object }
        }
        if (!match) {
          parts.push({ text: edited.slice(from), type: "text" })
          break
        }
        if (match.at > from) parts.push({ text: edited.slice(from, match.at), type: "text" })
        parts.push(match.object)
        from = match.at + match.label.length
      }
      this.buffer.editDocument({ lines: [parts] })
    } finally {
      this.#editing = false
    }
  }

  #expandedValue(): string {
    return this.buffer.toText((object) =>
      object.data.type === "paste" ? object.data.text : objectLabel(object)
    )
  }

  /** Extract submission data from typed objects, then reset the document/history. */
  consume(): InputValue {
    const attachments: InputAttachment[] = []
    const lines: BufferSegment<InputCustom>[][] = [[]]
    let value = ""
    for (const [index, line] of this.buffer.lines.entries()) {
      if (index) {
        value += "\n"
        lines.push([])
      }
      for (const part of line) {
        if (part.type === "text") {
          value += part.text
          lines.at(-1)!.push(part)
        } else if (part.data.type === "paste") {
          value += part.data.text
          lines.at(-1)!.push({ text: part.data.text, type: "text" })
        } else {
          const label = objectLabel(part)
          value += label
          const data: InputCustom =
            part.data.type === "custom"
              ? part.data
              : {
                  data: { attachment: attachments.length },
                  kind: "attachment",
                  text: label,
                  type: "custom",
                }
          lines.at(-1)!.push({ data, id: part.id, type: "object" })
          if (part.data.type !== "custom") attachments.push(part.data)
        }
      }
    }
    this.view.resetColumn()
    this.buffer.load("")
    this.#historyEdit()
    return {
      attachments,
      value,
      ...(lines.some((line) => line.some((part) => part.type === "object"))
        ? { document: { lines: bufferLines(lines) } }
        : {}),
    }
  }

  /** Restore the previous edit, including cursor and staged attachments. */
  undo(): void {
    this.buffer.undo()
  }

  /** Restore the last undone edit. A new edit clears the redo history. */
  redo(): void {
    this.buffer.redo()
  }

  #moveVertical(delta: -1 | 1): void {
    if (this.view.moveVertical(delta)) return
    if (delta < 0) this.#historyPrev()
    else this.#historyNext()
  }

  historyAdd(value: InputHistoryEntry): void {
    this.#historyAdd(value)
  }

  #historyValue(): InputHistoryEntry {
    const lines: BufferLine<InputObject>[] = this.buffer.lines.map((line) =>
      line.map((part): BufferSegment<InputObject> => {
        if (part.type === "text") return part
        if (part.data.type === "paste") return { text: part.data.text, type: "text" }
        return part
      })
    )
    const value = lines
      .map((line) =>
        line.map((part) => (part.type === "text" ? part.text : objectLabel(part))).join("")
      )
      .join("\n")
    return lines.some((line) => line.some((part) => part.type === "object"))
      ? { fragment: { lines: bufferLines(lines) }, value }
      : value
  }

  #historyAdd(value: InputHistoryEntry): void {
    if ((typeof value === "string" ? value : value.value).trim() === "") return
    const key = (entry: InputHistoryEntry | undefined) =>
      JSON.stringify(entry, (_name, current) =>
        current?.data instanceof Uint8Array ? { ...current, data: hash(current.data) } : current
      )
    if (key(this.#history.at(-1)) !== key(value)) {
      this.#history.push(value)
      void this.emit("history", { added: value, history: [...this.#history] })
    }
    this.#historyDraft = undefined
    this.#historyIndex = undefined
  }

  #historyEdit(): void {
    this.#historyDraft = undefined
    this.#historyIndex = undefined
  }

  #historyNext(): void {
    if (this.#historyIndex === undefined) return
    const next = this.#historyIndex + 1
    if (next >= this.#history.length) {
      const draft = this.#historyDraft
      if (draft) {
        this.buffer.restoreHistory(draft)
        this.view.resetColumn()
        this.invalidate()
      }
      this.#historyDraft = undefined
      this.#historyIndex = undefined
      return
    }
    this.#historyIndex = next
    this.#historySet(this.#history[next])
  }

  #historyPrev(): void {
    if (this.#history.length === 0) return
    if (this.#historyIndex === undefined) {
      this.#historyDraft = this.buffer.saveHistory()
      this.#historyIndex = this.#history.length - 1
    } else if (this.#historyIndex > 0) this.#historyIndex--
    this.#historySet(this.#history[this.#historyIndex])
  }

  #historySet(value: InputHistoryEntry): void {
    this.view.resetColumn()
    this.buffer.load(typeof value === "string" ? value : value.fragment)
  }

  #format(value: string, ctx: RenderCtx): string {
    const format = this.state.format
    if (!format) return value

    if (ctx.version !== this.#formatCache.version) {
      this.#formatCache.clear()
      this.#formatCache.version = ctx.version
    }

    const key = hash(value)
    const cached = this.#formatCache.get(key)
    if (cached?.result !== undefined) return cached.result
    const streaming = this.#streamingFormat(value)
    if (cached?.promise) return streaming ?? value

    const ret = format(value, { style: ctx.style })
    if (!isPromiseLike(ret)) return ret

    const gen = ++this.#formatGen
    const entry: FormatEntry = { input: value }
    entry.promise = ret.then(
      (result) => {
        if (this.#formatCache.get(key) !== entry) return
        entry.result = result
        entry.promise = undefined
        if (this.#formatGen === gen && result !== value) untrack(() => this.invalidate())
      },
      () => {
        if (this.#formatCache.get(key) === entry) this.#formatCache.delete(key)
      }
    )
    this.#formatCache.set(key, entry)
    while (this.#formatCache.size > 100)
      this.#formatCache.delete(this.#formatCache.keys().next().value!)
    return streaming ?? value
  }

  /** Reuse a highlighted prefix while async formatting catches up. */
  #streamingFormat(value: string): string | undefined {
    let ret: [string, FormatEntry] | undefined
    for (const [key, cached] of this.#formatCache) {
      if (cached.result === undefined) continue
      if (value.startsWith(cached.input) && cached.input.length > (ret?.[1].input.length ?? 0))
        ret = [key, cached]
    }
    if (ret === undefined) return
    this.#formatCache.delete(ret[0])
    this.#formatCache.set(ret[0], ret[1]) // bump to end of LRU
    return ret[1].result + value.slice(ret[1].input.length)
  }

  protected async _render(ctx: RenderCtx): Promise<string[]> {
    if (this.view.signal.aborted) return []
    const value = this.buffer.text
    const placeholder = this.state.placeholder ?? ""
    const cursor = this.buffer.cursor
    const focused = this.#focused

    const width = Math.max(1, ctx.width)
    let content: string
    if (value === "") {
      const ph = unwrap(placeholder)
      content = ph ? ` ${ctx.style.quiet(ph)}` : ""
    } else {
      content = this.#format(
        this.view.formatObjects(
          (label, object) =>
            this.state.renderObject?.(object.data, { style: ctx.style }) ?? ctx.style.accent(label)
        ),
        ctx
      )
    }

    this.view.configure({ width })
    const { column: col, row: index } = this.view.point(cursor)
    const rows = this.view.render(content)
    const selection = this.buffer.selection
    const selected =
      focused && selection ? this.view.selection(selection.anchor, selection.head) : []

    const highlights = this.view.highlights
    if (highlights.length) {
      const { highlightText } = await import("../edit/highlight.ts")
      for (const highlight of highlights) {
        const style = highlight.style?.(ctx.style) ?? ctx.style.accent.inverse
        const start = this.buffer.offsetAt(highlight.range.start)
        const end = this.buffer.offsetAt(highlight.range.end)
        for (const span of this.view.selection(start, end)) {
          let ranges = [{ from: span.from, to: span.to }]
          for (const mask of selected) {
            if (mask.row !== span.row) continue
            ranges = ranges.flatMap((part) => {
              if (mask.to <= part.from || mask.from >= part.to) return [part]
              return [
                ...(mask.from > part.from ? [{ from: part.from, to: mask.from }] : []),
                ...(mask.to < part.to ? [{ from: mask.to, to: part.to }] : []),
              ]
            })
          }
          if (ranges.length === 0) continue
          for (const { from, to } of ranges) {
            const text = rows[span.row] ?? ""
            rows[span.row] =
              sliceAnsi(text, 0, from) +
              highlightText(span.empty ? " " : sliceAnsi(text, from, to), style) +
              sliceAnsi(text, to)
          }
        }
      }
    }
    if (focused && selection) {
      for (const { row, from, to, empty } of selected) {
        if (empty) rows[row] = ctx.style.selection(" ")
        else {
          const text = rows[row] ?? ""
          rows[row] =
            sliceAnsi(text, 0, from) +
            ctx.style.selection(stripAnsiBg(sliceAnsi(text, from, to))) +
            sliceAnsi(text, to)
        }
      }
    }
    let cursorRow = index
    if (focused && this.ctx?.input.terminalFocus) {
      // Track controller mode changes even though the shape is painted by the terminal.
      void this.cursorStyle
      const row = rows[index] ?? ""
      if (col >= width && this.view.wrap !== "none") {
        rows.splice(++cursorRow, 0, `${textAnchor(this.id)} `)
      } else {
        rows[index] = sliceAnsi(row, 0, col) + textAnchor(this.id) + sliceAnsi(row, col)
        // Give clipping/layout a real cell for an end-of-input anchor to attach to.
        if (stringWidth(row) <= col) rows[index] += " "
      }
    }

    const mh = unwrap(this.state.maxHeight)
    const maxHeight = Math.max(1, Math.floor(typeof mh === "function" ? mh() : (mh ?? Infinity)))
    const { rows: visible, viewport } = this.view.visible(rows, cursorRow, maxHeight)
    if (viewport.indicator) {
      const above = viewport.above > 0 ? `↑ ${viewport.above}` : ""
      const below = viewport.below > 0 ? `↓ ${viewport.below}` : ""
      visible.push(ctx.style.quiet(sliceAnsi([above, below].filter(Boolean).join("  "), 0, width)))
    }
    const style = ctx.style.add(this.state)
    return visible.map((row) => style(row))
  }
}

/**
 * Factory for `Input`. All fields optional; default is an empty,
 * focusable input that fills `ctx.width` and has no placeholder.
 *
 * ```ts
 * input({ placeholder: "type a message…" })
 * const i = input({ value: "draft" })
 * i.on("submit", (text) => console.log("user typed", text))
 * ```
 */
export function input(state: InputInitial = {}): Input {
  return new Input(state)
}
