/**
 * Core message primitives for the zaly AI layer.
 *
 * Shape is OpenAI's role layout (`system` / `user` / `assistant` / `tool`
 * as discrete messages, tool results on their own role) combined with
 * Anthropic-style ordered content parts so interleaved text + tool calls
 * round-trip faithfully where the provider supports it.
 *
 * Adapter translation rules live in the per-provider modules; see
 * `design.sketch.ts` at the package root for the side-by-side comparison.
 */

import type { MaybePromise, Simplify } from "@zaly/shared"
import type { JsonObject } from "@zaly/shared/json"
import type { Static, TObject } from "typebox/type"
import type { ApiKey } from "./auth/manager.ts"
import type { OAuthOptions } from "./auth/oauth/types.ts"
import type { AiError } from "./error.ts"
import type { ModelCatalog } from "./models/catalog.ts"
import type { FinishReason, Usage } from "./provider.ts"
import type { OpenAIMessage } from "./providers/openai.ts"
import type { AnyProvider } from "./providers/registry.ts"

/** Plain text in user, assistant, or tool-result content. */
export interface TextPart {
  type: "text"
  text: string
  /** Renderer hint for how to display the text — free-form format
   *  identifier ("json", "markdown", "typescript", "diff", "html", …).
   *  Providers ignore this field; only `text` reaches the model. The
   *  TUI uses it to pick a syntax highlighter or markdown renderer. */
  format?: string
}

export type WirePart = {
  /** Provider-specific round-trip data, valid only for the originating model.
   *  Model.stream strips it from foreign-model tool calls before replay. */
  wire?: Record<string, unknown>
}

/** Structured metadata embedded in tool-result content (and potentially
 *  other places). Survives end-to-end as a structured part so the TUI
 *  can render it richly; collapses to a `<tag>JSON</tag>` `TextPart` at
 *  the provider boundary via `transformMeta` (in `@zaly/ai/format`) so
 *  the model sees a clean XML-tagged block.
 *
 *  Use cases:
 *    - Truncation summaries: `{ tag: "truncation", data: { total: 1200, fullPath: "..." } }`
 *    - Tool status: `{ tag: "shell", data: { status: "running", id: "sh_abc" } }`
 *    - Mid-conversation system notes: `{ tag: "system", data: "user reset the file" }`
 *    - Generic tool ack: `{ data: { ok: true, bytes: 234 } }` → wraps in `<meta>`
 *    - Nested content: `{ tag: "diff", content: [{ type: "text", text: "..." }] }`
 *
 *  Every MetaPart carries either a `data` payload (rendered as JSON in
 *  the wrapper tag) **or** a `content` payload (rendered as nested
 *  `Content` inside the wrapper). The two arms are mutually exclusive
 *  so renderers and consumers can branch on the discriminator instead
 *  of sniffing the shape of `data`. */
export type MetaPart<T extends string = string, D = unknown, C extends Content = Content> = {
  type: "meta"
  /** XML wrapper tag. Defaults to `"meta"`. Use a semantic tag when the
   *  meta has clear intent the model should recognize (`"truncation"`,
   *  `"shell"`, `"system"`). Stay consistent across tools for the same
   *  concept. */
  tag?: T
  data?: D
  content?: C
} & ({ data: D } | { content: C })

export type FilePart<T extends string = string, MT extends string = string> = {
  type: T
  mime: MT
  source:
    | { type: "base64"; data: string }
    | { type: "url"; url: string }
    | { type: "file"; path: string }
}

export type FilePartSource = FilePart["source"]

export type ImagePart = FilePart<"image", "image/png" | "image/jpeg" | "image/webp"> & {
  detail?: "low" | "high" | "auto"
}

export type PdfPart = FilePart<"pdf", "application/pdf">

export type AudioPart = FilePart<"audio", "audio/mpeg" | "audio/wav">

export type VideoPart = FilePart<"video", "video/mp4" | "video/webm">

export type Attachment = ImagePart | PdfPart | AudioPart | VideoPart

/** Assistant-emitted tool invocation. `args` is the decoded argument
 *  object — adapters JSON-encode when a provider expects a string. */
export interface ToolCallPart<N extends string = string, A = unknown> extends WirePart {
  type: "tool-call"
  id: string
  name: N
  params: A
  /** Pre-hook cleaned arguments, present only when a hook changed the effective params. */
  originalParams?: unknown
  /** Blocks execution. A string records the reason, including an empty string. */
  aborted?: boolean | string
}

export type ErrorCode = Uppercase<string>

/** Wire/structured shape of an error. Producers throw `AiError` (which
 *  carries this plus a runtime `cause`); the runner serializes to this
 *  shape for downstream consumers (TUI badges, telemetry) and for
 *  embedding inline in content as `ErrorPart`. */
export type ErrorInfo = {
  /** Stable machine-readable identifier (UPPER_SNAKE). Lets recovery
   *  logic and tests pattern-match without parsing prose. */
  code: ErrorCode
  /** Human-readable explanation. What the model and the user read. */
  message: string
  /** Free-form structured data — extensible per-producer. */
  data?: unknown
  /** When true, the same operation might succeed if retried (transient
   *  network error, rate limit, etc.). */
  retryable?: boolean
}

/** Structured error embedded inline in content. Producers (tools,
 *  fetch helpers, format pipelines) emit these when something
 *  recoverable went wrong; consumers (TUI, persistence, agent recovery
 *  logic) can pattern-match on `code`. Provider adapters never see
 *  ErrorPart on the wire — `errorToMeta()` (or equivalent) folds them
 *  into a `<error>` `MetaPart` before serialization, so the model gets
 *  a clear signal it can react to. */
export type ErrorPart = ErrorInfo & {
  type: "error"
}

export type ContentPart = TextPart | MetaPart | Attachment | ErrorPart
export type Content = string | ContentPart[]

/** Tool response carried on a `tool`-role message. `content` mirrors
 *  user-message shape: a string for the common stringified case, or
 *  an ordered array for rich results that mix text with image / pdf /
 *  audio / video parts (e.g. a screenshot tool returning a description
 *  plus the bytes).
 *
 *  Provider serialization:
 *    - Anthropic: `tool_result.content[]` supports text + image blocks
 *      natively; passes through.
 *    - OpenAI Chat Completions: tool message content is string-only.
 *      Adapter joins text parts as the tool message body and emits a
 *      synthetic user message immediately after carrying any non-text
 *      parts (images / pdf / audio / video). */
export type ToolResultPart<N extends string = string, M extends object = object> = {
  type: "tool-result"
  id: string
  name: N
  content: Content
  isError?: boolean
  /** Structured result retained alongside its model-facing JSON content. */
  result?: JsonObject
  /** True for a non-final execution snapshot. */
  partial?: boolean
  /** Set when `isError: true` and a structured `AiError` was caught.
   *  Invisible to providers — pure metadata for downstream consumers. */
  error?: ErrorInfo
  /** Sidecar payload the tool wrote to `ctx.meta` during the call —
   *  not serialized to the wire, not shown to the model. Rides alongside
   *  this result in the message list so other tools and the TUI can
   *  inspect it later (e.g. file freshness derives the most recent
   *  observed `mtime` for a path by scanning these). Disappears with the
   *  message itself on compaction or masking — that's the point: when
   *  the conversation no longer contains the read, the model genuinely
   *  hasn't seen the file, and write/edit will demand a re-read.
   *  ``` */
  meta?: M
}

/** Assistant reasoning (Anthropic "thinking", OpenAI reasoning models).
 *  Providers that require the reasoning block to round-trip verbatim
 *  (Anthropic during tool-use cycles) use `signature` as an opaque
 *  token the adapter preserves. */
export interface ReasoningPart {
  type: "reasoning"
  text: string
  /** Opaque round-trip token (Anthropic signature, OpenAI Responses
   *  `encrypted_content`). Valid only for the model that produced it
   *  — Model.stream's transform drops reasoning whose owning model id
   *  doesn't match before forwarding to the provider. */
  signature?: string
  /** Opaque Anthropic redacted thinking data. Never display or modify it. */
  redacted?: string
}

export type MessageSource =
  | `plugin:${string}`
  | `composer:${string}`
  | `agent:${string}`
  | `command:${string}`

export type MessageMeta = {
  source?: MessageSource
  /** UI visibility hint. Does not affect model context or persistence. */
  visible?: boolean
  [key: string]: unknown
}

type MessageBase = {
  /** Stable session-scoped identifier. Set by `Session.add`. */
  id?: string
  /** Application-defined message kind, used to select custom renderers.
   *  Does not affect the message's role or model-context participation. */
  kind?: string
  /** Wall-clock commit time (ms). Set by `Session.add`. */
  ts?: number
  meta?: MessageMeta
} & (
  | {
      role: "system"
      /** String for the common case; structured array when the
       *  message wants to ride metadata or recovery signals to
       *  downstream consumers. `MetaPart` flattens to XML-tagged text;
       *  `ErrorPart` flows the same way once the format pipeline
       *  transforms it (see `errorToMeta()`) — until that's wired up
       *  end-to-end, provider adapters throw on a raw `ErrorPart`. */
      content: string | (TextPart | MetaPart | ErrorPart)[]
    }
  | {
      role: "user"
      content: string | (TextPart | MetaPart | Attachment | ErrorPart)[]
    }
  | {
      role: "assistant"
      content: string | (TextPart | ReasoningPart | ToolCallPart)[]
      meta?: { finishReason?: FinishReason; usage?: Usage; modelId?: string }
    }
  | {
      role: "tool"
      content: ToolResultPart[]
    }
)

export type Role = MessageBase["role"]

/** A message in the conversation. Role layout follows OpenAI Chat
 *  Completions (system / user / assistant / tool as separate messages);
 *  assistant content is an ordered array of parts so text + tool calls
 *  can interleave on providers that support it.
 *
 *  String shorthands on `user` and `assistant` expand to a single
 *  `TextPart` — they're there for ergonomics, not a different shape. */
export type Message<T extends Role = Role> = Extract<MessageBase, { role: T }>

export type AnyType = Extract<Message["content"][number], { type: string }>["type"]
export type AnyContent = Message["content"]
export type AnyPart = Exclude<AnyContent[number], string>

/** A callable tool exposed to the model.
 *
 *  `input` is a JSON Schema for the tool's arguments. Adapters
 *  translate it into the provider's shape (`function.parameters` on
 *  OpenAI, `input_schema` on Anthropic). `output` is optional — MCP
 *  tools that declare a return schema get it wired; pure tools skip it.
 *
 *  `validateInput` runs before `execute` — it coerces LLM quirks
 *  (stringified numbers, missing optionals) and throws a human-readable
 *  error on schema mismatch. The kernel catches the throw, formats it
 *  back to the model as a `tool-result` with `isError: true`, and the
 *  model self-corrects next turn.
 *
 *  The `_types` phantom is there so callers can narrow `result` by name
 *  when they own both the definition and the consumer. It carries no
 *  runtime value and is erased at compile time. */
/** Per-call context handed to tools at dispatch time. Most tools ignore
 *  it; rich tools (bash, future browser, anything that wants permission
 *  checks or session-scoped state) read from it.
 *
 *  Extensible via TypeScript declaration merging — each module that
 *  needs to expose a context capability declares its own slice:
 *
 *  ```ts
 *  // in @zaly/agent/src/types.ts
 *  declare module "@zaly/ai" {
 *    interface ToolContext {
 *      permissions?: ToolPermissions
 *      spawns?: SpawnRegistry
 *      files?: FileTracker
 *    }
 *  }
 *  ```
 *
 *  After the augmenting module is imported anywhere in the project,
 *  tools see fully-typed access to those keys without casts. */
export interface ToolContext<M extends object = object> {
  /** Tool name — matches the `ToolDef.name` that produced this call. */
  name?: string
  /** Session cwd — anchor for path resolution and bash-spawn cwd. */
  cwd?: string
  /** Agent-level abort. Tools that spawn long-running work should pass
   *  this through to `Spawn`/`fetch` so cancellation propagates. */
  signal?: AbortSignal
  /** Per-call sidecar slot. `runTool` initialises this to a fresh `{}`
   *  on a per-call copy of the ctx; tools mutate it during execution
   *  (`ctx.meta.file = { ... }`) to record machine-readable breadcrumbs
   *  that survive into `ToolResultPart.meta`. Wire-invisible — the model
   *  never sees this. */
  meta?: M
}
export type ToolDef<
  Params extends TObject = TObject,
  Result extends ToolReturn | Streamable = ToolReturn | Streamable,
  Meta extends object = object,
  Args = Static<Params>,
> = {
  desc?: string
  call: (args: Args, ctx: ToolContext<Meta>) => MaybePromise<Result>
  preflight?: (args: Args, ctx: ToolContext<Meta>) => void | Promise<void>
  name: string
  params: Params
  parallel?: boolean
}

export interface Tool<Params = unknown, Result = unknown, Meta extends object = object> {
  /** Type-only inference metadata; never created or read at runtime. */
  readonly _types?: {
    params: Params
    return: Result
    meta: Meta
  }
  name: string
  desc?: string
  params: Params
  /** When `true`, multiple in-flight calls of this tool from the same
   *  assistant message run concurrently. When `false` (default), the
   *  harness chains them: a slow call promotes to a background task and
   *  subsequent calls become pending tasks that start only after their
   *  predecessor completes. Tools with side-effects (write, edit, install)
   *  should keep the default; pure-read tools (read, fetch, list) can opt
   *  in by setting `parallel: true`. */
  parallel?: boolean
  /** Per-tool params validator. Lazy-loads typebox on first call. */
  validator: {
    validateParams: (params: unknown) => Promise<Params>
    cleanParams: (params: unknown) => Promise<unknown>
  }
  // oxlint-disable-next-line typescript/method-signature-style
  call(params: Params, ctx: ToolContext<Meta>): Promise<Result>
  // oxlint-disable-next-line typescript/method-signature-style
  preflight?(params: Params, ctx: ToolContext<Meta>): void | Promise<void>
}

export type ParamsOf<T extends Tool = Tool> = NonNullable<T["_types"]>["params"]

/** Author-facing return, before normalization. */
export type ReturnOf<T extends Tool = Tool> = NonNullable<T["_types"]>["return"]

type ReturnWithMeta<R, M extends object> = R extends ToolReturn
  ? R extends Content
    ? { content: R; meta?: M }
    : R & { meta?: M }
  : ToolReturn<M>

type NormalizedResult<R, M extends object> = unknown extends R
  ? ToolResultBase<M>
  : [R] extends [never]
    ? ToolResult<{ error: ErrorInfo; meta?: M }>
    : R extends Streamable
      ? ToolResultBase<M>
      : ToolResult<ReturnWithMeta<R, M>>

/** Normalized result, including metadata still supplied through the legacy context slot. */
export type ResultOf<T extends Tool = Tool> = NormalizedResult<ReturnOf<T>, MetaOf<T>>

export type SafeParamsOf<T extends Tool = Tool> = Partial<ParamsOf<T>> | undefined

export type MetaOf<T extends Tool = Tool> = NonNullable<T["_types"]>["meta"]

/** A long-running tool result. Tools that may take longer than the
 *  harness's grace window return one of these instead of a `ToolResult`,
 *  letting the harness race completion against the grace and either
 *  surface the final result or promote the work to a background task.
 *
 *  - `poll()` is synchronous and returns the current state — partial or
 *    final. After `running` flips to `false`, subsequent calls return
 *    the same final snapshot. **Advances any internal cursor**: a tool
 *    that streams incremental output (bash) returns only what's new
 *    since the previous poll.
 *  - `hasNew?()` is the non-consuming companion: returns `true` if a
 *    `poll()` right now would produce non-empty new content. Heartbeats
 *    use it to flag tasks worth polling. Tools without progressive
 *    output can omit it; consumers fall back to "no hint".
 *  - `done` resolves when `poll().running` would flip to `false`. Never
 *    rejects — completion is reflected in the snapshot, not as an error.
 *  - `abort()` requests termination of the underlying work. Idempotent.
 *
 *  Tool authors don't need to know about Tasks or the agent loop — they
 *  return a Streamable, the harness handles the rest. The runtime guard
 *  `isStreamable` (in `@zaly/ai/tools`) detects this shape. */
export interface Streamable {
  poll: () => ToolResult & { running: boolean }
  hasNew?: () => boolean
  done: Promise<void>
  abort: () => void
}

/** Author-facing return value. Strings/arrays are content; objects are explicit envelopes. */
export type ToolReturn<Meta extends object = object> =
  | Content
  | ({ meta?: Meta } & (
      | { content: Content; result?: never; error?: never }
      | { result: JsonObject; content?: never; error?: never }
      | { error: ErrorInfo | AiError; content?: never; result?: never }
    ))

type ReturnedMeta<R> = [R] extends [never]
  ? object
  : R extends { meta?: infer M extends object }
    ? M
    : object

type ToolResultBase<M extends object = object> = Omit<
  ToolResultPart,
  "id" | "name" | "type" | "meta"
> & { meta?: M }

type ResultMeta<R> = "meta" extends keyof R ? Pick<R, Extract<keyof R, "meta">> : { meta?: object }

type ResultValue<R> = R extends { result: infer Value } ? { result: Value } : { result?: never }

/** Normalized tool outcome. `error` discriminates failures; metadata may be absent on errors.
 * Only `content` is model-facing. `result` and `meta` retain structured data for consumers. */
export type ToolResult<R extends ToolReturn = ToolReturn> = [R] extends [never]
  ? {
      content: Content
      error: ErrorInfo
      meta?: object
      result?: never
      isError?: boolean
      partial?: boolean
    }
  : ToolReturn<ReturnedMeta<Exclude<R, Content>>> extends R
    ? ToolResultBase<ReturnedMeta<Exclude<R, Content>>>
    : R extends ToolReturn
      ? { content: Content; isError?: boolean; partial?: boolean } & (
          | (R extends { error: ErrorInfo | AiError }
              ? never
              : ResultValue<R> & ResultMeta<R> & { error?: never })
          | (Partial<ResultMeta<R>> & { error: ErrorInfo; result?: never })
        )
      : never

// ── Catalog types ────────────────────────────────────────────────────────
//
// Shape matches the models.dev Zod schema one-to-one so we can read the
// catalog JSON without transformation. Field names stay snake_case for
// that reason — breaking the usual TS camelCase convention is the right
// call here because every field a user sees here is already snake_case
// in the models.dev catalog and we want parseable identity.

/** JSON value — used for opaque provider `body` / `headers` overrides
 *  that pass through verbatim to the wire. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

/** Input/output modality. */
export type Modality = "text" | "audio" | "image" | "video" | "pdf"

/** Per-tier cost. Values are USD per **million tokens** (models.dev
 *  convention). Optional fields are only present when the provider
 *  publishes distinct pricing for that axis. */
export type Cost = {
  input: number
  output: number
  reasoning?: number
  cache_read?: number
  cache_write?: number
  input_audio?: number
  output_audio?: number
}

/** Reasoning controls advertised by models.dev for a provider/model. */
export type ReasoningOption =
  | { type: "toggle" }
  | {
      type: "effort"
      values: (
        | "none"
        | "minimal"
        | "low"
        | "medium"
        | "high"
        | "xhigh"
        | "max"
        | "default"
        | null
      )[]
    }
  | { type: "budget_tokens"; min?: number; max?: number }

/** Metadata for one model. One-to-one with the models.dev `Model`
 *  schema. Loaded lazily per-provider via `getModel(id)` or eagerly
 *  via `listModels()`.
 *
 *  Runtime invariant enforced by the catalog (not by the TS type):
 *  when `reasoning === false`, `cost.reasoning` is absent. */
export type ModelInfo = {
  id: string
  name?: string
  /** Model specific baseUrl override **/
  baseUrl?: string
  /** adapter to use: anthropic, openai, openai-responses, etc. */
  api?: AnyProvider
  /** Input modalities this model accepts */
  input?: Modality[]
  output?: Modality[]
  /** Max output tokens this model accepts */
  maxTokens?: number
  /** Max context size for this model */
  contextSize?: number
  /** Emits reasoning / thinking tokens. */
  reasoning?: boolean
  /** Provider-specific controls. Optional for older catalogs and custom models. */
  reasoning_options?: ReasoningOption[]
  /** Knowledge cutoff in `YYYY-MM` or `YYYY-MM-DD`. */
  knowledge?: string
  /** Release date in `YYYY-MM` or `YYYY-MM-DD`. Informational. */
  release_date?: string
  /** Last catalog update in `YYYY-MM` or `YYYY-MM-DD`. Informational. */
  last_updated?: string
  /** Model weights are publicly released. Informational. */
  open_weights?: boolean
  /** Pricing per million tokens. `context_over_200k` is the higher
   *  tier some providers bill for prompts over 200K tokens. */
  cost?: Cost & { context_over_200k?: Cost }
  /** Supports tool calling. Informational — we filter non-tool models
   *  out of the generated catalog, so at runtime this is effectively
   *  always true. Optional to make `addModels` ergonomic. */
  tool_call?: boolean
}

/** Metadata for one provider endpoint — one-to-one with the
 *  models.dev `Provider` schema. */
export type ModelProvider<S extends boolean = boolean> = {
  /** Provider id **/
  id: string
  /** Provider name **/
  name: string
  /** Adapter family to use for this provider. */
  api?: AnyProvider
  apiKey?: string
  /** Base URL for API requests **/
  baseUrl?: string
  /** Docs link for this provider's model list. */
  doc?: string
  /** Env-var names consulted for credentials, in priority order.
   *  The first element is the conventional one (`OPENAI_API_KEY`
   *  etc.); downstream entries are fallbacks. */
  env?: string[]
  headers?: Record<string, string>
  quirks?: Quirks
  models?: S extends true
    ? ModelInfo[]
    : ModelInfo[] | ((catalog: ModelCatalog) => MaybePromise<ModelInfo[]>)
  oauth?: OAuthOptions | ((provider: ModelProvider) => MaybePromise<OAuthOptions>)
  source?: "models.dev" | "builtin" | "custom" | "models.json"
}

// ── Runtime API types ───────────────────────────────────────────────────

/** Callable shape of `fetch`. Duplicated here (rather than imported
 *  from `./utils/retry.ts`) so `types.ts` stays free of runtime
 *  imports — types.ts is the leaf module every other file depends on. */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export type ProviderApiKey = string | ApiKey
/** Adapter-construction config. Generic across provider families;
 *  adapter-specific wire quirks live in `Quirks` below so the options
 *  shape stays uniform regardless of which family is used. */
export interface ProviderOptions {
  /** API key. Falls back to `ModelSpec.apiKey` or the first set env var in `ModelSpec.env`. */
  apiKey?: ProviderApiKey | (() => MaybePromise<ProviderApiKey | undefined>)
  /** Base URL override. Falls back to `ModelSpec.baseUrl`. */
  baseUrl?: string
  /** Extra headers merged onto every request. */
  headers?: Record<string, string>
  /** Fetch impl — injection point for retry wrappers, proxies,
   *  instrumentation. Defaults to the platform `fetch`. */
  fetch?: FetchLike
}

/** Provider-specific wire quirks that "OpenAI compatibility" doesn't
 *  actually cover. Each field names an axis of variation with a
 *  typed union of known shapes; adapters read these and dispatch.
 *
 *  Populated by `getModel` from `assets/quirks.json` — provider-level
 *  defaults overlaid with per-model overrides. Users can further
 *  override per-model via `addModels` or per-call via the request's
 *  `quirks` field.
 *
 *  Add new axes here as they surface; start minimal. */
export type Quirks = {
  /** Header carrying the conversation identity. Independent of prompt caching. */
  sessionHeader?: string

  /** Which wire field carries the max-output-tokens cap, per adapter
   *  family.
   *
   *  Chat Completions:
   *    - `"max_tokens"`            — legacy, most third-parties
   *    - `"max_completion_tokens"` — newer OpenAI + reasoning models
   *
   *  Responses:
   *    - `"max_output_tokens"`     — public Responses API default
   *
   *  All families:
   *    - `"none"` — suppress entirely. Codex backend rejects any
   *      max-tokens field with `Unsupported parameter`. */
  maxTokensField?: "max_tokens" | "max_completion_tokens" | "max_output_tokens" | "none"

  /** How the provider expects reasoning / thinking requests shaped.
   *  - `"openai"`              → `reasoning_effort: "minimal|low|medium|high"`
   *  - `"openrouter"`          → `reasoning: { effort }`
   *  - `"deepseek"`            → `thinking: { type: "enabled" }` + `reasoning_effort`
   *  - `"zai"` / `"qwen"`      → top-level `enable_thinking: boolean`
   *  - `"qwen-chat-template"`  → `chat_template_kwargs.enable_thinking` */
  thinkingFormat?: "openai" | "openrouter" | "deepseek" | "zai" | "qwen" | "qwen-chat-template"

  /** Which effort levels this model actually accepts. Adapter clamps
   *  unsupported values to the nearest supported one — `"xhigh"` on
   *  pre-GPT-5.4 → `"high"`, `"minimal"` on o1/o3 → `"low"`. Unset
   *  means any level is accepted. */
  reasoningLevels?: ("off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")[]

  /** Streaming delta field that carries reasoning tokens.
   *  - `"reasoning"` (OpenRouter, most third-parties)
   *  - `"reasoning_content"` (DeepSeek-ish)
   *  - `"reasoning_details"` (structured form on a few providers)
   *  If unset, adapter accepts any of the three. */
  reasoningField?: "reasoning" | "reasoning_content" | "reasoning_details"

  /** Runtime hook applied to each translated OpenAI Chat Completions message.
   *  Return the original or a replacement message. Code-only; not JSON config. */
  onOpenAIMessage?: (
    message: OpenAIMessage,
    ctx: { source: Message; model: ModelSpec }
  ) => MaybePromise<OpenAIMessage>

  /** Model accepts `temperature`. Default derived from
   *  `ModelInfo.temperature` (catalog field); set here to override. */
  temperatureSupported?: boolean

  /** Model supports `strict: true` on tool definitions. Default false. */
  strictTools?: boolean

  // ── OpenAI Responses adapter ─────────────────────────────────────────
  // The Responses API has a few wire knobs the codex variant flips:
  // store=false (no server-side persistence), include reasoning encrypted
  // content for round-trip, and route the system prompt to the
  // top-level `instructions` field instead of an `input` message.
  // Generic adapter, codex behavior driven entirely by these.

  /** Whether the Responses API persists the response server-side
   *  (`store`). Default `true`. Codex backend requires `false`. */
  responsesStore?: boolean
  /** Extra fields to request on the response payload. Codex backend
   *  needs `["reasoning.encrypted_content"]` so the model can round-trip
   *  reasoning across turns. */
  responsesInclude?: string[]
  /** Where the durable system prompt lands.
   *  - `"input"` (default) — first item, `role: "system"` message.
   *  - `"instructions"` — top-level `instructions` field. Codex backend
   *    rejects system messages in `input` and requires this. */
  responsesSystemAs?: "input" | "instructions"
  /** Reasoning summary verbosity for the Responses API. Default
   *  `"auto"`. `"off"` disables the summary stream. */
  responsesReasoningSummary?: "auto" | "concise" | "detailed" | "off"
  /** Friendly-error formatting for known endpoint shapes. `"codex"`
   *  parses ChatGPT usage-limit responses into a human message. */
  friendlyErrors?: "codex"
  toolCallExtraContent?: string
}

/** Everything needed to construct a `Model`. For catalog ids this is
 *  what `getModel` returns, pre-resolved at build time from the
 *  models.dev snapshot + quirks overlay. For custom models, users
 *  author it directly (either inline or via `addModels`).
 *
 *  Shape is a flat fusion of:
 *    - `ProviderOptions` (apiKey/baseUrl/headers/fetch — adapter-level knobs)
 *    - every field from `ModelInfo` except `provider` (renamed below
 *      to avoid collision with the provider-name identity)
 *    - a handful of runtime additions (providerInfo, maxTokens, quirks)
 *
 *  Collapsing ModelInfo in avoids the `options.info.limit.context`
 *  ceremony; everything a user touches lives at one level. */
export interface ModelSpec extends ProviderOptions, ModelInfo {
  /** Full model URI: `"<provider>/<id>"` */
  id: string
  /** Model display name. Optional; defaults to `id`. */
  name: string
  /** Model id without the provider prefix. */
  model: string
  /** Catalog provider info */
  provider: ModelProvider
  api: AnyProvider
  /** Input modalities this model accepts */
  input: Modality[]
  /** Max output tokens this model accepts */
  maxTokens: number
  /** Max context size for this model */
  contextSize: number
}

export type ProviderOverride<S extends boolean = boolean> = Partial<
  Omit<ModelProvider<S>, "id">
> & {
  id: string
  replaceModels?: boolean
}

export type ModelsJson = Record<
  string,
  Simplify<
    Omit<ProviderOverride<true>, "id" | "oauth" | "quirks"> & {
      quirks?: Omit<Quirks, "onOpenAIMessage">
    }
  >
>
