import type { VimTarget } from "../core/state.ts"
import type { VimContext, VimMap, VimResult } from "../types.ts"
import type { ChangeTarget } from "./change.ts"

import { clearAutoIndent } from "../../input/edit-events.ts"
import { invokeAction } from "../core/command.ts"
import { lineRange } from "../positions.ts"
import { replaceCharacters, applyInsertion } from "./change.ts"

export function repeatVisual(
  scope: VimTarget,
  target: Extract<ChangeTarget, { kind: "visual-program" }>,
  ctx: VimContext,
  { override, apply }: { override?: number; apply: () => void }
): void {
  const buffer = ctx.buf
  scope.session.operator = undefined
  scope.state.mode.set("normal")
  const generation = scope.session.generation
  const map: VimMap = { id: 0, keys: "", mapping() {}, mode: "normal", remap: false }
  const execute = async () => {
    scope.session.replaying = true
    const end = buffer.beginUndoGroup()
    try {
      if (
        override !== undefined &&
        (target.extent.linewise || target.extent.rows > 1) &&
        ctx.cursor.line + target.extent.rows * override > buffer.lines.length
      ) {
        buffer.cursor = buffer.length
        scope.engine.cancel(scope, buffer)
        return
      }
      if (override !== undefined)
        scope.engine.selectExtent(
          scope,
          {
            ...target.extent,
            columns:
              target.extent.rows === 1 ? target.extent.columns * override : target.extent.columns,
            rows:
              target.extent.linewise || target.extent.rows > 1 ? target.extent.rows * override : 1,
          },
          ctx
        )
      else {
        const result = invokeAction(scope, target.entry, ctx, {
          answers: target.answers,
          count: 1,
          explicit: false,
        })
        const value = result instanceof Promise ? await result : result
        if (generation !== scope.session.generation) return
        scope.engine.applyResult(scope, value, { ctx, input: { count: 1, explicit: false }, map })
      }
      for (const step of target.steps) {
        const current = scope.engine.context(scope, buffer, step.count, step.explicit)
        let result: VimResult
        if (step.target.kind === "mapped") {
          const value = invokeAction(scope, step.target.apply, current, {
            answers: step.target.answers,
            count: step.count,
            explicit: step.explicit,
          })
          // Motion callbacks depend on the selection produced by the previous step.
          // oxlint-disable-next-line eslint/no-await-in-loop
          result = value instanceof Promise ? await value : value
          if (generation !== scope.session.generation || scope.state.mode.get() !== "visual") return
        } else continue
        scope.engine.applyResult(scope, result, {
          ctx: current,
          input: {
            count: step.count,
            explicit: step.explicit,
            target: step.target,
          },
          map,
        })
      }
      scope.state.visualProgram = {
        answers: target.answers,
        entry: target.entry,
        steps: [...target.steps],
      }
      apply()
    } finally {
      end()
      scope.session.replaying = false
    }
  }
  const pending = execute()
    .catch((error: unknown) => {
      if (generation === scope.session.generation) scope.engine.cancel(scope, buffer)
      if (!(error instanceof DOMException && error.name === "AbortError"))
        scope.engine.report(scope, error)
    })
    .finally(() => scope.session.pendingOperations.delete(pending))
  scope.session.pendingOperations.add(pending)
  scope.shared.track(pending)
}

export function repeatChange(scope: VimTarget, ctx: VimContext): void {
  const change = scope.shared.changes.last
  if (!change || scope.session.replaying) return
  const buffer = ctx.buf
  const override = ctx.explicitCount ? ctx.count : undefined
  let savedCount = change.kind === "replace" ? 1 : change.count
  if (change.kind === "replace" && change.target.kind === "characters")
    savedCount = change.target.count
  const count = override ?? savedCount
  const next = () =>
    scope.engine.context(
      scope,
      buffer,
      count,
      override !== undefined || (change.kind === "operator" && change.explicit)
    )
  let map: VimMap = { id: 0, keys: "", mapping() {}, mode: "normal", remap: false }
  const finish = (result?: VimResult, target?: ChangeTarget) => {
    scope.session.replaying = true
    const end = buffer.beginUndoGroup()
    try {
      if (result !== undefined)
        scope.engine.applyResult(scope, result, {
          ctx: next(),
          input: { count, explicit: override !== undefined, target },
          map,
        })
      else if (scope.session.operator) scope.engine.cancel(scope, buffer)
      if (
        (change.kind === "operator" || change.kind === "insert") &&
        scope.state.mode.get() === "insert"
      ) {
        const copies = change.kind === "insert" ? count : 1
        let above: { cursor: number; length: number } | undefined
        for (let n = 0; n < copies; n++) {
          if (
            n &&
            change.kind === "insert" &&
            change.separate &&
            !scope.engine.entryAgain(scope, change, buffer)
          )
            break
          if (change.kind === "insert" && change.autoindentOnly) clearAutoIndent(scope.view)
          if (change.insertion) applyInsertion(buffer, change.insertion, buffer.cursor, scope.view)
          if (!n && change.kind === "insert" && change.above)
            above = { cursor: buffer.cursor, length: buffer.length }
        }
        if (above) buffer.cursor = above.cursor + buffer.length - above.length
        scope.engine.finishUndo(scope)
        if (buffer.positionAt(buffer.cursor).column > 0)
          buffer.cursor = buffer.before(buffer.cursor)
        scope.engine.cancel(scope, buffer)
      }
      if (change.kind !== "replace") scope.shared.changes.last = { ...change, count }
    } finally {
      end()
      scope.session.replaying = false
    }
  }
  const resolve = (
    result: ReturnType<Exclude<VimMap["mapping"], string>>,
    target?: ChangeTarget
  ) => {
    if (result instanceof Promise) {
      const generation = scope.session.generation
      const pending = result
        .then((value) => {
          if (generation === scope.session.generation) finish(value, target)
        })
        .catch((error: unknown) => {
          if (generation === scope.session.generation) scope.engine.cancel(scope, buffer)
          if (!(error instanceof DOMException && error.name === "AbortError"))
            scope.engine.report(scope, error)
        })
        .finally(() => scope.session.pendingOperations.delete(pending))
      scope.session.pendingOperations.add(pending)
      scope.shared.track(pending)
    } else finish(result, target)
  }
  if (change.kind === "replace") {
    const apply = () => {
      const recipe = replaceCharacters(
        scope.engine.context(scope, buffer, count, override !== undefined),
        change.character,
        scope.state.visualAnchor
      )
      if (recipe) scope.shared.changes.last = { ...recipe, program: change.program }
      scope.engine.cancel(scope, buffer)
    }
    if (change.program) repeatVisual(scope, change.program, ctx, { apply, override })
    else {
      if (change.target.kind === "visual")
        scope.engine.selectExtent(scope, change.target, ctx, override)
      apply()
    }
  } else if (change.kind === "put") {
    if (change.visual?.kind === "visual-program")
      repeatVisual(scope, change.visual, ctx, {
        apply: () => {
          scope.shared.changes.last = { ...change, count }
          scope.engine.paste(scope, next(), change.register, {
            following: change.following,
            transform: change.transform,
          })
        },
        override,
      })
    else {
      if (change.visual) scope.engine.selectExtent(scope, change.visual, ctx, override)
      scope.engine.paste(scope, next(), change.register, {
        following: change.following,
        transform: change.transform,
      })
    }
  } else if (change.kind === "insert") {
    const entry = change.entry ?? (() => ({ mode: "insert" as const }))
    map = { ...map, mapping: entry }
    resolve(
      invokeAction(scope, entry, next(), {
        answers: change.answers,
        count,
        explicit: override !== undefined || !!change.explicit,
      })
    )
  } else {
    scope.session.selectedRegister = change.register
    scope.session.operator = {
      anchor: buffer.cursor,
      apply: change.apply,
      count: 1,
      explicitCount: false,
      keys: [],
      lines: buffer.lines,
      notation: "",
      origin: map.mapping,
    }
    scope.state.mode.set("operator")
    const target = change.target
    if (target.kind === "lines") {
      scope.session.replaying = true
      try {
        scope.engine.applyOperator(
          scope,
          change.apply,
          lineRange(buffer.text, buffer.cursor, count),
          { ctx: next(), target }
        )
      } finally {
        scope.session.replaying = false
      }
      finish()
    } else if (target.kind === "visual") {
      scope.session.operator = undefined
      scope.engine.selectExtent(scope, target, ctx, override)
      scope.session.replaying = true
      try {
        const selection = buffer.selection!
        scope.engine.applyOperator(
          scope,
          change.apply,
          {
            end: Math.max(selection.anchor, selection.head),
            linewise: target.linewise,
            start: Math.min(selection.anchor, selection.head),
          },
          { ctx: next(), target }
        )
      } finally {
        scope.session.replaying = false
      }
      finish()
    } else if (target.kind === "visual-program") {
      repeatVisual(scope, target, ctx, {
        apply: () => {
          const selection = buffer.selection
          if (selection)
            scope.engine.applyOperator(
              scope,
              change.apply,
              {
                end: Math.max(selection.anchor, selection.head),
                linewise: scope.state.visualLine,
                start: Math.min(selection.anchor, selection.head),
              },
              { ctx: next(), target }
            )
          finish()
        },
        override,
      })
    } else {
      map = { ...map, mapping: target.apply }
      resolve(
        invokeAction(scope, target.apply, next(), {
          answers: target.answers,
          count,
          explicit: override !== undefined || change.explicit,
        }),
        target
      )
    }
  }
}
