import type { DetectedFile } from "@zaly/shared/detect"
import type { JsonObject } from "@zaly/shared/json"
import type { BufferPosition } from "../edit/buffer.ts"
import type { StyleBuilder } from "../style/builder.ts"
import type { BufferFragment } from "./document.ts"
import type { BufferView } from "./view.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { countNewlines, normalizeEol } from "@zaly/shared/text"
import { basename } from "pathe"
import { joinFragments, textFragment } from "./document.ts"
import { recordAutoIndent, recordIndentedNewline } from "./edit-events.ts"

export type EditingPaste = { type: "paste"; text: string }
type AttachmentSource<T extends DetectedFile> = T extends unknown
  ? Omit<T, "data"> & { path: string; data?: Uint8Array }
  : never

/** Bytes may be loaded from a durable local path when restoring history. */
export type EditingAttachment = AttachmentSource<DetectedFile>
export type EditingCustom = {
  type: "custom"
  kind: string
  text: string
  data?: JsonObject
}
export type EditingObject = EditingAttachment | EditingPaste | EditingCustom
export type EditingObjectRenderer = (
  object: EditingObject,
  ctx: { style: StyleBuilder }
) => string | undefined

export function editingObjectText(object: EditingObject, id: number): string {
  if (object.type === "custom") return object.text
  if (object.type === "paste")
    return `[Pasted text #${id} +${countNewlines(object.text) + 1} lines]`
  const prefix = object.type[0].toUpperCase() + object.type.slice(1)
  const suffix = ["image", "pdf"].includes(object.type) ? "" : ` ${basename(object.path)}`
  return `[${prefix} #${id}${suffix}]`
}
export type EditingOptions = {
  pasteMaxLines?: number
  pasteMaxChars?: number
  canAttach?: (file: EditingAttachment) => boolean
}

const options = new WeakMap<BufferView, () => EditingOptions>()

/** Supply host editing policy without making editing functions depend on a widget. */
export function configureEditing(view: BufferView, get: () => EditingOptions): () => void {
  if (view.signal.aborted) throw new Error("View has been removed")
  options.set(view, get)
  const dispose = () => {
    if (options.get(view) === get) options.delete(view)
    view.signal.removeEventListener("abort", dispose)
  }
  view.signal.addEventListener("abort", dispose, { once: true })
  return dispose
}

/** Prepare an attachment marker, falling back to a path when the target rejects it. */
export function prepareAttachment(
  view: BufferView,
  data: EditingObject
): BufferFragment<EditingObject> {
  if (
    data.type !== "paste" &&
    data.type !== "custom" &&
    options.get(view)?.().canAttach?.(data) === false
  )
    return textFragment(data.path)
  return { lines: [[{ data, id: 0, type: "object" }]] }
}

/** Normalize text and apply the target's collapse thresholds, without editing. */
export function preparePaste(
  view: BufferView,
  value: string
): string | BufferFragment<EditingObject> {
  const text = normalizeEol(value, { loneCr: "\n" })
  const policy = options.get(view)?.() ?? {}
  if (
    countNewlines(text) + 1 > (policy.pasteMaxLines ?? 5) ||
    stringWidth(text) > (policy.pasteMaxChars ?? 1000)
  )
    return prepareAttachment(view, { text, type: "paste" })
  return text
}

/** Read rich clipboard content for an explicit target, without editing or consulting focus. */
export async function readClipboard(
  view?: BufferView,
  { collapseText = true } = {}
): Promise<string | BufferFragment<EditingObject> | undefined> {
  const { clipboard } = await import("../input/clipboard.ts")
  if (!view) {
    const content = await clipboard.read("text")
    return content?.text
  }
  const content = await clipboard.read()
  if (!content || view.signal.aborted) return
  if (content.kind === "text") {
    const text = normalizeEol(content.text, { loneCr: "\n" })
    return collapseText ? preparePaste(view, text) : text
  }
  const { fileDetect } = await import("@zaly/shared/detect")
  const paths = content.kind === "image" ? [content.path] : content.paths
  const files = await Promise.all(paths.map((path) => fileDetect({ path })))
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- The view may be disposed while attachment files are read.
  if (view.signal.aborted) return
  return joinFragments(
    ...files.flatMap((file, i) =>
      file ? [prepareAttachment(view, { ...file, path: paths[i]! })] : []
    )
  )
}

/** Ordinary paste toggles a repeated marker to text; Vim puts use prepared fragments instead. */
export function pasteText(view: BufferView, value: string): EditingPaste | undefined {
  const buffer = view.buffer
  const text = normalizeEol(value, { loneCr: "\n" })
  const previous = buffer.objectAt(buffer.cursor - 1)?.data as EditingObject | undefined
  if (previous?.type === "paste" && previous.text === text) {
    buffer.replaceRange(buffer.cursor - 1, buffer.cursor, text)
    return
  }
  const prepared = preparePaste(view, text)
  if (typeof prepared === "string") buffer.insert(prepared)
  else {
    buffer.insertFragment(prepared)
    const first = prepared.lines[0]![0]!
    return first.type === "object" && first.data.type === "paste" ? first.data : undefined
  }
}

/** Insert a tab using the target's effective cell width and expansion policy. */
export function insertTab(view: BufferView): void {
  view.resetColumn()
  const buffer = view.buffer
  const at = buffer.selection
    ? Math.min(buffer.selection.anchor, buffer.selection.head)
    : buffer.cursor
  const column = view.logicalMotion(at, 0).column
  buffer.insert(view.expandTab ? " ".repeat(view.tabWidth - (column % view.tabWidth)) : "\t")
}

/** Split at the replacement start, optionally carrying only indentation before the split. */
export function insertNewline(view: BufferView): void {
  view.resetColumn()
  const buffer = view.buffer
  const at = buffer.selection
    ? Math.min(buffer.selection.anchor, buffer.selection.head)
    : buffer.cursor
  const start = buffer.text.lastIndexOf("\n", at - 1) + 1
  const indent = view.autoIndent ? buffer.text.slice(start, at).match(/^[ \t]*/)![0] : ""
  const end = buffer.selection ? Math.max(buffer.selection.anchor, buffer.selection.head) : at
  const whitespace = view.autoIndent ? buffer.text.slice(end).match(/^[ \t]*/)![0].length : 0
  buffer.replaceRange(at, end + whitespace, `\n${indent}`)
  if (view.autoIndent) {
    recordIndentedNewline(view)
    recordAutoIndent(view)
  }
}

/** Plan opening a logical line so callers can include it in their own insertion/undo lifecycle. */
export function prepareOpenLine(
  view: BufferView,
  below: boolean
): {
  insert: { position: BufferPosition; text: string }
  position: BufferPosition
} {
  const buffer = view.buffer
  const cursor = buffer.positionAt(buffer.cursor)
  const start = buffer.offsetAt({ column: 0, line: cursor.line })
  const newline = buffer.text.indexOf("\n", start)
  const end = newline === -1 ? buffer.length : newline
  const indent = view.autoIndent ? buffer.text.slice(start, end).match(/^[ \t]*/)![0] : ""
  return {
    insert: {
      position: buffer.positionAt(below ? end : start),
      text: below ? `\n${indent}` : `${indent}\n`,
    },
    position: { column: indent.length, line: cursor.line + Number(below) },
  }
}
