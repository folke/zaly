import type { MaybePromise } from "@zaly/shared"
import type { DetectedFile } from "@zaly/shared/detect"
import type { RenderCtx } from "../core/ctx.ts"
import type { BaseEvents } from "../core/node.ts"
import type { Reactive } from "../core/reactive.ts"
import type { StyleState } from "../core/state.ts"
import type { NodeActionMap } from "../input/actions.ts"
import type { RoutedKey } from "../input/router.ts"
import type { Size } from "../layout/size.ts"
import type { StyleBuilder } from "../style/builder.ts"

import { hash, isPromiseLike } from "@zaly/shared"
import { sliceAnsi, stringWidth, stripAnsi, textAnchor } from "@zaly/shared/ansi"
import { fileDetect } from "@zaly/shared/detect"
import { countNewlines, normalizeEol } from "@zaly/shared/text"
import { basename } from "pathe"
import { Node } from "../core/node.ts"
import { untrack, unwrap } from "../core/reactive.ts"
import { clipboard } from "../input/clipboard.ts"
import { expandTabs, formatText } from "../layout/text.ts"

export interface InputState extends StyleState {
  /** Current text content. May include `\n` for multi-line input. */
  value?: string
  /** Shown dim when `value` is empty. */
  placeholder?: Reactive<string | undefined>
  /** UTF-16 offset in `value`. Editing snaps to a grapheme boundary within `[0, value.length]`. */
  cursor?: number
  /** Render width. Defaults to `fill`. */
  width?: Size
  /** Maximum visible rows, including an overflow indicator. Defaults to unlimited. */
  maxHeight?: Reactive<number>
  /** Submitted input history, newest last. */
  history?: readonly string[]
  /** Threshold for showing pasted content as an attachment rather than raw text */
  pasteMaxLines?: number
  pasteMaxChars?: number
  canAttach?: (file: InputAttachment) => boolean
  format?: (value: string, ctx: { style: StyleBuilder }) => MaybePromise<string>
  validate?: (value: string) => boolean
}

export type InputValue = { value: string; attachments: InputAttachment[] }

const PASTE_MAX_LINES = 5
const PASTE_MAX_CHARS = 1000
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** A clipboard or bracketed paste that exceeds the `pasteMax*` thresholds. **/
type Paste = { type: "paste"; text: string }

/** A file or image attachment detected from the clipboard. */
export type InputAttachment = DetectedFile & { path: string }

export type InputEvents = BaseEvents & {
  /** Fired when the submitted history changes. */
  history: { history: string[]; added: string }
  /** Fired when plain Enter is pressed. Payload is the current value. */
  submit: { value: string; attachments: InputAttachment[] }
  /** Fired when an image, file reference, or long text paste is staged as a marker.
   * Check `attachment.type === "paste"` for collapsed text; otherwise `attachment.kind`
   * distinguishes images from files. Expanding a paste marker does not emit this event.
   * The `attachment` wrapper keeps its `type` separate from the event discriminator. */
  attach: { attachment: InputAttachment | Paste }
}

type Staged = (InputAttachment | Paste) & { id: number; marker: string }
type EditSnapshot = { value: string; cursor: number; staged: Staged[]; nextStageId: number }
type EditKind = "typing" | "backspace" | "delete"
type DraftHistory = { snapshot: EditSnapshot; undo: EditSnapshot[]; redo: EditSnapshot[] }

const UNDO_LIMIT = 100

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
 * What this class *still* handles via its `key` event listener:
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
  #focused = false
  #history: string[] = []
  #historyDraft?: DraftHistory
  #historyIndex: number | undefined
  #preferredCol: number | undefined
  #viewportTop = 0
  #visual?: { value: string; width: number; rows: VisualRow[] }
  #staged: Staged[] = []
  #nextStageId = 1
  #editing = false
  #changeDepth = 0
  #undo: EditSnapshot[] = []
  #redo: EditSnapshot[] = []
  #undoHead?: EditSnapshot
  #undoGroup?: { kind: EditKind; start: number; at: number; cursor: number }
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
      this.#undoGroup = undefined
      const c = this.#cursor()
      this.#preferredCol = undefined
      this.state.cursor = previousGrapheme(this.state.value ?? "", c)
    },
    "input.cursorLineEnd": (): void => {
      this.#undoGroup = undefined
      const v = this.state.value ?? ""
      this.#preferredCol = undefined
      this.state.cursor = lineEndPos(v, this.#cursor())
    },
    "input.cursorLineStart": (): void => {
      this.#undoGroup = undefined
      const v = this.state.value ?? ""
      this.#preferredCol = undefined
      this.state.cursor = v.slice(0, this.#cursor()).lastIndexOf("\n") + 1
    },
    "input.cursorRight": (): void => {
      this.#undoGroup = undefined
      const v = this.state.value ?? ""
      const c = this.#cursor()
      this.#preferredCol = undefined
      this.state.cursor = nextGrapheme(v, c)
    },
    "input.cursorUp": (): void => this.#moveVertical(-1),
    "input.deleteCharBack": (): void => {
      const v = this.state.value ?? ""
      const c = this.#cursor()
      this.#preferredCol = undefined
      if (c === 0) return
      this.#historyEdit()
      const marker = this.#markerRange(c, "back")
      if (marker) return this.#deleteRange(marker.start, marker.end, "backspace")
      this.#deleteRange(previousGrapheme(v, c), c, "backspace")
    },
    "input.deleteCharForward": (): void => {
      const v = this.state.value ?? ""
      const c = this.#cursor()
      this.#preferredCol = undefined
      if (c >= v.length) return
      this.#historyEdit()
      const marker = this.#markerRange(c, "forward")
      if (marker) return this.#deleteRange(marker.start, marker.end, "delete")
      this.#deleteRange(c, nextGrapheme(v, c), "delete")
    },
    "input.deleteWordBack": (): void => {
      const v = this.state.value ?? ""
      const c = this.#cursor()
      this.#preferredCol = undefined
      const segments = graphemes.segment(v)
      let i = c
      while (i > 0) {
        const part = segments.containing(i - 1)!
        if (!isWhitespace(part.segment)) break
        i = part.index
      }
      while (i > 0) {
        const part = segments.containing(i - 1)!
        if (isWhitespace(part.segment)) break
        i = part.index
      }
      if (i === c) return
      this.#historyEdit()
      this.#deleteRange(i, c)
    },
    "input.insertNewline": (): void => {
      // Smart indent: copy the leading whitespace of the current
      // logical line onto the new line so continuations stay aligned
      // with the bullet / quote / prefix the user typed.
      const v = this.state.value ?? ""
      const c = this.#cursor()
      this.#preferredCol = undefined
      let lineStart = c
      while (lineStart > 0 && v[lineStart - 1] !== "\n") lineStart--
      let indent = ""
      for (let i = lineStart; i < c; i++) {
        const ch = v[i]
        if (ch === " " || ch === "\t") indent += ch
        else break
      }
      const insert = `\n${indent}`
      this.#replaceRange(c, c, insert)
    },
    "input.insertTab": (): void => {
      // Two spaces rather than `\t` — terminal tab stops are
      // unpredictable (often 8 cells) and play badly with our per-row
      // layout. Soft tabs are the safer default; users wanting real
      // tabs can override the action.
      const c = this.#cursor()
      this.#preferredCol = undefined
      const tab = "  "
      this.#replaceRange(c, c, tab)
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
        const content = await clipboard.read()
        if (!content) return

        // Route through the regular paste handler
        if (content.kind === "text") {
          void this.emit("paste", {
            paste: {
              stop: () => void 0,
              stopped: false,
              text: content.text,
            },
          })
          return
        }

        const paths: string[] = content.kind === "image" ? [content.path] : content.paths
        const files = await Promise.all(paths.map((path) => fileDetect({ path })))
        this.#change(() => {
          for (let i = 0; i < paths.length; i++) {
            const path = paths[i]
            const file = files[i]
            if (!file) continue
            this.attach({ ...file, path })
          }
        })
      })()
    },
    "input.redo": (): void => this.redo(),
    "input.submit": (): void => {
      const value = this.state.value ?? ""
      if (this.state.validate?.(value) === false) return
      const ret = this.consume()
      this.#historyAdd(ret.value)
      void this.emit("submit", ret)
    },
    "input.undo": (): void => this.undo(),
  } satisfies NodeActionMap

  constructor(initial: InputState = {}) {
    const value = initial.value ?? ""
    super({ cursor: value.length, value, ...initial })
    this.#history = [...(initial.history ?? [])]
    this.#undoHead = this.#snapshot()
    this.on("key", ({ key }) => {
      this.#handleKey(key)
    })
    this.on("paste", ({ paste }) => {
      this.paste(paste.text)
      paste.stop()
    })
    this.on("focus", () => {
      this.#focused = true
      this.invalidate()
    })
    this.on("blur", () => {
      this.#focused = false
      this.invalidate()
    })

    this.on("mount", () => {
      this.ctx?.input.events.on("terminal-focus", () => this.invalidate(), {
        signal: this.mountSignal,
      })
    })
  }

  get history(): readonly string[] {
    return this.#history
  }

  set history(v: readonly string[]) {
    this.#history = [...v]
    this.#historyDraft = undefined
    this.#historyIndex = undefined
    this.#undoGroup = undefined
  }

  attach(att: InputAttachment | Paste): void {
    if (att.type !== "paste" && this.state.canAttach?.(att) === false) {
      // Caller doesn't want this attachment (e.g. model doesn't support it) — fall
      // back to pasting the path as plain text
      return this.insert(att.path)
    }

    this.#change(() => {
      const id = this.#nextStageId++
      let prefix = att.type[0].toUpperCase() + att.type.slice(1)
      let suffix = ""
      if (att.type === "paste") {
        prefix = "Pasted text"
        suffix = ` +${countNewlines(att.text) + 1} lines`
      } else if (!["image", "pdf"].includes(att.type)) suffix = ` ${basename(att.path)}`
      const marker = `[${prefix} #${id}${suffix}]`
      this.#staged.push({ ...att, id, marker })
      const cursor = this.#cursor()
      this.#setRange(cursor, cursor, marker)
    })

    void this.emit("attach", { attachment: att })
  }

  paste(text: string): void {
    // Terminals can deliver lone CRs in bracketed paste, not just CRLF.
    const normalized = normalizeEol(text, { loneCr: "\n" })
    const value = this.state.value ?? ""
    const cursor = this.#cursor()
    for (const [index, att] of this.#staged.entries()) {
      if (att.type !== "paste" || att.text !== normalized) continue
      const start = cursor - att.marker.length
      if (start < 0 || !value.startsWith(att.marker, start)) continue
      this.#change(() => {
        this.#staged.splice(index, 1)
        this.#setRange(start, cursor, normalized)
      })
      return
    }

    if (
      countNewlines(normalized) + 1 > (this.state.pasteMaxLines ?? PASTE_MAX_LINES) ||
      stringWidth(normalized) > (this.state.pasteMaxChars ?? PASTE_MAX_CHARS)
    )
      return this.attach({ text: normalized, type: "paste" })
    this.insert(normalized)
  }

  insert(text: string): void {
    const cursor = this.#cursor()
    this.#replaceRange(cursor, cursor, text)
  }

  #replaceRange(start: number, end: number, text: string, kind?: EditKind): void {
    this.#change(() => this.#setRange(start, end, text), kind)
  }

  #setRange(start: number, end: number, text: string): void {
    const value = this.state.value ?? ""
    this.#historyEdit()
    this.#preferredCol = undefined
    const next = value.slice(0, start) + text + value.slice(end)
    const offset = start + text.length
    const cluster = graphemes.segment(next).containing(offset)
    this.state.set({
      cursor: cluster && cluster.index < offset ? cluster.index + cluster.segment.length : offset,
      value: next,
    })
  }

  /** Replace the draft as one undoable edit. Cursor defaults to the end. */
  replace(text: string, cursor = text.length): void {
    this.#change(() => {
      this.#setRange(0, (this.state.value ?? "").length, text)
      this.state.cursor = cursor
      this.state.cursor = this.#cursor()
    })
  }

  /** Edit the draft with expanded pastes and attachment markers, without submitting.
   * Return undefined to leave it untouched, or an empty string to clear it. */
  async edit(editor: (draft: string) => MaybePromise<string | undefined>): Promise<void> {
    if (this.#editing) return
    this.#undoGroup = undefined
    this.#editing = true
    try {
      const edited = await editor(this.#expandedValue())
      if (edited === undefined) return
      this.#change(() => {
        this.#staged = this.#staged.filter(
          (att) => att.type !== "paste" && edited.includes(att.marker)
        )
        this.#setRange(0, (this.state.value ?? "").length, edited)
      })
    } finally {
      this.#editing = false
    }
  }

  #expandedValue(): string {
    let value = this.state.value ?? ""
    for (const att of this.#staged) {
      if (att.type === "paste") value = value.replace(att.marker, () => att.text)
    }
    return value
  }

  /** Consume the input's current value and attachments.
   * Pastes are replaced inline with their text; file/image
   * attachments are returned in the `attachments` array and removed from the value. */
  consume(): InputValue {
    const value = this.#expandedValue()
    const atts: InputAttachment[] = []
    for (const att of this.#staged) {
      if (att.type !== "paste" && value.includes(att.marker)) atts.push(att)
    }
    this.#staged = []
    this.#nextStageId = 1
    this.#preferredCol = undefined
    this.state.set({ cursor: 0, value: "" })
    this.#historyEdit()
    this.#resetUndo()
    return { attachments: atts, value }
  }

  #snapshot(): EditSnapshot {
    return {
      cursor: this.#cursor(),
      nextStageId: this.#nextStageId,
      staged: [...this.#staged],
      value: this.state.value ?? "",
    }
  }

  #sameContent(a: EditSnapshot, b: EditSnapshot): boolean {
    return (
      a.value === b.value &&
      a.nextStageId === b.nextStageId &&
      a.staged.length === b.staged.length &&
      a.staged.every((part, i) => part === b.staged[i])
    )
  }

  #resetUndo(): void {
    this.#undo = []
    this.#redo = []
    this.#undoGroup = undefined
    this.#undoHead = this.#snapshot()
  }

  #syncUndo(): void {
    // Raw state writes establish a new baseline. Use insert/replace/edit to record edits.
    if (this.#undoHead && !this.#sameContent(this.#undoHead, this.#snapshot())) this.#resetUndo()
  }

  #change(fn: () => void, kind?: EditKind): void {
    if (this.#changeDepth) return fn()
    this.#syncUndo()
    const before = this.#snapshot()
    this.#changeDepth++
    try {
      fn()
    } finally {
      this.#changeDepth--
    }
    this.#staged = this.#staged.filter((part) => (this.state.value ?? "").includes(part.marker))
    const after = this.#snapshot()
    if (this.#sameContent(before, after)) {
      this.#undoGroup = undefined
      this.#undoHead = after
      return
    }
    const now = Date.now()
    const group = this.#undoGroup
    const merge =
      kind &&
      group?.kind === kind &&
      before.cursor === group.cursor &&
      now - group.at < 750 &&
      now - group.start < 1000
    if (!merge) {
      this.#undo.push(before)
      if (this.#undo.length > UNDO_LIMIT) this.#undo.shift()
    }
    this.#redo = []
    this.#undoGroup = kind
      ? { at: now, cursor: after.cursor, kind, start: merge ? group.start : now }
      : undefined
    this.#undoHead = after
  }

  #restore(snapshot: EditSnapshot): void {
    this.#staged = [...snapshot.staged]
    this.#nextStageId = snapshot.nextStageId
    this.#preferredCol = undefined
    this.state.set({ cursor: snapshot.cursor, value: snapshot.value })
    this.#undoHead = this.#snapshot()
    this.#undoGroup = undefined
    this.invalidate()
  }

  /** Restore the previous edit, including cursor and staged attachments. */
  undo(): void {
    this.#syncUndo()
    this.#undoGroup = undefined
    const previous = this.#undo.pop()
    if (!previous) return
    this.#redo.push(this.#snapshot())
    this.#historyEdit()
    this.#restore(previous)
  }

  /** Restore the last undone edit. A new edit clears the redo history. */
  redo(): void {
    this.#syncUndo()
    this.#undoGroup = undefined
    const next = this.#redo.pop()
    if (!next) return
    this.#undo.push(this.#snapshot())
    this.#historyEdit()
    this.#restore(next)
  }

  #visualRows(value: string, width: number): VisualRow[] {
    if (this.#visual?.value !== value || this.#visual.width !== width) {
      this.#visual = { rows: visualRows(value, width), value, width }
    }
    return this.#visual.rows
  }

  #moveVertical(delta: -1 | 1): void {
    this.#undoGroup = undefined
    const value = this.state.value ?? ""
    const rows = this.#visualRows(value, this.#visual?.width ?? Infinity)
    const { col, index } = visualCursor(rows, this.#cursor())
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= rows.length) {
      if (delta < 0) this.#historyPrev()
      else this.#historyNext()
      return
    }
    this.#preferredCol ??= col
    const target = rows[nextIndex]
    const offset = rowOffset(target, this.#preferredCol, rows.at(nextIndex + 1))
    this.state.cursor = target.lineStart + rawOffset(target.line, offset)
  }

  #cursor(): number {
    const v = this.state.value ?? ""
    const offset = Math.max(0, Math.min(v.length, this.state.cursor ?? 0))
    return graphemes.segment(v).containing(offset)?.index ?? offset
  }

  #deleteRange(start: number, end: number, kind?: EditKind): void {
    const value = this.state.value ?? ""
    for (const part of this.#staged) {
      const from = value.indexOf(part.marker)
      const to = from + part.marker.length
      if (from !== -1 && start < to && end > from) {
        start = Math.min(start, from)
        end = Math.max(end, to)
      }
    }
    this.#replaceRange(start, end, "", kind)
  }

  historyAdd(value: string): void {
    this.#historyAdd(value)
  }

  #historyAdd(value: string): void {
    if (value.trim() === "") return
    if (this.#history.at(-1) !== value) {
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
        this.#restore(draft.snapshot)
        this.#undo = draft.undo
        this.#redo = draft.redo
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
      this.#syncUndo()
      this.#historyDraft = { redo: this.#redo, snapshot: this.#snapshot(), undo: this.#undo }
      this.#historyIndex = this.#history.length - 1
    } else if (this.#historyIndex > 0) this.#historyIndex--
    this.#historySet(this.#history[this.#historyIndex])
  }

  #historySet(value: string): void {
    this.#preferredCol = undefined
    this.#staged = []
    this.#nextStageId = 1
    this.state.set({ cursor: value.length, value })
    this.#resetUndo()
  }

  #markerRange(pos: number, dir: "back" | "forward"): { start: number; end: number } | undefined {
    const value = this.state.value ?? ""
    for (const att of this.#staged) {
      const start = value.indexOf(att.marker)
      if (start === -1) continue
      const end = start + att.marker.length
      if (dir === "back" && pos > start && pos <= end) return { end, start }
      if (dir === "forward" && pos >= start && pos < end) return { end, start }
    }
  }

  // Fallback path for anything the router couldn't resolve to a named
  // action: printable characters go straight into the value. Any other
  // unbound key (f7, unclaimed ctrl-combos, etc.) bubbles untouched.
  #handleKey(ev: RoutedKey): void {
    if (ev.text === undefined || ev.ctrl || ev.alt || ev.meta) return
    const cursor = this.#cursor()
    this.#replaceRange(cursor, cursor, ev.text, "typing")
    ev.stop()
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
    const value = this.state.value ?? ""
    const placeholder = this.state.placeholder ?? ""
    const cursor = this.#cursor()
    const focused = this.#focused

    const width = Math.max(1, ctx.width)
    let content: string
    if (value === "") {
      const ph = unwrap(placeholder)
      content = ph ? ` ${ctx.style.quiet(ph)}` : ""
    } else {
      content = value
      for (const att of this.#staged) {
        if (!content.includes(att.marker)) continue
        content = content.replace(att.marker, ctx.style.accent(att.marker))
      }
      content = this.#format(content, ctx)
    }

    const layout = this.#visualRows(value, width)
    const { col, index } = visualCursor(layout, cursor)
    const rows = formatText(content, { width })
    let cursorRow = index
    if (focused && this.ctx?.input.terminalFocus) {
      const row = rows[index] ?? ""
      const rest = sliceAnsi(row, col)
      const char = graphemes.segment(stripAnsi(rest)).containing(0)?.segment
      const end = col + (char ? Math.max(1, stringWidth(char)) : 1)
      const at = char ? sliceAnsi(rest, 0, end - col) : ""
      if (!at && col >= width) {
        rows.splice(++cursorRow, 0, textAnchor(this.id) + ctx.style.inverse(" "))
      } else {
        rows[index] =
          sliceAnsi(row, 0, col) +
          textAnchor(this.id) +
          ctx.style.inverse(at || " ") +
          sliceAnsi(row, end)
      }
    }

    const maxHeight = Math.max(1, Math.floor(unwrap(this.state.maxHeight) ?? Infinity))
    let visible = rows
    if (rows.length > maxHeight) {
      const height = maxHeight > 1 ? maxHeight - 1 : maxHeight
      const top = Math.max(
        cursorRow - height + 1,
        Math.min(this.#viewportTop, cursorRow, rows.length - height)
      )
      this.#viewportTop = top
      visible = rows.slice(top, top + height)
      if (maxHeight > 1) {
        const above = top > 0 ? `↑ ${top}` : ""
        const below = top + height < rows.length ? `↓ ${rows.length - top - height}` : ""
        visible.push(
          ctx.style.quiet(sliceAnsi([above, below].filter(Boolean).join("  "), 0, width))
        )
      }
    } else this.#viewportTop = 0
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
export function input(state: InputState = {}): Input {
  return new Input(state)
}

// ---------- helpers ----------

function previousGrapheme(value: string, offset: number): number {
  return graphemes.segment(value).containing(offset - 1)?.index ?? 0
}

function nextGrapheme(value: string, offset: number): number {
  const cluster = graphemes.segment(value).containing(offset)
  return cluster ? cluster.index + cluster.segment.length : value.length
}

function isWhitespace(ch: string | undefined): boolean {
  return ch !== undefined && /^[ \t\r\n]+$/.test(ch)
}

type VisualRow = { line: string; lineStart: number; start: number; text: string }

function visualRows(value: string, width: number): VisualRow[] {
  let lineStart = 0
  return value.split("\n").flatMap((line) => {
    const expanded = expandTabs(line)
    let end = 0
    const rows = formatText(expanded, { width }).map((text) => {
      // Word wrapping can omit a separator space; match each fragment in order
      // rather than assuming consecutive rows cover consecutive characters.
      const start = Math.max(end, expanded.indexOf(text, end))
      end = start + text.length
      return { line, lineStart, start, text }
    })
    lineStart += line.length + 1
    return rows
  })
}

function visualCursor(rows: VisualRow[], cursor: number): { col: number; index: number } {
  let index = rows.length - 1
  while (rows[index].lineStart > cursor) index--
  const { line, lineStart } = rows[index]
  const offset = expandTabs(line.slice(0, cursor - lineStart)).length
  while (index > 0 && rows[index - 1].lineStart === lineStart && rows[index].start > offset) index--
  const row = rows[index]
  return { col: stringWidth(row.text.slice(0, offset - row.start)), index }
}

function rowOffset(row: VisualRow, col: number, next?: VisualRow): number {
  let cells = 0
  let offset = row.start
  for (const { segment } of graphemes.segment(row.text)) {
    cells += stringWidth(segment)
    const end = offset + segment.length
    if (cells > col || (next?.lineStart === row.lineStart && end >= next.start)) break
    offset = end
  }
  return offset
}

function rawOffset(line: string, expandedOffset: number): number {
  if (!line.includes("\t")) return expandedOffset
  let lo = 0
  let hi = Math.min(line.length, expandedOffset)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (expandTabs(line.slice(0, mid)).length <= expandedOffset) lo = mid
    else hi = mid - 1
  }
  return lo
}

function lineEndPos(value: string, cursor: number): number {
  let i = cursor
  while (i < value.length && value[i] !== "\n") i++
  return i
}
