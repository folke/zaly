/**
 * Build-time overrides applied on top of the models.dev snapshot.
 *
 * Each entry describes how we deviate from what the catalog ships:
 *   - `adapter`      — force a specific adapter family (e.g. route
 *                      google / xai / groq through our openai adapter
 *                      via their openai-compat endpoints)
 *   - `baseUrl`      — override the endpoint URL (pairs with adapter
 *                      reroutes to point at the compat URL)
 *   - `headers`      — request headers sent on every call
 *   - `quirks`       — default `Quirks` for every model on this provider
 *   - `modelQuirks`  — per-model quirks overlay; merged on top of `quirks`
 *   - `transform`    — escape hatch for arbitrary per-model editing;
 *                      return `undefined` to drop the model entirely.
 *
 * Hand-maintained except for the generated Codex context-window mapping.
 * Adding a new entry is typically the answer when a provider has a quirk
 * models.dev's catalog can't express.
 */

import type { ModelProvider } from "../types.ts"
import type { ModelCatalog } from "./catalog.ts"

// start:codex-models
const codexModels: Record<string, number> = {
  "codex-auto-review": 272_000,
  "gpt-5.6-luna": 272_000,
  "gpt-5.6-sol": 272_000,
  "gpt-5.6-terra": 272_000,
  "gpt-6-astra": 272_000,
  "gpt-6-luna": 272_000,
  "gpt-6-sol": 272_000,
  "gpt-6.1-sol": 500_000,
  "gpt-6.1-terra": 500_000,
  "gpt-6.2-astra": 272_000,
  "gpt-6.2-sol": 500_000,
  "gpt-6.3-astra": 272_000,
  "gpt-reserve": 272_000,
}
// end:codex-models

// oxlint-disable-next-line sort-keys
export const builtinOverrides: Record<string, Partial<ModelProvider> | undefined> = {
  // ── OpenAI Codex (ChatGPT subscription backend) ─────────────────────
  // Synthetic provider that clones the codex-family models from the
  // openai catalog and routes them at the chatgpt.com backend used by
  // codex CLI. Auth comes from `codexAuth` (PKCE, see `loginCodex`),
  // not env. Available models and their context windows are generated
  // by packages/ai/scripts/codex-models.ts (--source local|github).
  // oxlint-disable-next-line sort-keys
  "openai-codex": {
    id: "openai-codex",
    api: "openai-responses",
    baseUrl: "https://chatgpt.com/backend-api/codex",
    doc: "https://platform.openai.com/docs/models",
    name: "OpenAI Codex (ChatGPT Plus/Pro)",
    quirks: {
      friendlyErrors: "codex",
      maxTokensField: "none",
      responsesInclude: ["reasoning.encrypted_content"],
      responsesStore: false,
      responsesSystemAs: "instructions",
      sessionHeader: "session-id",
    },
    oauth: async () => import("../auth/openai-codex.ts").then((m) => m.codexOauth),
    models: async (catalog: ModelCatalog) => {
      const openai = catalog.provider("openai")
      if (!openai) return []
      return (
        (openai.models ?? [])
          .filter((m) => Object.hasOwn(codexModels, m.id))
          // oxlint-disable-next-line oxc/no-map-spread
          .map((m) => ({
            ...m,
            contextSize: codexModels[m.id],
          }))
      )
    },
  },
  "opencode-go": {
    quirks: { sessionHeader: "x-opencode-session" },
  },

  // ── Native OpenAI ─────────────────────────────────────────────────
  openai: {
    quirks: {
      maxTokensField: "max_completion_tokens",
      thinkingFormat: "openai",
    },
  },

  // ── OpenRouter ────────────────────────────────────────────────────
  openrouter: {
    headers: {
      "HTTP-Referer": "https://zaly.dev",
      "X-OpenRouter-Categories": "cli-agent,agent-framework",
      "X-OpenRouter-Title": "zaly",
    },
    quirks: {
      maxTokensField: "max_tokens",
      reasoningField: "reasoning",
      thinkingFormat: "openrouter",
    },
  },

  // ── DeepSeek ──────────────────────────────────────────────────────
  deepseek: {
    quirks: {
      maxTokensField: "max_tokens",
      reasoningField: "reasoning_content",
      thinkingFormat: "deepseek",
    },
  },

  // ── Z.ai ──────────────────────────────────────────────────────────
  zai: {
    quirks: {
      maxTokensField: "max_tokens",
      thinkingFormat: "zai",
    },
  },

  // ── Moonshot (Kimi) ───────────────────────────────────────────────
  moonshotai: {
    quirks: {
      maxTokensField: "max_tokens",
      thinkingFormat: "openai",
    },
  },

  // ── openai-compat reroutes ────────────────────────────────────────
  // These providers ship native SDKs in the Vercel AI ecosystem but
  // also expose an OpenAI-compatible REST endpoint. We route them
  // through our createOpenAI adapter with the compat URL until we
  // implement their native protocols.
  google: {
    api: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    quirks: {
      onOpenAIMessage(message, { source, model }) {
        if (
          message.role !== "assistant" ||
          source.role !== "assistant" ||
          source.meta?.modelId === model.id
        )
          return message
        const first = message.tool_calls?.at(0)
        if (!first) return message
        const extra = first.extra_content ?? {}
        const google =
          extra.google && typeof extra.google === "object" && !Array.isArray(extra.google)
            ? (extra.google as Record<string, unknown>)
            : {}
        if (typeof google.thought_signature === "string" && google.thought_signature !== "")
          return message
        // Google requires a signature on the first call, but unsigned siblings are valid.
        return {
          ...message,
          tool_calls: [
            {
              ...first,
              extra_content: {
                ...extra,
                google: { ...google, thought_signature: "skip_thought_signature_validator" },
              },
            },
            ...message.tool_calls!.slice(1),
          ],
        }
      },
    },
  },
  xai: {
    api: "openai",
    baseUrl: "https://api.x.ai/v1",
  },
  groq: {
    api: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
  },
  mistral: {
    api: "openai",
    baseUrl: "https://api.mistral.ai/v1",
  },
  cohere: {
    api: "openai",
    baseUrl: "https://api.cohere.com/compatibility/v1",
  },
  togetherai: {
    api: "openai",
    baseUrl: "https://api.together.xyz/v1",
  },
}
