import type { DetectedFile } from "@zaly/shared/detect"
import type { BufferFragment } from "./document.ts"
import type { BufferView } from "./view.ts"

import { stringWidth } from "@zaly/shared/ansi"
import { fileDetect } from "@zaly/shared/detect"
import { countNewlines, normalizeEol } from "@zaly/shared/text"
import { clipboard } from "./clipboard.ts"
import { joinFragments, textFragment } from "./document.ts"

export type EditingPaste = { type: "paste"; text: string }
export type EditingAttachment = DetectedFile & { path: string }
export type EditingObject = EditingAttachment | EditingPaste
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
  if (data.type !== "paste" && options.get(view)?.().canAttach?.(data) === false)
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
