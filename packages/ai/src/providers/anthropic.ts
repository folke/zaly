import type { Inlined } from "../content/part.ts"
import type {
  FinishReason,
  Provider,
  ProviderRequest,
  ReasoningEffort,
  StreamEvent,
  TokenCount,
  ToolChoice,
} from "../provider.ts"
import type {
  Attachment,
  Content,
  ContentPart,
  ImagePart,
  Message,
  ModelSpec,
  PdfPart,
  ProviderOptions,
  ReasoningOption,
  Tool,
} from "../types.ts"

import { safeStringify } from "@zaly/shared"
import { createHash } from "node:crypto"
import { resolveApiKey } from "../auth/manager.ts"
import {
  attachmentToMeta,
  compressImages,
  errorToMeta,
  inlineFileSources,
  metaToText,
  sanitizeText,
  truncateText,
} from "../content/compose.ts"
import { ContentTransform } from "../content/transform.ts"
import { resolveReasoning } from "../models/reasoning.ts"
import { requestHeaders } from "../utils/headers.ts"

// ── Content transform ───────────────────────────────────────────────────
//
// Maps `Content` (the wide internal shape) to what Anthropic's wire
// API can actually consume. Composed via `.pipe(...)` against the
// step-function helpers so each step's narrowing flows into the next:
//
//   1. audio / video → `<audio>` / `<video>` MetaPart (Anthropic
//      doesn't accept those modalities; demote so the model still
//      sees a reference).
//   2. image / pdf file-source → base64 via `inlineFileSources`.
//      Anthropic's image and document blocks accept base64 or url;
//      file sources are eliminated here.
//   3. ErrorPart → `<error>` MetaPart. Placed after inlining so any
//      ErrorParts emitted by failed inlining steps are also captured.
//   4. MetaPart → `<tag>JSON</tag>` TextPart so the wire layer only
//      deals with text + image + pdf.
//   5. `sanitizeText` runs `cleanTextAgent` on every TextPart — strips
//      remaining ANSI / control bytes / adversarial Unicode that
//      survived upstream cleaning (e.g. read-tool content, fetch
//      bodies, anything that didn't go through `cleanTextTui`).
//
// `.pipe(stepFn)` carries the chain's narrowed `T` through each step
// — unlike `.extend(other)`, whose appended chain was built from a
// fresh `ContentTransform.create()` and can't see prior narrowing.
// `AnthropicPart` below infers to
// `TextPart | Inlined<ImagePart> | Inlined<PdfPart>` exactly.

const anthropicTransform = ContentTransform.create()
  .pipe(attachmentToMeta("audio", "video"))
  .pipe(inlineFileSources())
  .pipe(compressImages())
  .pipe(errorToMeta())
  .pipe(metaToText())
  .pipe(sanitizeText())
  .pipe(truncateText())

/** Post-transform content shape Anthropic's wire layer consumes. The
 *  type is inferred from the chain — the wire layer below switches on
 *  the resulting `type` discriminator and TS verifies exhaustiveness. */
export type AnthropicContent = Awaited<ReturnType<typeof anthropicTransform.run>>

/**
 * Anthropic Messages API adapter.
 *
 * Translates the core `Message` / `Tool` types into the `/v1/messages`
 * request shape, streams responses via SSE, and emits normalised
 * `StreamEvent`s.
 *
 * Covered:
 *   - text / image / PDF content parts (incl. image-bearing tool results)
 *   - tool calls + tool results, streaming, usage/cost
 *   - prompt caching (`cache_control: { type: "ephemeral" }` — rolling
 *     marker on the trailing message + the trailing tool definition)
 *   - catalog-driven reasoning effort with a legacy thinking-budget fallback
 *
 * Not implemented:
 *   - server-side tools (computer-use, web_search, …)
 *   - `response_format` (Anthropic has no JSON mode — use tools)
 */
export function createAnthropic(config: ProviderOptions = {}): Provider<"anthropic"> {
  const baseUrl = (config.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/$/, "")
  const doFetch = config.fetch ?? fetch

  return {
    id: "anthropic",
    async *stream(req: ProviderRequest): AsyncIterable<StreamEvent> {
      const body = await buildRequest(req)
      const apiKey = await resolveApiKey(config.apiKey)
      const auth = (): Record<string, string> => (apiKey?.key ? { "x-api-key": apiKey.key } : {})
      const headers = requestHeaders(
        req,
        { "anthropic-version": "2023-06-01", ...auth() },
        apiKey?.headers,
        config.headers
      )
      if (body.thinking?.type === "adaptive" && body.thinking.block_binding)
        addBeta(headers, THINKING_BINDING_BETA)
      const response = await doFetch(`${baseUrl}/messages`, {
        body: safeStringify(body),
        headers,
        method: "POST",
        signal: req.opts.signal,
      })
      if (!response.ok || response.body === null) {
        const text = await response.text().catch(() => "")
        throw new Error(`Anthropic ${response.status}: ${text || response.statusText}`)
      }
      const binding = body[BINDING]
      for await (const ev of parseStream(response.body, req.opts.signal)) {
        yield ev.type === "reasoning-delta" && ev.newPart && binding !== undefined
          ? { ...ev, binding }
          : ev
      }
    },
  }
}

// ── Request translation ──────────────────────────────────────────────────

interface AnthropicRequest {
  model: string
  max_tokens: number
  messages: (AnthropicMessage | AnthropicSystemMessage)[]
  system?: string | AnthropicTextBlock[]
  tools?: AnthropicTool[]
  tool_choice?: { type: "auto" | "any" | "none" } | { type: "tool"; name: string }
  temperature?: number
  stop_sequences?: string[]
  thinking?:
    | { type: "enabled"; budget_tokens: number }
    | {
        type: "adaptive"
        block_binding?: { prefix_mismatch_behavior: "drop_block" | "error" }
      }
    | { type: "disabled" }
  output_config?: { effort: "low" | "medium" | "high" | "xhigh" | "max" }
  stream: true
  /** Prefix fingerprint for thinking blocks produced by this request.
   *  Symbol-keyed, so it never reaches the wire. */
  [BINDING]?: string
}

// ── Thinking block binding ───────────────────────────────────────────────
//
// Newer models bind each thinking block to the exact prefix it was
// produced under (`system`, `tools`, and every message before it,
// excluding thinking blocks and cache markers). Replaying a block after
// that prefix changed (keep-tail compaction, masking, a rebuilt prompt
// or tool list) is a 400. We fingerprint the prefix of every request,
// store it on the reasoning parts it produces, and drop exactly the
// blocks whose stored fingerprint no longer matches. Blocks produced
// after a drop were bound to the history without the stale ones, so they
// stay valid and keep their reasoning.

const BINDING = Symbol("binding")
const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01"

type BoundBlock = { [BINDING]?: string }

function isThinkingBlock(block: AnthropicContentBlock) {
  return block.type === "thinking" || block.type === "redacted_thinking"
}

/** Cache markers can move between requests without changing the prefix. */
function withoutCacheControl(key: string, value: unknown) {
  return key === "cache_control" ? undefined : value
}

function chain(hash: string, value: unknown): string {
  return createHash("sha256")
    .update(hash)
    .update("\0")
    .update(JSON.stringify(value, withoutCacheControl))
    .digest("hex")
}

/** Drop thinking blocks bound to a different prefix, and record the
 *  prefix fingerprint for blocks this request produces. Runs on the
 *  final wire messages, after coalescing. Blocks without a binding
 *  (older sessions) are left for the API's `drop_block` fallback. */
function bindThinking(out: AnthropicRequest): void {
  let hash = chain("", { system: out.system, tools: out.tools })
  for (const msg of out.messages) {
    if (msg.role === "assistant") {
      const kept = msg.content.filter((block) => {
        const binding = (block as BoundBlock)[BINDING]
        return binding === undefined || binding === hash
      })
      // Never send an empty assistant turn; the API fallback handles it.
      if (kept.some((block) => !isThinkingBlock(block))) msg.content = kept
    }
    hash = chain(
      hash,
      msg.role === "system"
        ? msg
        : { ...msg, content: msg.content.filter((block) => !isThinkingBlock(block)) }
    )
  }
  out[BINDING] = hash
}

/** Models that check thinking block bindings and accept `block_binding`. */
function checksThinkingBinding(model: string): boolean {
  const parsed = parseClaudeVersion(model)
  if (!parsed) return false
  const version = parsed.major * 100 + (parsed.minor >= 100 ? 0 : parsed.minor)
  switch (parsed.family) {
    case "fable":
    case "mythos": {
      return version >= 501
    }
    case "opus":
    case "sonnet":
    case "haiku": {
      return version >= 505
    }
    default: {
      return false
    }
  }
}

function addBeta(headers: Headers, beta: string): void {
  const betas = (headers.get("anthropic-beta") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "")
  if (!betas.includes(beta)) headers.set("anthropic-beta", [...betas, beta].join(","))
}

interface AnthropicTextBlock {
  type: "text"
  text: string
  cache_control?: { type: "ephemeral" }
}

interface AnthropicThinkingBlock {
  type: "thinking"
  thinking: string
  signature?: string
}

interface AnthropicToolUseBlock {
  type: "tool_use"
  id: string
  name: string
  input: unknown
}

interface AnthropicToolResultBlock {
  type: "tool_result"
  tool_use_id: string
  /** Anthropic accepts either a string (legacy/simple) or an array of
   *  text + image blocks. Document/PDF blocks are not allowed inside
   *  tool_result; PDFs in tool results degrade to text placeholders. */
  content: string | (AnthropicTextBlock | AnthropicImageBlock)[]
  is_error?: boolean
  cache_control?: { type: "ephemeral" }
}

interface AnthropicImageBlock {
  type: "image"
  source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string }
  cache_control?: { type: "ephemeral" }
}

interface AnthropicDocumentBlock {
  type: "document"
  source:
    | { type: "base64"; media_type: "application/pdf"; data: string }
    | { type: "url"; url: string }
  cache_control?: { type: "ephemeral" }
}

type AnthropicContentBlock =
  | AnthropicDocumentBlock
  | AnthropicImageBlock
  | AnthropicTextBlock
  | AnthropicThinkingBlock
  | { type: "redacted_thinking"; data: string }
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock

interface AnthropicMessage {
  role: "user" | "assistant"
  content: AnthropicContentBlock[]
}

/** Mid-conversation operator message. Text-only, and only accepted by
 *  newer models (see `supportsSystemMessages`). */
interface AnthropicSystemMessage {
  role: "system"
  content: string
}

interface AnthropicTool {
  name: string
  description?: string
  input_schema: unknown
  cache_control?: { type: "ephemeral" }
}

async function buildRequest(req: ProviderRequest): Promise<AnthropicRequest> {
  const { ctx, model, opts } = req
  const caching = opts.caching ?? true
  // Anthropic requires max_tokens. Default to the catalog's output cap
  // when the caller didn't set one.
  const maxTokens = opts.maxTokens ?? model.maxTokens

  // The durable `prompt[]` is the only thing that lands in Anthropic's
  // top-level `system` slot. Mid-conversation `role: "system"` messages
  // (heartbeats, task completions, wakeups, ad-hoc injects) stay in the
  // conversation: as native `role: "system"` messages where the model
  // and placement allow it, otherwise as `<system-reminder>` user notes
  // (see `toAnthropicMessages`).
  const systemBlocks: AnthropicTextBlock[] = []
  if (ctx.prompt && ctx.prompt.length > 0) {
    systemBlocks.push(
      ...ctx.prompt.filter((text) => text !== "").map((text) => ({ text, type: "text" as const }))
    )
  }

  const out: AnthropicRequest = {
    max_tokens: maxTokens,
    messages: await toAnthropicMessages(ctx.messages, {
      caching,
      systemMessages: supportsSystemMessages(model.model),
    }),
    model: model.model,
    stream: true,
  }

  if (systemBlocks.length > 0) {
    // String shorthand only when there's a single un-cached block.
    out.system =
      systemBlocks.length === 1 && systemBlocks[0].cache_control === undefined
        ? systemBlocks[0].text
        : systemBlocks
  }

  if (opts.temperature !== undefined) out.temperature = opts.temperature
  if (opts.stopSequences !== undefined) out.stop_sequences = opts.stopSequences

  if (ctx.tools !== undefined && ctx.tools.length > 0) {
    out.tools = ctx.tools.map((t) => toAnthropicTool(t))
    if (caching) {
      // Marker on the last tool covers all tools above it in the cache
      // prefix, per Anthropic's caching rules — caches the
      // `system + tools` segment across the whole session.
      out.tools[out.tools.length - 1].cache_control = { type: "ephemeral" }
    }
    if (opts.toolChoice !== undefined) out.tool_choice = toAnthropicToolChoice(opts.toolChoice)
  }

  applyThinking(out, model, opts.reasoning, maxTokens)
  if (out.thinking?.type === "enabled" || out.thinking?.type === "adaptive") delete out.temperature
  bindThinking(out)
  // Safety net for anything `bindThinking` can't see (sessions from
  // before bindings, edits we didn't anticipate): drop stale blocks
  // instead of failing the turn.
  if (out.thinking?.type === "adaptive" && checksThinkingBinding(model.model))
    out.thinking.block_binding = { prefix_mismatch_behavior: "drop_block" }

  return out
}

function toAnthropicTool(tool: Tool): AnthropicTool {
  return {
    description: tool.desc,
    input_schema: tool.params,
    name: tool.name,
  }
}

function toAnthropicToolChoice(
  choice: NonNullable<ToolChoice>
): NonNullable<AnthropicRequest["tool_choice"]> {
  if (choice === "auto") return { type: "auto" }
  if (choice === "required") return { type: "any" }
  if (choice === "none") return { type: "none" }
  return { name: choice.name, type: "tool" }
}

/** Catalog efforts drive modern adaptive thinking. Older models retain budget-based translation. */
function applyThinking(
  out: AnthropicRequest,
  model: ModelSpec,
  reasoning: ReasoningEffort | undefined,
  maxTokens: number
): void {
  const effort = resolveReasoning(model, reasoning)
  if (effort === undefined) return
  const options = model.reasoning_options
  if (effort === "off") {
    if (options) out.thinking = { type: "disabled" }
    return
  }
  const budget = options?.find((option) => option.type === "budget_tokens")
  const effortOption = options?.find((option) => option.type === "effort")
  const adaptive = options
    ? !budget || (!!effortOption && supportsAdaptiveThinking(model.model))
    : supportsAdaptiveThinking(model.model)
  if (adaptive) {
    out.thinking = { type: "adaptive" }
    if (!options || effortOption) {
      out.output_config = { effort: effort === "minimal" ? "low" : effort }
    }
    return
  }
  const thinking = thinkingBudget(effort, maxTokens, budget)
  if (thinking !== undefined) out.thinking = thinking
}

function thinkingBudget(
  reasoning: ReasoningEffort,
  maxTokens: number,
  limits?: Extract<ReasoningOption, { type: "budget_tokens" }>
): Extract<AnthropicRequest["thinking"], { type: "enabled" }> | undefined {
  if (reasoning === "off") return undefined
  const budgets = {
    high: 16_384,
    low: 4096,
    max: maxTokens - 1,
    medium: 8192,
    minimal: 1024,
    xhigh: 32_768,
  }
  const minimum = Math.max(1024, limits?.min ?? 1024)
  const maximum = Math.min(limits?.max ?? Infinity, maxTokens - 1)
  if (maximum < minimum)
    throw new RangeError("maxTokens is too small for the model's thinking budget")
  return {
    budget_tokens: Math.min(Math.max(budgets[reasoning], minimum), maximum),
    type: "enabled",
  }
}

function supportsAdaptiveThinking(model: string): boolean {
  if (/^claude-(?:mythos|fable)-/.test(model)) return true
  const parsed = parseClaudeVersion(model)
  return parsed !== undefined && ((parsed.major >= 4 && parsed.minor >= 6) || parsed.major >= 5)
}

function parseClaudeVersion(
  model: string
): { family: string; major: number; minor: number } | undefined {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:-|$)/.exec(model)
  if (!match) return undefined
  return { family: match[1], major: Number(match[2]), minor: Number(match[3] || "0") }
}

/** Whether the model accepts mid-conversation `role: "system"` messages:
 *  Opus 4.8+, Sonnet/Haiku 5.5+, and Fable/Mythos 5+. Sonnet 5 and older
 *  models return a 400. Unknown ids (proxies, Bedrock-style prefixes)
 *  stay on the `<system-reminder>` fallback. */
export function supportsSystemMessages(model: string): boolean {
  const parsed = parseClaudeVersion(model)
  if (!parsed) return false
  // Date-suffixed ids without a minor version (`claude-opus-4-20250514`)
  // parse the date as the minor.
  const minor = parsed.minor >= 100 ? 0 : parsed.minor
  const version = parsed.major * 100 + minor
  switch (parsed.family) {
    case "fable":
    case "mythos": {
      return parsed.major >= 5
    }
    case "opus": {
      return version >= 408
    }
    case "sonnet":
    case "haiku": {
      return version >= 505
    }
    default: {
      return false
    }
  }
}

/** Media that native system messages can't carry (text-only). Audio and
 *  video are demoted to text references by the transform anyway. */
function isMedia(part: ContentPart): part is Attachment {
  return (
    part.type === "image" || part.type === "pdf" || part.type === "audio" || part.type === "video"
  )
}

function hasMedia(content: Content): boolean {
  return (
    typeof content !== "string" &&
    content.some((part) => part.type === "image" || part.type === "pdf")
  )
}

/** Render text, meta, and error parts the same way user content is
 *  rendered, joined into the plain string a native system message takes. */
async function toSystemText(content: Content): Promise<string> {
  const parts = await anthropicTransform.run(content)
  return parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter((text) => text !== "")
    .join("\n")
}

/** A run of system messages can be sent natively only when it directly
 *  follows a user turn (tool results count) and is either last or
 *  followed by an assistant turn. Anything else — including runs that
 *  carry images or PDFs — falls back to `<system-reminder>` user notes. */
function canSendSystemNatively(
  run: Message<"system">[],
  previous: AnthropicMessage | AnthropicSystemMessage | undefined,
  next: Message | undefined
): boolean {
  return (
    previous?.role === "user" &&
    (next === undefined || next.role === "assistant") &&
    !run.some((msg) => hasMedia(msg.content))
  )
}

async function toAnthropicMessages(
  messages: Message[],
  opts: { caching: boolean; systemMessages: boolean }
): Promise<(AnthropicMessage | AnthropicSystemMessage)[]> {
  const out: (AnthropicMessage | AnthropicSystemMessage)[] = []
  const push = (block: AnthropicMessage) => {
    // Coalesce consecutive same-role messages. Anthropic enforces strict
    // user/assistant alternation; back-to-back tool-result user messages
    // (which our `tool` role becomes) get merged.
    const last = out.at(-1)
    if (last !== undefined && last.role !== "system" && last.role === block.role) {
      last.content.push(...block.content)
    } else {
      out.push(block)
    }
  }
  // Sequential — coalescing and system placement depend on `out.at(-1)`,
  // so we can't parallelise per-message.
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (msg.role !== "system") {
      // eslint-disable-next-line no-await-in-loop
      push(await toAnthropicMessage(msg))
      continue
    }
    let end = i
    while (messages[end + 1]?.role === "system") end++
    const run = messages.slice(i, end + 1) as Message<"system">[]
    i = end
    if (opts.systemMessages && canSendSystemNatively(run, out.at(-1), messages[end + 1])) {
      // eslint-disable-next-line no-await-in-loop
      const texts = await Promise.all(run.map((m) => toSystemText(m.content)))
      const content = texts.filter((text) => text !== "").join("\n\n")
      if (content !== "") out.push({ content, role: "system" })
      continue
    }
    // eslint-disable-next-line no-await-in-loop
    for (const m of run) push(await toAnthropicMessage(systemToUser(m)))
  }
  // Rolling cache breakpoint: mark the last content block of the
  // trailing user/assistant message. This caches the
  // `system + tools + messages-up-to-last` prefix; every turn the marker
  // rolls forward, so each request hits the previous turn's cache.
  // System messages can't carry `cache_control`, so a trailing one
  // leaves the marker on the turn before it.
  const last = opts.caching
    ? out.findLast((m): m is AnthropicMessage => m.role !== "system")
    : undefined
  const target = last?.content.at(-1)
  if (target !== undefined && supportsCacheControl(target)) {
    target.cache_control = { type: "ephemeral" }
  }
  return out
}

function supportsCacheControl(
  block: AnthropicContentBlock
): block is
  | AnthropicDocumentBlock
  | AnthropicImageBlock
  | AnthropicTextBlock
  | AnthropicToolResultBlock {
  return (
    block.type === "text" ||
    block.type === "tool_result" ||
    block.type === "image" ||
    block.type === "document"
  )
}

/** Translate one (transformed, file-source-free) `ImagePart` to
 *  Anthropic's `image` content block. Accepts base64 (with
 *  `media_type`) and URL sources only — file sources were inlined by
 *  the transform chain. */
function toAnthropicImageBlock(part: Inlined<ImagePart>): AnthropicImageBlock {
  if (part.source.type === "base64") {
    return {
      source: { data: part.source.data, media_type: part.mime, type: "base64" },
      type: "image",
    }
  }
  return { source: { type: "url", url: part.source.url }, type: "image" }
}

/** Map a tool result's `content` to the shape Anthropic's
 *  `tool_result.content` accepts: a string or an
 *  array of text + image blocks. PDFs aren't allowed inside
 *  tool_result on Anthropic's wire — degrade to a text placeholder
 *  so the model still has *some* signal. (The full transform chain
 *  has already eliminated audio/video/error/meta upstream.) */
async function toAnthropicToolResultContent(
  content: Content
): Promise<AnthropicToolResultBlock["content"]> {
  const transformed = await anthropicTransform.run(content)
  if (typeof content === "string") {
    const part = transformed.at(0)
    return part?.type === "text" ? part.text : ""
  }
  const out: (AnthropicTextBlock | AnthropicImageBlock)[] = []
  for (const p of transformed) {
    if (p.type === "text") {
      if (p.text !== "") out.push({ text: p.text, type: "text" })
    } else if (p.type === "image") out.push(toAnthropicImageBlock(p))
    else {
      // Exhaustive: `transformed` is `(TextPart | Inlined<ImagePart> |
      // Inlined<PdfPart>)[]`. Anything that isn't text or image is
      // pdf; tool_result on Anthropic doesn't allow pdf, so degrade
      // to a text placeholder.
      out.push({ text: "[pdf attachment omitted; not allowed in tool_result]", type: "text" })
    }
  }
  return out
}

/** Translate one (transformed, file-source-free) `PdfPart` to
 *  Anthropic's `document` content block. Anthropic does both vision
 *  (renders pages) and text extraction in one call — no need to
 *  pre-extract on the consumer side. */
function toAnthropicDocumentBlock(part: Inlined<PdfPart>): AnthropicDocumentBlock {
  if (part.source.type === "base64") {
    return {
      source: { data: part.source.data, media_type: "application/pdf", type: "base64" },
      type: "document",
    }
  }
  return { source: { type: "url", url: part.source.url }, type: "document" }
}

async function toAnthropicMessage(
  msg: Message<"user" | "assistant" | "tool">
): Promise<AnthropicMessage> {
  switch (msg.role) {
    case "user": {
      const content: AnthropicContentBlock[] = []
      const transformed = await anthropicTransform.run(msg.content)
      for (const p of transformed) {
        if (p.type === "text") {
          if (p.text !== "") content.push({ text: p.text, type: "text" })
        } else if (p.type === "image") content.push(toAnthropicImageBlock(p))
        else content.push(toAnthropicDocumentBlock(p))
        // Exhaustive: `transformed` is `(TextPart | Inlined<ImagePart>
        // | Inlined<PdfPart>)[]`. The else branch is the pdf variant.
      }
      return { content, role: "user" }
    }
    case "assistant": {
      const content: AnthropicContentBlock[] = []
      if (typeof msg.content === "string") {
        if (msg.content !== "") content.push({ text: msg.content, type: "text" })
      } else {
        for (const part of msg.content) {
          if (part.type === "text") {
            // Anthropic 400s on empty text blocks. They show up when the
            // assistant emits only tool calls / reasoning and the streamer
            // commits a zero-length text part.
            if (part.text !== "") content.push({ text: part.text, type: "text" })
          } else if (part.type === "reasoning") {
            // Anthropic round-trips thinking blocks during tool-use
            // cycles; `signature` is opaque and must be preserved
            // verbatim. Drop signature-less reasoning — Anthropic 400s
            // on it, and the Model layer's transform has already
            // ensured anything reaching here came from the same model.
            // `binding` rides along under a symbol key: `bindThinking`
            // reads it, serialization never sees it.
            const bound = part.binding !== undefined ? { [BINDING]: part.binding } : {}
            if (part.redacted !== undefined) {
              content.push({ data: part.redacted, type: "redacted_thinking", ...bound })
            } else if (part.signature !== undefined) {
              content.push({
                signature: part.signature,
                thinking: part.text,
                type: "thinking",
                ...bound,
              })
            }
          } else {
            content.push({
              id: part.id,
              input: part.params ?? {},
              name: part.name,
              type: "tool_use",
            })
          }
        }
      }
      return { content, role: "assistant" }
    }
    case "tool": {
      // One Anthropic tool_result block per ToolResultPart. Multiple
      // results from a single tool message all sit inside the same user
      // message; subsequent tool messages get coalesced upstream.
      // Rich content (text + images) maps to tool_result.content[]
      // blocks natively; PDFs aren't allowed inside tool_result so
      // degrade to a text placeholder.
      const content: AnthropicContentBlock[] = await Promise.all(
        msg.content.map(async (part) => ({
          content: await toAnthropicToolResultContent(part.content),
          is_error: part.isError === true ? true : undefined,
          tool_use_id: part.id,
          type: "tool_result" as const,
        }))
      )
      return { content, role: "user" }
    }
    default: {
      const _exhaustive: never = msg
      throw new Error(`Unhandled message role: ${(_exhaustive as { role: string }).role}`)
    }
  }
}

// ── SSE parsing ──────────────────────────────────────────────────────────

interface AnthropicMessageStart {
  type: "message_start"
  message: {
    id: string
    model: string
    usage: AnthropicUsage
  }
}

interface AnthropicUsage {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
}

interface AnthropicContentBlockStart {
  type: "content_block_start"
  index: number
  content_block:
    | { type: "text"; text: string }
    | { type: "thinking"; thinking: string }
    | { type: "redacted_thinking"; data: string }
    | { type: "tool_use"; id: string; name: string; input: unknown }
}

interface AnthropicContentBlockDelta {
  type: "content_block_delta"
  index: number
  delta:
    | { type: "text_delta"; text: string }
    | { type: "thinking_delta"; thinking: string }
    | { type: "signature_delta"; signature: string }
    | { type: "input_json_delta"; partial_json: string }
}

interface AnthropicContentBlockStop {
  type: "content_block_stop"
  index: number
}

interface AnthropicMessageDelta {
  type: "message_delta"
  delta: { stop_reason: string | null; stop_sequence: string | null }
  usage: { output_tokens: number }
}

interface AnthropicMessageStop {
  type: "message_stop"
}

interface AnthropicErrorEvent {
  type: "error"
  error: { type: string; message: string }
}

type AnthropicEvent =
  | AnthropicMessageStart
  | AnthropicContentBlockStart
  | AnthropicContentBlockDelta
  | AnthropicContentBlockStop
  | AnthropicMessageDelta
  | AnthropicMessageStop
  | AnthropicErrorEvent
  | { type: "ping" }

interface PendingToolUse {
  id: string
  name: string
  argsBuffer: string
}

async function* parseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncIterable<StreamEvent> {
  const decoder = new TextDecoder()
  let buffer = ""
  const pendingToolUses = new Map<number, PendingToolUse>()
  let usage: TokenCount = { input: 0, output: 0 }
  let finishReason: FinishReason = "other"

  const reader = body.getReader()
  try {
    for (;;) {
      if (signal?.aborted) throw abortError()
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read()
      if (signal?.aborted) throw abortError()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let idx = buffer.indexOf("\n\n")
      while (idx !== -1) {
        const raw = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        const evt = parseSseEvent(raw)
        if (evt !== undefined) {
          for (const out of handleEvent(evt, pendingToolUses, usage)) {
            if (out.type === "finish") {
              finishReason = out.finishReason
              usage = out.usage
            } else {
              yield out
            }
          }
        }
        idx = buffer.indexOf("\n\n")
      }
    }
  } finally {
    reader.releaseLock()
  }
  yield { finishReason, type: "finish", usage }
}

function parseSseEvent(block: string): AnthropicEvent | undefined {
  const lines = block.split("\n")
  let data = ""
  for (const line of lines) {
    if (line.startsWith("data:")) data += line.slice(5).trimStart()
  }
  if (data === "") return undefined
  try {
    return JSON.parse(data) as AnthropicEvent
  } catch {
    return undefined
  }
}

function* handleEvent(
  evt: AnthropicEvent,
  pendingToolUses: Map<number, PendingToolUse>,
  usageSoFar: TokenCount
): Iterable<StreamEvent> {
  switch (evt.type) {
    case "message_start": {
      // Capture initial usage — input + cache fields land here. Output
      // ticks up via message_delta as tokens stream.
      //
      // `usage.input` is the *uncached* portion (full-rate billing).
      // Cache reads / writes are reported separately as their own
      // billing tiers. Anthropic reports this shape natively; nothing
      // to translate.
      const u = evt.message.usage
      // Mutate in place so the running tally is visible to later events
      // without a separate channel.
      usageSoFar.input = u.input_tokens
      usageSoFar.output = u.output_tokens
      if (u.cache_read_input_tokens !== undefined) usageSoFar.cacheRead = u.cache_read_input_tokens
      if (u.cache_creation_input_tokens !== undefined)
        usageSoFar.cacheWrite = u.cache_creation_input_tokens
      return
    }
    case "content_block_start": {
      const cb = evt.content_block
      if (cb.type === "tool_use") {
        pendingToolUses.set(evt.index, { argsBuffer: "", id: cb.id, name: cb.name })
        yield {
          args: "",
          id: cb.id,
          key: String(evt.index),
          name: cb.name,
          type: "tool-call-delta",
        }
      } else if (cb.type === "text" && cb.text !== "") {
        yield { delta: cb.text, type: "text-delta" }
      } else if (cb.type === "thinking") {
        yield { delta: cb.thinking, newPart: true, type: "reasoning-delta" }
      } else if (cb.type === "redacted_thinking") {
        yield { delta: "", newPart: true, redacted: cb.data, type: "reasoning-delta" }
      }
      return
    }
    case "content_block_delta": {
      const d = evt.delta
      switch (d.type) {
        case "text_delta": {
          if (d.text !== "") yield { delta: d.text, type: "text-delta" }
          return
        }
        case "thinking_delta": {
          if (d.thinking !== "") yield { delta: d.thinking, type: "reasoning-delta" }
          return
        }
        case "signature_delta": {
          // Signature arrives at the end of a thinking block — emit it
          // as a zero-delta reasoning event so `collect` can attach it
          // to the open reasoning part.
          yield { delta: "", signature: d.signature, type: "reasoning-delta" }
          return
        }
        case "input_json_delta": {
          const pending = pendingToolUses.get(evt.index)
          if (pending !== undefined) {
            pending.argsBuffer += d.partial_json
            yield {
              args: pending.argsBuffer,
              delta: d.partial_json,
              id: pending.id,
              key: String(evt.index),
              name: pending.name,
              type: "tool-call-delta",
            }
          }
          return
        }
      }
    }
    case "content_block_stop": {
      const pending = pendingToolUses.get(evt.index)
      if (pending !== undefined) {
        pendingToolUses.delete(evt.index)
        yield {
          id: pending.id,
          name: pending.name,
          params: pending.argsBuffer,
          type: "tool-call",
        }
      }
      return
    }
    case "message_delta": {
      // Final usage roll-up — output_tokens is the authoritative total
      // for the turn (replaces the running value).
      usageSoFar.output = evt.usage.output_tokens
      yield {
        finishReason: mapStopReason(evt.delta.stop_reason),
        type: "finish",
        usage: { ...usageSoFar },
      }
      return
    }
    case "error": {
      throw new Error(`Anthropic stream error: ${evt.error.type}: ${evt.error.message}`)
    }
    case "message_stop":
    case "ping": {
      return
    }
  }
}

/** Convert a mid-conversation `role: "system"` message into a user
 *  message whose content is wrapped in a `<system-reminder>` MetaPart.
 *
 *  Fallback for models (or placements) that don't accept native
 *  mid-conversation system messages. Text, meta, and error parts go
 *  inside the wrapper; media parts follow it as sibling parts, since a
 *  MetaPart's nested content renders to text and would drop them. */
export function systemToUser(msg: Message<"system">): Message<"user"> {
  if (typeof msg.content === "string")
    return {
      content: [{ content: msg.content, tag: "system-reminder", type: "meta" }],
      role: "user",
    }
  const media = msg.content.filter(isMedia)
  const rest = msg.content.filter((part) => !isMedia(part))
  return {
    content: [
      ...(rest.length > 0 || media.length === 0
        ? [{ content: rest, tag: "system-reminder", type: "meta" } as const]
        : []),
      ...media,
    ],
    role: "user",
  }
}

function mapStopReason(reason: string | null): FinishReason {
  switch (reason) {
    case "end_turn":
    case "stop_sequence": {
      return "stop"
    }
    case "max_tokens": {
      return "length"
    }
    case "tool_use": {
      return "tool-calls"
    }
    case "refusal": {
      return "content-filter"
    }
    default: {
      return "other"
    }
  }
}

function abortError(): Error {
  const e = new Error("aborted")
  e.name = "AbortError"
  return e
}
