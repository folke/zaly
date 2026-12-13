import type { TokenUsage } from "@zaly/agent"
import type { Message, ToolCallPart, ToolResult, Usage } from "@zaly/ai"
import type {
  AcpContentBlock,
  AcpPromptUsage,
  AcpToolCallContent,
  AcpToolCallUpdate,
} from "./types.ts"

import { toParts } from "@zaly/ai"

export type TrackedToolDiff = {
  newText: string
  oldText?: string | null
  path: string
}

export type TrackedToolCall = {
  call: ToolCallPart
  completed: boolean
  diff?: TrackedToolDiff
  id: string
  kind?: string
  rawName?: string
  title?: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && Boolean(value) && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return undefined
}

function firstString(obj: Record<string, unknown> | undefined, keys: string[]): string | undefined {
  if (!obj) return undefined
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === "string" && val.length > 0) return val
  }
  return undefined
}

function firstNumber(obj: Record<string, unknown> | undefined, keys: string[]): number | undefined {
  if (!obj) return undefined
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === "number" && Number.isFinite(val)) return val
  }
  return undefined
}

function findDiffContent(
  content?: AcpToolCallContent[]
): Extract<AcpToolCallContent, { type: "diff" }> | undefined {
  return content?.find(
    (item): item is Extract<AcpToolCallContent, { type: "diff" }> => item.type === "diff"
  )
}

export function extractToolText(content?: AcpToolCallContent[]): string {
  if (!content?.length) return ""
  const chunks: string[] = []
  for (const item of content) {
    if (item.type === "content" && item.content.type === "text" && item.content.text) {
      chunks.push(item.content.text)
    }
  }
  return chunks.join("\n")
}

function extractRawOutputText(rawOutput: unknown): string {
  if (typeof rawOutput === "string") return rawOutput
  const rec = asRecord(rawOutput)
  if (!rec) return ""
  const output = firstString(rec, ["output", "stdout", "stderr", "text", "message", "error"])
  if (output) return output
  const keys = Object.keys(rec)
  if (keys.length === 0) return ""
  try {
    return JSON.stringify(rec, undefined, 2)
  } catch {
    return ""
  }
}

function resolveToolName(update: AcpToolCallUpdate): string {
  const kind = update.kind?.toLowerCase()
  const raw = update.name?.toLowerCase()
  if (
    kind === "edit" ||
    raw === "edit_file" ||
    raw === "edit" ||
    raw === "write_file" ||
    raw === "write" ||
    findDiffContent(update.content) !== undefined
  ) {
    return "edit"
  }
  if (kind === "execute" || raw === "run_command" || raw === "bash" || raw === "shell") {
    return "bash"
  }
  if (kind === "read" || raw === "read_file" || raw === "read" || raw === "view_file") {
    return "read"
  }
  return update.name ?? update.kind ?? "tool"
}

function extractPath(update: AcpToolCallUpdate, input?: Record<string, unknown>): string {
  const diff = findDiffContent(update.content)
  if (diff?.path) return diff.path
  const loc = update.locations?.[0]?.path
  if (loc) return loc
  const fromInput = firstString(input, [
    "Path",
    "path",
    "file_path",
    "filePath",
    "TargetFile",
    "target_file",
    "AbsolutePath",
    "file",
  ])
  if (fromInput) return fromInput
  return update.title ?? ""
}

function extractCommand(update: AcpToolCallUpdate, input?: Record<string, unknown>): string {
  const fromInput = firstString(input, ["CommandLine", "command", "cmd", "commandLine", "script"])
  if (fromInput) return fromInput
  return update.title ?? ""
}

function stripSingleCodeFence(raw: string): string {
  const match = raw.match(/^```[^\n]*\r?\n([\s\S]*?)\r?\n```\s*$/)
  if (!match) return raw
  const inner = match[1]
  if (inner.includes("```")) return raw
  return inner
}

function extractQuestionSummary(input?: Record<string, unknown>): string | undefined {
  if (!input || !Array.isArray(input.questions)) return undefined
  const titles = input.questions
    .map((item) => {
      const rec = asRecord(item)
      return firstString(rec, ["question", "header", "title"])
    })
    .filter((q): q is string => q !== undefined)
  if (titles.length === 0) return undefined
  const first = titles[0].replace(/\s+/g, " ").trim()
  return titles.length === 1 ? first : `${first} (+${titles.length - 1} more)`
}

export function hasExplicitToolOutput(update: AcpToolCallUpdate): boolean {
  return (
    extractToolText(update.content).length > 0 || extractRawOutputText(update.rawOutput).length > 0
  )
}

function buildToolParams(name: string, update: AcpToolCallUpdate): Record<string, unknown> {
  const input = asRecord(update.rawInput) ?? asRecord(update.args)
  const desc = firstString(input, ["toolSummary", "description", "summary"])

  if (name === "edit") {
    const path = extractPath(update, input)
    return {
      ...(desc ? { description: desc } : {}),
      ...(path ? { path } : {}),
    }
  }

  if (name === "bash") {
    const command = extractCommand(update, input)
    return {
      ...(command ? { command } : {}),
      ...(desc && desc !== command ? { description: desc } : {}),
    }
  }

  if (name === "read") {
    const path = extractPath(update, input)
    const offset = firstNumber(input, ["StartLine", "offset", "start_line"])
    const endLine = firstNumber(input, ["EndLine", "end_line"])
    const explicitLimit = firstNumber(input, ["limit"])
    const limit =
      explicitLimit ??
      (offset !== undefined && endLine !== undefined && endLine >= offset
        ? endLine - offset + 1
        : undefined)
    return {
      ...(desc ? { description: desc } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
      ...(path ? { path } : {}),
    }
  }

  const lowerName = name.toLowerCase()
  if (lowerName === "ask_question" || lowerName === "askuserquestion") {
    const query = extractQuestionSummary(input) ?? update.title
    return {
      ...input,
      ...(desc ? { description: desc } : {}),
      ...(query ? { query } : {}),
    }
  }

  if (input && Object.keys(input).length > 0) {
    return desc ? { ...input, description: desc } : { ...input }
  }
  return update.title ? { target: update.title } : {}
}

function buildToolResult(
  name: string,
  update: AcpToolCallUpdate,
  call: ToolCallPart,
  trackedDiff?: TrackedToolDiff
): ToolResult {
  const rawText = extractToolText(update.content) || extractRawOutputText(update.rawOutput)
  const text = name === "bash" || name === "read" ? stripSingleCodeFence(rawText) : rawText
  const rawOut = asRecord(update.rawOutput)
  const exitCode = firstNumber(rawOut, ["exit_code", "exitCode"])
  const isError = update.status === "failed" || (exitCode !== undefined && exitCode !== 0)

  if (isError) {
    const msg =
      text || (exitCode !== undefined ? `Command exited with code ${exitCode}` : "Tool failed")
    return {
      content: msg,
      error: {
        code: "TOOL_ERROR",
        message: msg,
      },
      isError: true,
    }
  }

  const diff = findDiffContent(update.content) ?? trackedDiff
  if (name === "edit" && diff) {
    return {
      content: text || "Edited",
      meta: {
        content: diff.newText,
        original: diff.oldText ?? "",
        path: diff.path,
      },
    }
  }

  if (name === "read") {
    const params = asRecord(call.params)
    const path = firstString(params, ["path"]) ?? extractPath(update)
    const offset = firstNumber(params, ["offset"])
    const limit = firstNumber(params, ["limit"])
    return {
      content: text,
      meta: {
        full: offset === undefined && limit === undefined,
        kind: "read",
        ...(limit !== undefined ? { limit } : {}),
        ...(offset !== undefined ? { offset } : {}),
        path,
      },
    }
  }

  return { content: text || "ok" }
}

/**
 * Merge an ACP `tool_call` or `tool_call_update` into a Zaly `ToolCallPart` and optional `ToolResult`.
 * Preserves the initial tool name so `ToolView` never encounters a name mismatch.
 */
export function mapToolCallUpdate(
  update: AcpToolCallUpdate,
  existing?: TrackedToolCall
): {
  result?: ToolResult
  tracked: TrackedToolCall
} {
  const name = existing?.call.name ?? resolveToolName(update)
  const prevParams = asRecord(existing?.call.params) ?? {}
  const nextParams = buildToolParams(name, update)
  const mergedParams: Record<string, unknown> = { ...prevParams, ...nextParams }
  if ((name === "edit" || name === "read") && mergedParams.path === undefined) {
    mergedParams.path = ""
  } else if (name === "bash" && mergedParams.command === undefined) {
    mergedParams.command = ""
  }

  const call: ToolCallPart = {
    id: update.toolCallId,
    name,
    params: mergedParams,
    type: "tool-call",
  }

  const diffFromUpdate = findDiffContent(update.content)
  const diff: TrackedToolDiff | undefined = diffFromUpdate
    ? {
        newText: diffFromUpdate.newText,
        oldText: diffFromUpdate.oldText,
        path: diffFromUpdate.path,
      }
    : existing?.diff

  const completed = update.status === "completed" || update.status === "failed"
  const tracked: TrackedToolCall = {
    call,
    completed: Boolean(existing?.completed) || completed,
    ...(diff ? { diff } : {}),
    id: update.toolCallId,
    kind: update.kind ?? existing?.kind,
    rawName: update.name ?? existing?.rawName,
    title: update.title ?? existing?.title,
  }

  const result = completed ? buildToolResult(name, update, call, diff) : undefined
  return { result, tracked }
}

export function messagesToAcpPrompt(messages: readonly Message[]): AcpContentBlock[] {
  const blocks: AcpContentBlock[] = []
  for (const msg of messages) {
    if (msg.role !== "user") continue
    for (const part of toParts(msg.content)) {
      if (part.type === "text" && part.text.length > 0) {
        blocks.push({ text: part.text, type: "text" })
      } else if (part.type === "image" && part.source.type === "base64") {
        blocks.push({
          data: part.source.data,
          mimeType: part.mime,
          type: "image",
        })
      }
    }
  }
  return blocks
}

function emptyUsage(): Usage {
  return { input: 0, output: 0 }
}

function sumUsage(a: Usage, b: Usage): Usage {
  return {
    ...(a.cacheRead !== undefined || b.cacheRead !== undefined
      ? { cacheRead: (a.cacheRead ?? 0) + (b.cacheRead ?? 0) }
      : {}),
    ...(a.cacheWrite !== undefined || b.cacheWrite !== undefined
      ? { cacheWrite: (a.cacheWrite ?? 0) + (b.cacheWrite ?? 0) }
      : {}),
    input: a.input + b.input,
    output: a.output + b.output,
    ...(a.reasoning !== undefined || b.reasoning !== undefined
      ? { reasoning: (a.reasoning ?? 0) + (b.reasoning ?? 0) }
      : {}),
  }
}

/**
 * `TokenUsage`-compatible tracker for ACP sessions.
 * Uses ACP `usage_update.used` for live context window fill while retaining
 * per-turn and cumulative token counts from `session/prompt` responses.
 */
export class AcpTokenUsage implements Pick<TokenUsage, keyof TokenUsage> {
  #last: Usage = emptyUsage()
  #total: Usage = emptyUsage()
  #contextUsed?: number
  #modelId?: string

  get cost(): Usage {
    return this.#total.cost ?? emptyUsage()
  }

  get input(): number {
    return this.#last.input
  }

  get output(): number {
    return this.#last.output
  }

  get cacheRead(): number {
    return this.#last.cacheRead ?? 0
  }

  get cacheWrite(): number {
    return this.#last.cacheWrite ?? 0
  }

  get reasoning(): number {
    return this.#last.reasoning ?? 0
  }

  get last(): Usage {
    return this.#last
  }

  get total(): Usage {
    return this.#total
  }

  get contextSize(): number {
    return (
      this.#contextUsed ??
      this.#last.input +
        this.#last.output +
        (this.#last.cacheRead ?? 0) +
        (this.#last.cacheWrite ?? 0)
    )
  }

  add(count: Usage, opts: { current?: boolean; modelId?: string } = {}): void {
    if (opts.current ?? true) {
      this.#last = count
      this.#modelId = opts.modelId
    }
    this.#total = sumUsage(this.#total, count)
  }

  resetLast(): void {
    this.#last = emptyUsage()
    this.#modelId = undefined
  }

  /** Model ID of the last usage count added (mirrors `TokenUsage.modelId`). */
  get modelId(): string | undefined {
    return this.#modelId
  }

  setContextUsed(used?: number): void {
    if (typeof used === "number" && Number.isFinite(used)) {
      this.#contextUsed = used
    }
  }

  addPromptUsage(usage?: AcpPromptUsage): void {
    if (!usage) return
    const input = usage.inputTokens ?? 0
    const output = usage.outputTokens ?? 0
    if (
      input === 0 &&
      output === 0 &&
      (usage.cachedReadTokens ?? 0) === 0 &&
      (usage.cachedWriteTokens ?? 0) === 0
    ) {
      return
    }
    this.add({
      ...(usage.cachedReadTokens !== undefined ? { cacheRead: usage.cachedReadTokens } : {}),
      ...(usage.cachedWriteTokens !== undefined ? { cacheWrite: usage.cachedWriteTokens } : {}),
      input,
      output,
      ...(usage.thoughtTokens !== undefined ? { reasoning: usage.thoughtTokens } : {}),
    })
  }
}
