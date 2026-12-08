import type { Static, TObject } from "typebox/type"
import type {
  Message,
  SafeParamsOf,
  ResultOf,
  Streamable,
  Tool,
  ToolCallPart,
  ToolContext,
  ToolDef,
  ToolResult,
  ToolReturn,
  ToolResultPart,
} from "./types.ts"

import { safeParseJson } from "@zaly/shared"
import { toContent } from "./content/format.ts"
import { toErrorPart } from "./content/part.ts"
import { Validator } from "./validate/validate.ts"

export type { Streamable, ToolResult, ToolReturn } from "./types.ts"

/** Runtime guard for `Streamable`. Harnesses use this to branch tool
 *  returns into the sync vs. potentially-long-running path. */
export function isStreamable(value: unknown): value is Streamable {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Streamable).poll === "function" &&
    typeof (value as Streamable).abort === "function" &&
    (value as Streamable).done instanceof Promise
  )
}

/** Declarative tool factory. Parameters are coerced and validated lazily;
 * return values and metadata are inferred from the callback, without output schemas. */
export function defineTool<
  Params extends TObject,
  Result extends ToolReturn | Streamable,
  Meta extends object = object,
>(
  def: ToolDef<Params, Result, Meta>
): Tool<
  Static<Params>,
  Result,
  Meta &
    ([Result] extends [never]
      ? object
      : Result extends { meta?: infer M extends object }
        ? M
        : object)
> {
  // PERF: Keep the `never` hop: direct `as Out` makes TS structurally compare
  // the object against Tool<Static<...>>, which is expensive with TypeBox.
  // oxlint-disable-next-line sort-keys
  const tool = {
    name: def.name,
    desc: def.desc,
    params: def.params,
    parallel: def.parallel,
    preflight: def.preflight,
    call: def.call as unknown,
    validator: new Validator(def.params),
  } as never
  return tool
}

export function pairedToolIds(messages: readonly Message[]) {
  const valid = new Set<string>()
  const callIds = new Set<string>()
  for (const m of messages) {
    if (m.role === "tool") {
      for (const p of m.content) if (callIds.has(p.id)) valid.add(p.id)
    } else if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p.type === "tool-call") callIds.add(p.id)
      }
    }
  }
  return valid
}

export function* extractToolCalls<T extends string = string>(
  messages: readonly Message[],
  tools?: T[]
): Generator<{ p: ToolCallPart<T>; $m: number; m: Message; $p: number }> {
  for (let $m = messages.length - 1; $m >= 0; $m--) {
    const m = messages[$m]
    if (m.role !== "assistant" || typeof m.content === "string") continue
    for (let $p = m.content.length - 1; $p >= 0; $p--) {
      const p = m.content[$p]
      if (p.type === "tool-call" && (tools === undefined || tools.includes(p.name as T)))
        yield { $m, $p, m, p: p as ToolCallPart<T> }
    }
  }
}

export function* extractToolResults<M extends object = object, T extends string = string>(
  messages: readonly Message[],
  tools?: T[]
): Generator<{ p: ToolResultPart<T, M>; $m: number; m: Message; $p: number }> {
  for (let $m = messages.length - 1; $m >= 0; $m--) {
    const m = messages[$m]
    if (m.role !== "tool") continue
    for (let $p = m.content.length - 1; $p >= 0; $p--) {
      const p = m.content[$p]
      if (tools === undefined || tools.includes(p.name as T))
        yield { $m, $p, m, p: p as ToolResultPart<T, M> }
    }
  }
}

/** Lightweight reader for a `ToolCallPart.params` value.
 *
 *  In the normal agent flow, the kernel pre-validates each tool call:
 *    `part.params = await validateToolParams(tool, params) ?? params`
 *  So `params` is either:
 *    - the canonical, schema-coerced object (validation succeeded), or
 *    - the raw model output (validation failed) — usually a JSON string
 *      that may or may not parse, occasionally an object that didn't
 *      match the schema.
 *
 *  This helper accepts both. It JSON-parses if `params` is a string
 *  (no JSON repair) and returns the object as-is if it's already one.
 *  Anything else (parse error, null, primitives) yields `undefined`.
 *
 *  It does NOT validate against the tool's schema and does NOT coerce
 *  types — for that, use `validateToolParams`. Use this when you need
 *  a best-effort read of params for inspection (e.g. the masker
 *  pulling `path` for file ops), not when correctness depends on the
 *  shape being exactly `Params`. The return type is `Partial<...>` to
 *  remind callers that any field could legitimately be missing or
 *  off-shape on the failure path. */
export function safeParseToolParams<T extends Tool = Tool>(params: unknown): SafeParamsOf<T> {
  params = typeof params === "string" ? safeParseJson(params) : params
  return typeof params === "object" && params !== null ? params : undefined
}

/** Wrap any thrown value as a `ToolResult` with `isError: true`. The
 *  thrown value is coerced via `AiError.from` and embedded as an
 *  `ErrorPart` in `content`; the same structured shape is also surfaced
 *  on the `.error` sidecar for downstream consumers (TUI badges,
 *  telemetry). At the wire boundary the `ErrorPart` folds to a
 *  `<error>` `MetaPart` via `errorToMeta()` (or equivalent). */
export function toErrorResult(err: unknown): ToolResult {
  const ep = toErrorPart(err)
  return { content: [ep], error: ep, isError: true }
}

/** Normalize author-facing returns without exposing metadata to the model. */
export function toToolResult<R extends ToolReturn>(raw: R): ToolResult<R> {
  const returned: ToolReturn = raw
  const value =
    typeof returned === "string" || Array.isArray(returned) ? { content: returned } : returned
  if (value.error !== undefined) {
    return { ...toErrorResult(value.error), meta: value.meta } as ToolResult<R>
  }
  return {
    content: value.result === undefined ? value.content : toContent(value.result),
    isError: false,
    meta: value.meta,
    result: value.result,
  } as ToolResult<R>
}

/** Pull the per-call sidecar slot off a ctx, returning `undefined` when
 *  the tool didn't write anything. The harness sets `ctx.meta = {}` on
 *  a per-call copy before invoking the tool; this helper centralises
 *  the "absent if empty" rule so result shapes stay clean. */
function readToolMeta(ctx: ToolContext): ToolResult["meta"] {
  return Object.keys(ctx.meta ?? {}).length > 0 ? ctx.meta : undefined
}

/** Validate arguments, run preflight, execute, and normalize a tool return.
 * Streamables remain supported until the task update migration; streaming callers
 * receive the handle, while other callers await its final snapshot. */
export async function runTool<T extends Tool>(
  tool: T,
  rawArgs: unknown,
  ctx: ToolContext,
  opts?: { preflight?: boolean }
): Promise<ResultOf<T>>
export async function runTool<T extends Tool>(
  tool: T,
  rawArgs: unknown,
  ctx: ToolContext,
  opts: { preflight?: boolean; streaming: true }
): Promise<ResultOf<T> | Streamable>
export async function runTool<T extends Tool>(
  tool: T,
  rawArgs: unknown,
  ctx: ToolContext,
  opts?: { preflight?: boolean; streaming?: boolean }
): Promise<ToolResult | Streamable> {
  ctx = { ...ctx, meta: {}, name: tool.name }
  const streaming = opts?.streaming ?? false

  let params: unknown
  try {
    params = await tool.validator.validateParams(rawArgs)
  } catch (error) {
    return toErrorResult(error)
  }

  if (opts?.preflight !== false) {
    try {
      await tool.preflight?.(params, ctx)
    } catch (error) {
      return toErrorResult(error)
    }
  }

  let result: unknown
  try {
    result = await tool.call(params, ctx)
  } catch (error) {
    return toErrorResult(error)
  }

  if (isStreamable(result)) {
    if (streaming) {
      // Streaming caller (Tasks.run) wants the Streamable handle so it
      // can attach to the round race / promote to a background task.
      // Streamable snapshots are already normalized.
      return result
    }
    // Block until completion, then surface the final snapshot. No
    // promotion path here — that's `Tasks.run`'s job.
    await result.done
    const snap = result.poll()
    return {
      content: snap.content,
      error: snap.error,
      isError: snap.isError,
      meta: snap.meta ?? readToolMeta(ctx),
      partial: snap.partial,
      result: snap.result,
    }
  }

  try {
    const normalized = toToolResult(result as ToolReturn)
    normalized.meta ??= readToolMeta(ctx)
    return normalized
  } catch (error) {
    return toErrorResult(error)
  }
}
