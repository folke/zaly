import type { JsonFile } from "@zaly/shared/json"
import type { Logger } from "@zaly/shared/logger"
import type { ContentTransform } from "./content/transform.ts"
import type { ModelCatalog } from "./models/catalog.ts"
import type { ModelFilter } from "./models/filter.ts"
import type {
  CollectOptions,
  Context,
  Provider,
  StreamEvent,
  StreamOptions,
  TokenCount,
  Usage,
} from "./provider.ts"
import type { AnyProvider } from "./providers/registry.ts"
import type {
  AnyPart,
  Attachment,
  Cost,
  Message,
  Modality,
  ModelProvider,
  ModelsJson,
  ModelSpec,
  ProviderOverride,
} from "./types.ts"

import { prettyPath } from "@zaly/shared"
import { BaseCollection } from "@zaly/shared/collection"
import { AuthManager } from "./auth/manager.ts"
import { attachmentToMeta } from "./content/compose.ts"
import { createTransform } from "./content/transform.ts"
import { QuotaLimitError } from "./error.ts"
import { getModel, loadCatalog, parseModelId } from "./models/catalog.ts"
import { resolveReasoning } from "./models/reasoning.ts"
import { collect } from "./provider.ts"
import { providerRegistry } from "./providers/registry.ts"
import { pairedToolIds } from "./tools.ts"
import { withRetry } from "./utils/retry.ts"

const ATTACHMENT_KINDS: readonly Attachment["type"][] = ["image", "pdf", "audio", "video"]

type AssistantMeta = NonNullable<Message<"assistant">["meta"]>

export type AssistantMessage = Omit<Message<"assistant">, "meta"> & {
  meta: AssistantMeta & Required<Pick<AssistantMeta, "finishReason" | "usage" | "modelId">>
}

export type ModelStreamOptions = Omit<StreamOptions, "model" | "quirks"> & CollectOptions
export type ModelOpts = string | ({ id: string } & Partial<ModelSpec>)
export type { ModelCollection }

/** A loaded model, ready to stream. Wraps the underlying `Provider`
 *  with the model id and quirks pre-attached, so callers just supply
 *  `Context` (prompt + messages + tools) and per-call `StreamOptions`.
 *
 *  `provider` is exposed for power-user reuse — a long-running app
 *  with many models on the same endpoint can share the same adapter
 *  instance (and therefore the same fetch / retry / connection pool)
 *  by constructing it once and passing it via `options.fetch`. */
export class Model<T extends AnyProvider = string> {
  readonly id: string
  readonly spec: ModelSpec
  readonly provider: Provider<T>

  // Model-level content transform applied before the provider's
  // pipeline. Currently demotes attachments the model rejects
  // (`canAttach(kind) === false`); future catalog-driven steps land
  // here too. `undefined` when the model accepts everything — common
  // case, short-circuits in `#transform`.
  readonly #ct: ContentTransform<AnyPart>
  readonly #auth?: AuthManager
  readonly #logger?: Logger

  constructor(opts: {
    auth?: AuthManager
    id: string
    logger?: Logger
    spec: ModelSpec
    provider: Provider<T>
  }) {
    this.id = opts.id
    this.spec = opts.spec
    this.provider = opts.provider
    this.#auth = opts.auth
    this.#logger = opts.logger
    this.#ct = createTransform<AnyPart>()
    const unsupported = ATTACHMENT_KINDS.filter((k) => !this.canAttach(k))
    if (unsupported.length > 0) this.#ct = this.#ct.pipe(attachmentToMeta(...unsupported))
  }

  #transform(messages: Message[], opts: StreamOptions, dropReasoning = false): Message[] {
    const toolIds = pairedToolIds(messages)
    let ct = this.#ct
    ct = ct
      .map("tool-result", (part) => (toolIds.has(part.id) ? part : undefined))
      .map("tool-call", (part) => (toolIds.has(part.id) ? part : undefined))
    const ret: Message[] = []
    const reasoning = !dropReasoning && this.spec.reasoning === true && opts.reasoning !== "off"
    for (const m of messages) {
      let mct = ct
      // Drop reasoning if model ids don't match, reasoning is disabled,
      // or we just rotated to a different account (encrypted reasoning tokens are account-scoped).
      if (m.role === "assistant") {
        if (!reasoning || m.meta?.modelId !== this.id) mct = mct.drop("reasoning")
        if (m.meta?.modelId !== this.id)
          mct = mct.map("tool-call", ({ wire: _wire, ...part }) => part)
      }
      const t = mct.runMessageSync(m)
      // These stages only drop parts or replace them with parts valid for the same role.
      if (t !== undefined) ret.push(t as Message)
    }
    return ret
  }

  /** Stream a turn against this model. Demotes any attachments the
   *  model doesn't accept (`canAttach(kind) === false`) to `<kind>`
   *  MetaParts before handing the context to the provider — the
   *  provider's wire pipeline then folds those metas into text. Done
   *  at this layer (not in the provider) because attachment support
   *  is catalog metadata, not a wire-format concern, and the model
   *  pre-demote runs *before* the provider pipeline so we don't waste
   *  work inlining bytes for an attachment that's about to be folded
   *  to text anyway.
   *
   *  If the model has catalog cost data, `finish` events get a
   *  populated `usage.cost` breakdown. */
  #stream(
    ctx: Context,
    opts: StreamOptions = {},
    internal: { dropReasoning?: boolean } = {}
  ): AsyncIterable<StreamEvent> {
    const streamOpts: StreamOptions = {
      ...opts,
      caching: opts.caching ?? true,
      maxTokens: opts.maxTokens ? Math.min(opts.maxTokens, this.spec.maxTokens) : undefined,
      reasoning: resolveReasoning(this.spec, opts.reasoning),
    }

    /** Apply the model-level transform to every message's content. No-op
     *  when the model accepts everything (`#transform === undefined`).
     *  Synchronous because the underlying steps are sync and we want
     *  `stream()` to stay sync at the call site. */
    const messages = this.#transform(ctx.messages, streamOpts, internal.dropReasoning === true)

    return this.provider.stream({
      ctx: { ...ctx, messages },
      model: this.spec,
      opts: streamOpts,
    })
  }

  async stream(ctx: Context, opts: ModelStreamOptions = {}): Promise<AssistantMessage> {
    const triedAccounts = new Set<string>()
    let dropReasoning = false
    for (let attempt = 0; ; attempt++) {
      try {
        // oxlint-disable-next-line no-await-in-loop
        const ret = await collect(this.#stream(ctx, opts, { dropReasoning }), opts)
        const meta = {
          ...ret.message.meta, // just in case so that we capture future provider-level meta
          finishReason: ret.finishReason,
          modelId: this.id,
          usage: {
            ...ret.usage,
            cost: this.spec.cost ? computeCost(ret.usage, this.spec.cost) : undefined,
          },
        }
        return { ...ret.message, meta }
      } catch (error) {
        if (
          !(error instanceof QuotaLimitError) ||
          !this.#auth ||
          attempt >= 3 ||
          opts.signal?.aborted === true
        ) {
          throw error
        }
        // oxlint-disable-next-line no-await-in-loop
        const rotated = await this.#auth.rotateAccountOnQuota(this.spec.provider, {
          resetsAt: error.resetsAt,
          triedIds: triedAccounts,
        })
        if (!rotated.switched) throw error
        dropReasoning = true
        this.#logger?.info(
          `Quota limit hit on ${this.spec.provider.id}; switched account to ${rotated.accountLabel ?? rotated.accountId ?? "next"} and retrying`
        )
      }
    }
  }

  canAttach(modality: Modality): boolean {
    return this.spec.input.includes(modality)
  }
}

/**
 * Load a model by id or id with overrides.
 * The id is looked up in the catalog for a base spec, which is then
 * overridden by any fields in the input spec.
 */
export async function loadModel(
  model: ModelOpts,
  base?: ModelSpec,
  ctx?: ModelCtx
): Promise<Model> {
  const id = typeof model === "string" ? model : model.id
  const overrides = typeof model === "string" ? {} : model
  base ??= await getModel(id)
  if (base === undefined)
    throw new Error(`Model \`${id}\` not found. Has the model been registered?`)
  const spec: ModelSpec = { ...base, ...overrides }
  const auth = ctx?.auth ?? AuthManager.basic()
  const provider = await providerRegistry.load(spec.api, {
    ...spec,
    apiKey: () => auth.getAuth(spec),
    // Default retry on the request side — pre-stream only (`withRetry`
    // never restarts a body that's already started consuming, which
    // would waste already-generated tokens). Covers connection
    // resets, 5xx, 429s. When an alternate saved account is available
    // for quota rotation, let 429 propagate immediately to `Model.stream`
    // so it switches accounts instead of retrying the exhausted one.
    fetch: withRetry(spec.fetch ?? fetch, {
      shouldRetry: ({ error, response }) => {
        if (error !== undefined) {
          return !(error instanceof Error && error.name === "AbortError")
        }
        if (response === undefined) return false
        if (response.status === 429) return !auth.canRotateOnQuota(spec.provider)
        return response.status >= 500 && response.status < 600
      },
    }),
    headers: spec.headers,
  })

  return new Model({ auth, id, logger: ctx?.logger, provider, spec })
}

/** Compute per-field USD cost from token counts + a price table.
 *  Models.dev prices are USD per million tokens. Cache reads/writes
 *  fall back to the input price when the catalog doesn't break them
 *  out (rare — most providers publish all three).
 *
 *  `usage.input` is already the uncached portion (see `TokenCount`
 *  docs), so each tier multiplies by its own price directly — no
 *  subtraction needed. */
function computeCost(usage: Usage, prices: Cost): TokenCount {
  const cacheRead = usage.cacheRead ?? 0
  const cacheWrite = usage.cacheWrite ?? 0
  const M = 1_000_000
  const cost: TokenCount = {
    input: (usage.input * prices.input) / M,
    output: (usage.output * prices.output) / M,
  }
  if (cacheRead > 0) cost.cacheRead = (cacheRead * (prices.cache_read ?? prices.input)) / M
  if (cacheWrite > 0) cost.cacheWrite = (cacheWrite * (prices.cache_write ?? prices.input)) / M
  if (usage.reasoning !== undefined && prices.reasoning !== undefined) {
    cost.reasoning = (usage.reasoning * prices.reasoning) / M
  }
  return cost
}

export type ModelCtx = {
  auth?: AuthManager
  logger?: Logger
  json?: JsonFile<ModelsJson, ModelsJson>
}

class ModelCollection extends BaseCollection<
  Model | undefined,
  Promise<ModelSpec[]>,
  ProviderOverride
> {
  #auth?: AuthManager
  #logger?: Logger
  #catalog?: Promise<ModelCatalog>
  #json?: JsonFile<ModelsJson, ModelsJson>
  #refreshJson = true
  #jsonRefresh?: Promise<void>

  constructor(opts: ModelCtx = {}) {
    super(undefined)
    this.#auth = opts.auth
    this.#logger = opts.logger
    this.#json = opts.json
    this.on("register", () => this.refresh())
    this.on("unregister", () => this.refresh())
  }

  async #overrides(): Promise<ProviderOverride[]> {
    const ret = [...this.registered]
    const json = this.#json
    if (!json) return ret

    if (this.#refreshJson) {
      this.#refreshJson = false
      // A new invalidation may arrive during a read. Queue it without letting
      // two reads mutate the same JsonFile concurrently.
      const pending = (this.#jsonRefresh ?? Promise.resolve())
        .then(async () => {
          try {
            await json.refresh()
          } catch (error) {
            this.#logger?.error(`Failed to refresh \`${prettyPath(json.path)}\`:`, error)
          }
        })
        .finally(() => {
          if (this.#jsonRefresh === pending) this.#jsonRefresh = undefined
        })
      this.#jsonRefresh = pending
    }
    await this.#jsonRefresh
    for (const [id, provider] of Object.entries(json.$))
      ret.push({ id, ...provider, source: "models.json" })
    return ret
  }

  catalog(): Promise<ModelCatalog> {
    if (this.#catalog) return this.#catalog
    const pending = this.#buildCatalog().catch((error: unknown) => {
      if (this.#catalog === pending) this.#catalog = undefined
      throw error
    })
    return (this.#catalog = pending)
  }

  async #buildCatalog(): Promise<ModelCatalog> {
    const overrides = await this.#overrides()
    const cat = await loadCatalog()
    const plan = cat.provider("openai-chatgpt")
    const auth = this.#auth
    if (plan && auth?.get(plan.id)?.type === "oauth") {
      try {
        const key = await auth.getAuth(plan)
        if (key?.source === "oauth") {
          const { chatGPTModels } = await import("./auth/chatgpt.ts")
          overrides.push({
            id: plan.id,
            models: await chatGPTModels(key.key),
            name: plan.name,
            replaceModels: true,
          })
        }
      } catch (error) {
        this.#logger?.warn("Unable to load ChatGPT models. Try /login again.", error)
      }
    }
    return cat.fork(overrides, { logger: this.#logger })
  }

  refresh(): void {
    this.#catalog = undefined
    this.#refreshJson = true
  }

  async providers(): Promise<readonly ModelProvider<true>[]> {
    const cat = await this.catalog()
    return cat.providers
  }

  async get(id: string): Promise<ModelSpec | undefined> {
    const [pid] = parseModelId(id)
    const overrides = await this.#overrides()
    const hasOverrides = overrides.some((p) => p.id === pid)

    if (!hasOverrides) {
      // PERF: fast-path for models without provider overrides
      const builtin = await loadCatalog()
      const ret = builtin.get(id)
      if (ret) return ret
    }

    const cat = await this.catalog()
    return cat.get(id)
  }

  async load(opts: ModelOpts): Promise<Model> {
    const id = typeof opts === "string" ? opts : opts.id
    return loadModel(opts, await this.get(id), { auth: this.#auth, logger: this.#logger })
  }

  async list(filter?: ModelFilter): Promise<ModelSpec[]> {
    const cat = await this.catalog()
    // Apply our auth manager if auth filtering is requested
    return cat.list({ ...filter, auth: filter?.auth ? this.#auth : undefined })
  }

  override register(provider: ProviderOverride): () => void {
    return super.register({ ...provider, source: "custom" })
  }
}

export function modelCollection(opts: ModelCtx = {}): ModelCollection {
  return new ModelCollection(opts)
}
