import type { TextBuffer, BufferFragment } from "../../input/buffer.ts"
import type { VimTarget } from "../core/state.ts"
import type { VimRegister } from "../registers.ts"
import type { VimContext, VimPutOptions } from "../types.ts"

import {
  documentText,
  fragmentLength,
  joinFragments,
  sliceFragment,
  textFragment,
} from "../../input/document.ts"
import { lineRange, normalPosition } from "../positions.ts"
import { visualPoint } from "./visual.ts"

export function paste(
  scope: VimTarget,
  ctx: VimContext,
  name: string,
  { following = true, transform }: VimPutOptions = {}
): void {
  const { buf: buffer } = ctx
  if (name !== "+") {
    const register = scope.shared.registers.get(name)
    if (register) put(scope, ctx, { following, name, register, transform })
    return
  }
  let batch = scope.session.putBatch
  if (!batch || batch.buffer !== buffer || batch.generation !== scope.session.generation) {
    batch = {
      buffer,
      generation: scope.session.generation,
      revision: buffer.revision,
      snapshot: buffer.snapshot(),
      tail: Promise.resolve(),
    }
    scope.session.putBatch = batch
  }
  const target = batch
  const read = scope.shared.registers.read(name, scope.view)
  const pending = target.tail
    .then(async () => {
      const register = await read
      const current = buffer.snapshot()
      const snapshot = target.snapshot
      if (
        !register ||
        scope.session.generation !== target.generation ||
        buffer.revision !== target.revision ||
        current.lines !== snapshot.lines ||
        current.cursor !== snapshot.cursor ||
        current.selection?.anchor !== snapshot.selection?.anchor ||
        current.selection?.head !== snapshot.selection?.head ||
        current.nextObjectId !== snapshot.nextObjectId
      )
        return
      put(
        scope,
        { ...ctx, cursor: buffer.positionAt(buffer.cursor), offset: buffer.cursor },
        { following, name, register, transform }
      )
      target.revision = buffer.revision
      target.snapshot = buffer.snapshot()
    })
    .catch((error: unknown) => {
      if (scope.shared.onError) scope.shared.onError(error)
      else {
        // oxlint-disable-next-line no-console
        console.error("Vim clipboard paste failed:", error)
      }
    })
    .finally(() => {
      scope.session.pendingOperations.delete(pending)
      if (!scope.session.pendingOperations.size) scope.session.putBatch = undefined
    })
  target.tail = pending
  scope.session.pendingOperations.add(pending)
  scope.shared.track(pending)
}

export function replaceSelection(
  scope: VimTarget,
  buffer: TextBuffer,
  fragment: BufferFragment,
  { saveReplaced, linewise }: { saveReplaced: boolean; linewise: boolean }
): void {
  const selection = buffer.selection
  if (!selection) return
  scope.engine.rememberVisual(scope, buffer)
  const start = Math.min(selection.anchor, selection.head)
  const end = Math.max(selection.anchor, selection.head)
  const selectedLine = scope.state.visualLine
  const finalEmpty =
    selectedLine &&
    buffer.text.endsWith("\n") &&
    Math.max(scope.state.visualAnchor ?? buffer.cursor, buffer.cursor) === buffer.length
  const followingLine = end < buffer.length || (buffer.text.endsWith("\n") && !finalEmpty)
  const removed = buffer.extract(start, end)
  const replaced: VimRegister = {
    fragment: finalEmpty ? joinFragments(removed, textFragment("\n")) : removed,
    linewise: selectedLine,
    text: scope.view.fragmentText(buffer.extract(start, end)) + (finalEmpty ? "\n" : ""),
  }
  let contentStart = start
  if (linewise) {
    if (selectedLine && !followingLine) {
      fragment = sliceFragment(fragment.lines, 0, Math.max(0, fragmentLength(fragment) - 1))
    } else if (!selectedLine) {
      fragment = joinFragments(textFragment("\n"), fragment)
      contentStart++
    }
  } else if (selectedLine && followingLine) {
    fragment = joinFragments(fragment, textFragment("\n"))
  }
  const multiline = documentText(fragment.lines).includes("\n")
  // Undo returns to the start of the replaced range, not the Visual head.
  buffer.cursor = start
  buffer.transaction(() => {
    if (saveReplaced) scope.shared.registers.write(scope.shared.registers.defaultName(), replaced)
    buffer.replaceFragment(start, end, fragment)
    let position = start
    if (selectedLine || linewise) {
      const line = lineRange(buffer.text, contentStart)
      position = line.start + (buffer.text.slice(line.start).match(/^[ \t]*/)?.[0].length ?? 0)
    } else if (!multiline && fragmentLength(fragment)) {
      position = buffer.before(start + fragmentLength(fragment))
    }
    buffer.cursor = normalPosition(buffer, position)
    scope.engine.cancel(scope, buffer)
  })
  const length = fragmentLength(fragment)
  const contentEnd = start + length - Number(length > 0 && buffer.text[start + length - 1] === "\n")
  const head =
    contentEnd <= contentStart || buffer.text[contentEnd - 1] === "\n"
      ? contentEnd
      : buffer.before(contentEnd)
  scope.engine.storeVisual(scope, buffer, {
    anchor: visualPoint(buffer, Math.min(buffer.length, contentStart)),
    head: visualPoint(buffer, Math.max(0, head)),
    linewise: selectedLine,
  })
}

export function put(
  scope: VimTarget,
  ctx: VimContext,
  {
    following,
    register,
    name,
    transform,
  }: {
    following: boolean
    register: Readonly<VimRegister>
    name: string
    transform?: VimPutOptions["transform"]
  }
): void {
  const { buf: buffer, count, offset: cursor } = ctx
  const before = buffer.lines
  const visual =
    scope.state.mode.get() === "visual" ? scope.engine.visualTarget(scope, ctx) : undefined
  const record = () => {
    if (!scope.session.replaying && buffer.lines !== before)
      scope.shared.changes.last = {
        count,
        following,
        kind: "put",
        register: name,
        transform,
        visual,
      }
  }
  const value = transform ? transform(register, ctx) : register
  let payload = value.fragment ?? textFragment(value.text)
  if (value.linewise && !documentText(payload.lines).endsWith("\n"))
    payload = joinFragments(payload, textFragment("\n"))
  let fragment = joinFragments(...Array.from({ length: count }, () => payload))
  if (scope.state.mode.get() === "visual") {
    replaceSelection(scope, buffer, fragment, {
      linewise: value.linewise,
      saveReplaced: following,
    })
    record()
    return
  }
  if (!fragmentLength(payload)) return
  let at = following ? buffer.after(cursor) : cursor
  if (value.linewise) {
    const line = lineRange(buffer.text, cursor)
    at = following ? line.end : line.start
    if (at === buffer.length && at > 0 && !buffer.text.endsWith("\n"))
      fragment = joinFragments(
        textFragment("\n"),
        sliceFragment(fragment.lines, 0, fragmentLength(fragment) - 1)
      )
  }
  const length = fragmentLength(fragment)
  const leadingNewline = documentText(fragment.lines).startsWith("\n")
  buffer.replaceFragment(at, at, fragment)
  buffer.cursor = normalPosition(
    buffer,
    value.linewise ? at + Number(leadingNewline) : buffer.before(at + length)
  )
  record()
}
