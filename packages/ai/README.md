# @zaly/ai

Provider/model abstraction used by zaly.

`@zaly/ai` contains model/provider loading, streaming helpers, auth management,
content conversion, tool definitions, schema validation, and model metadata.

> [!WARNING]
> Alpha package. Public APIs are not frozen.

## Install

```sh
bun add @zaly/ai typebox
```

Most users should install [`@zaly/cli`](../cli) instead.

## What it provides

- **Models and providers** — load model specs, provider adapters, overrides, and
  model metadata.
- **Auth** — API key and OAuth helpers for supported providers.
- **Streaming** — normalized stream events and collection helpers.
- **Tools** — `defineTool`, `runTool`, tool-call/result helpers, streaming tool
  support, and validation.
- **Content** — text, images, PDFs, attachments, errors, and provider-specific
  content formatting.
- **Validation** — TypeBox/JSON schema validation, coercion, and model-friendly
  error formatting.

## Minimal shape

```ts
import { defineTool, runTool } from "@zaly/ai"
import { Type } from "typebox"

const add = defineTool({
  name: "add",
  params: Type.Object({ a: Type.Number(), b: Type.Number() }),
  call: ({ a, b }) => ({ result: { sum: a + b } }),
})

const result = await runTool(add, { a: 1, b: 2 }, {})
```

Tools return content directly, or an explicit `{ content, meta? }`,
`{ result, meta? }`, or `{ error, meta? }` envelope. Structured results become
model-facing JSON content; metadata stays model-hidden. Return types are inferred,
without an output schema. Parameters still use TypeBox coercion and validation.

Long-running tools remain ordinary async callbacks. Publish non-final replacement
snapshots with `ctx.update?.({ content, meta })`, then return the final result.
Metadata-only updates (`{ meta }`) are renderer-only. The agent harness owns
backgrounding and polling; tool authors do not implement a separate stream handle.
Pass `ctx.signal` through to underlying work for cancellation.

Optionally register `ctx.onPoll?.(() => ({ content, meta }))` to produce a separate
model-facing snapshot, such as unread stdout. The single synchronous producer is
used for initial delivery, changed polls, and successful completion; rendering and
freshness checks never consume it. Execution failures remain authoritative. Live
snapshots and the canonical final result stay intact.

For the multi-turn agent loop, see [`@zaly/agent`](../agent).

## Updating Codex model metadata

From the repository root, explicitly choose a source:

```sh
bun packages/ai/scripts/codex-models.ts --source local
bun packages/ai/scripts/codex-models.ts --source github
```

`local` reads `~/.codex/models_cache.json` (refresh it using `/models` in Codex).
`github` fetches OpenAI's checked-in metadata, which may lag behind the live backend.
Both update only the marked mapping in `src/models/overrides.ts`. This remains a
manual operation, separate from the automated models.dev refresh.

## License

MIT © Folke Lemaitre
