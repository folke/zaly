import type { Static, TObject } from "typebox/type"
import type {
  Message,
  SafeParamsOf,
  ResultOf,
  Tool,
  ToolCallPart,
  ToolContext,
  ToolDef,
  ToolResult,
  ToolReturn,
  ToolUpdate,
  ToolResultPart,
} from "./types.ts"

import { safeParseJson, safeStringify, toError } from "@zaly/shared"
import { toParts } from "./content/format.ts"
import { toErrorPart } from "./content/part.ts"
import { Validator } from "./validate/validate.ts"

export type { ToolResult, ToolReturn, ToolUpdate } from "./types.ts"

/** Declarative tool factory. Parameters are coerced and validated lazily;
 * return values and metadata are inferred from the callback, without output schemas. */
export function defineTool<Params extends TObject, Result extends ToolReturn>(
  def: ToolDef<Params, Result>
): Tool<Static<Params>, Result> {
  // PERF: typebox is heavy, so lazy-load params and validator.
  // Call-sites should use our typebox.Type proxy to avoid importing typebox directly.
  let params: Params | undefined
  const getParams = () => {
    try {
      return (params ??= def.params())
    } catch (error) {
      throw new Error(
        `Failed to build parameter schema for tool ${JSON.stringify(def.name)}: ${toError(error).message}`,
        { cause: error }
      )
    }
  }
  let validator: Validator<Params> | undefined

  // PERF: Keep the `never` hop: direct `as Out` makes TS structurally compare
  // the object against Tool<Static<...>>, which is expensive with TypeBox.
  // oxlint-disable-next-line sort-keys
  const tool = {
    name: def.name,
    desc: def.desc,
    get params() {
      return getParams()
    },
    parallel: def.parallel,
    preflight: def.preflight,
    call: def.call as unknown,
    get validator() {
      return (validator ??= new Validator(getParams()))
    },
    default: def.default,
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
export function toToolResult<R extends ToolReturn>(raw: R): ToolResult<R>
export function toToolResult(raw: ToolUpdate): ToolResult
export function toToolResult(raw: ToolUpdate): ToolResult {
  const returned: ToolUpdate = raw
  const value =
    typeof returned === "string" || Array.isArray(returned) ? { content: returned } : returned
  if (value.error !== undefined) {
    const error = toErrorPart(value.error)
    const content = value.content === undefined ? [] : toParts(value.content)
    return { content: [...content, error], error, isError: true, meta: value.meta }
  }
  return {
    content:
      value.result === undefined
        ? (value.content ?? "")
        : [{ format: "json", text: safeStringify(value.result), type: "text" }],
    isError: false,
    meta: value.meta,
    result: value.result,
  }
}

/** Validate arguments, run preflight, execute, and normalize a final tool return. */
export async function runTool<T extends Tool>(
  tool: T,
  rawArgs: unknown,
  ctx: ToolContext,
  opts?: { preflight?: boolean; validated?: boolean }
): Promise<ResultOf<T>> {
  let accepting = true
  const update = ctx.update
  const onPoll = ctx.onPoll
  ctx = {
    ...ctx,
    name: tool.name,
    onPoll: onPoll
      ? (produce) => {
          if (accepting) onPoll(produce)
        }
      : undefined,
    update: update
      ? (value) => {
          if (accepting) update(value)
        }
      : undefined,
  }
  try {
    const params = opts?.validated ? rawArgs : await tool.validator.validateParams(rawArgs)
    if (opts?.preflight !== false) await tool.preflight?.(params, ctx)
    const returned = await tool.call(params, ctx)
    return { ...toToolResult(returned as ToolReturn), partial: false } as ResultOf<T>
  } catch (error) {
    return { ...toErrorResult(error), partial: false } as ResultOf<T>
  } finally {
    accepting = false
  }
}
