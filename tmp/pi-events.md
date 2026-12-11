# Pi events → zaly mapping and control matrix

Zaly mappings refreshed **2026-12-09** through **`06ab3e16`** (`feat(agent): expose a cancellable compaction preparation hook`). The Pi inventory remains pinned to the guide revision below, reviewed in full on **2026-12-08**.

- [Pinned Pi extensions guide](https://github.com/earendil-works/pi/blob/4d1a0f0fa4e9ecec85faea66b16ece3cda8914f9/packages/coding-agent/docs/extensions.md)
- [Current zaly plugin event definitions](../packages/plugin/src/api/events.ts)
- [Core agent events](../packages/agent/src/events.ts) and [emit sites / run loop](../packages/agent/src/agent.ts)
- [Task execution and delivery](../packages/agent/src/tasks.ts)
- [Session context switching](../packages/agent/src/ctx.ts) and [session events](../packages/agent/src/session/types.ts)

There are **41 documented Pi event names**. These tables cover all of them. Proposed zaly names are design suggestions, **not implemented APIs**.

## Legend

- **✓** Comparable plugin capability exists, including our explicitly chosen alternative contracts. Caveats preserve Pi-specific differences; they are not automatically open implementation work.
- **≈** A partial equivalent exists, but timing, payload, or control semantics differ.
- **✗** No matching public plugin event.
- **M** Mutable/transformable: includes Pi's chained return-value transformations and actionable proposals, not just direct object mutation.
- **A** Abortable/handled: an event can block or replace the operation's normal path. This does not mean cancelling an entire agent run.
- **—** Neither, or no public event to apply the flags to.

For zaly, M/A means controls actually exposed by the current plugin event definition. Calling `api.agent.stop()` or `api.tasks.abort()` from a notification is a separate operation; it does not make the notification itself abortable. An actionable `continue: false` is not an abort when natural work still proceeds.

## 1. Agent/run and turn boundaries

The terminology is intentionally zaly's, not a renaming to match Pi:

- **Run:** the driver stays active while there is queued message work, unless interrupted by a hard exit.
- **Turn:** multiple steps until a natural stop or hard exit. Queued work can then start another turn in the same run.
- **Step:** one provider request plus response/tool processing. Transport retries are not separate agent steps.

Pi's **turn** corresponds to our **step**. Its low-level runs and automatic retry/follow-up boundaries do not map one-to-one onto our outer run and inner turn.

| Pi event              | Pi M/A | Zaly mapping / intentional difference                                                                                                                                                                                                               | Have? | Zaly now M/A                     |
| --------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------- |
| `before_agent_start`  | M / —  | Awaited **`agent:start`** can inspect current state and enqueue persistent messages; unified mutable **`agent:context`** prepares each request. No separate run-before hook or Pi structured prompt-options/draft-entry return contract is planned. | ✓     | — / — at start; M / — at context |
| `agent_start`         | — / —  | **`agent:start`** now fires once per run; **`agent:turn-start`** marks the inner multi-step turn. One-time initialization was renamed **`agent:init`**. Pi's low-level run boundaries still differ.                                                 | ✓     | — / —                            |
| `agent_end`           | — / —  | **`agent:turn-end`** marks an inner turn, and **`agent:end`** is final for the run. No matching Pi run-message payload or identical retry boundary.                                                                                                 | ✓     | — / —                            |
| `agent_before_settle` | M / —  | Awaited **`agent:turn-end`** supports async checks and `api.agent.send()` before the host makes its queue decision. No separate before-settle hook, context-only continuation flag, or structural-entry proposal protocol is planned.               | ✓     | — / —; queue through the API     |
| `agent_settled`       | — / —  | **`agent:end`** remains the final observational run notification. It is not an awaited continuation hook or Pi's deferred/non-reentrant scheduling contract. Use awaited end hooks for same-run follow-ups.                                         | ✓     | — / —                            |
| `turn_start`          | — / —  | Awaited **`agent:step-start`** before one model/tool cycle. Payload differs.                                                                                                                                                                        | ✓     | — / —                            |
| `turn_end`            | M / —  | Awaited **`agent:step-end`** can finish async work and enqueue a follow-up before processing continues. No Pi draft-entry return values or mutable continuation override.                                                                           | ✓     | — / —                            |

These boundary capabilities are **covered by the chosen zaly contract**, not pending settle-hook work. Pi's draft-entry proposals, mutable continuation decisions, and deferred settled scheduler remain documented semantic differences rather than a planned second lifecycle.

### Implemented boundary contract

```text
init (once per Agent instance)
→ start (once per run)
→ turn-start
  → step-start → provider/response/tools → step-end
  → ... until natural stop / hard exit
→ turn-end (await handlers, then recheck queued work)
→ another turn if allowed, otherwise stop
```

- Core initialization is `init()` / `initialized` (formerly `start()` / `started`). `init` and `start` currently carry no domain props; state is available through the API. No speculative run IDs or trigger/source fields were added.
- Initialization, run start, and turn/step start/end use serial awaited emission. They remain **read-only, non-abortable events**; awaiting a handler does not make its payload mutable.
- `turn-end.continue` is an enumerable, **read-only live getter**, not an instruction. It reflects a natural outcome, no current interruption, and `api.agent.queued > 0`. Later handlers observe messages added by earlier handlers. The host rechecks after all handlers finish.
- `api.agent.queued` counts inject messages and messages in append batches. **Passive notifications do not count** and do not cause another turn; they piggyback on an otherwise-required step.
- `api.agent.send()` provides both context and queued work. There is deliberately **no context-only `continue: true` control**. Guard follow-ups: unconditionally sending another message can still loop.
- Pauses, aborts, errors, and stop-policy exits cannot automatically be overridden by queued follow-ups. Work can remain queued for later.
- The emitter retains payload identity/getters, and plugin proxies forward property access without spreading the payload. A caller's `{ ...event }` intentionally captures the getter value at that moment rather than retaining live behavior.
- `agent:end` remains observational/non-awaited. A separate settled scheduler is not being added; same-run integration work belongs in awaited step/turn end handlers. Do not await the current run's `waitIdle()`/`run()` from one of its own awaited handlers.
- Lifecycle events are not replayed for late subscribers. `agent:init` is not a universal post-plugin-activation session-ready event.

## 2. Messages and tool execution

| Pi event                | Pi M/A | Zaly mapping / proposed addition                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Have? | Zaly now M/A |
| ----------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------ |
| `message_start`         | — / —  | **`agent:message-start`**, awaited for dequeued inject/append messages and tool-result batches (complete payload, any supported role/kind), and before provider generation (empty assistant payload). Not emitted merely on enqueue or during history replay.                                                                                                                                                                                                                                     | ✓     | — / —        |
| `message_update`        | — / —  | **`agent:message-update`**, detached assembled assistant snapshots through `#streamOpts().onUpdate`. Per-plugin copies; no stream backpressure, but pending callbacks drain before end. Partial tool-call argument deltas and finish-only metadata do not emit updates.                                                                                                                                                                                                                           | ≈     | — / —        |
| `message_end`           | M / —  | **`agent:message-end`**, awaited and mutable for dequeued messages, tool-result batches, and provider responses. Mutate/replace while preserving the original role and role-specific fields. Provider responses finalize inside `#collect` before tool-call processing/accounting/overflow checks. Queued and tool-batch replacements persist through `#add`; `StepResult.toolMessage` returns the final replacement. Tool batches finalize after `agent:tool-result`. Not a commit notification. | ✓     | M / —        |
| `tool_execution_start`  | — / —  | **`agent:task-start`**, after successful validation/preflight and before actual execution. Pi starts earlier during preflight, before its tool-call gate.                                                                                                                                                                                                                                                                                                                                         | ≈     | — / —        |
| `tool_execution_update` | — / —  | **`agent:task-update`**, canonical non-final snapshots, including renderer-only metadata updates.                                                                                                                                                                                                                                                                                                                                                                                                 | ✓     | — / —        |
| `tool_execution_end`    | — / —  | **`agent:task-end`**, actual settlement inside/outside the grace window. Not an all-finalized-calls event: initial blocked/unknown/invalid/preflight-failed calls have no execution lifecycle.                                                                                                                                                                                                                                                                                                    | ≈     | — / —        |
| `tool_call`             | M / A  | **`agent:tool-call`**: validated/defaulted params, mutable/replaceable and blockable before assistant persistence. Changes are revalidated and cleaned.                                                                                                                                                                                                                                                                                                                                           | ✓     | M / A        |
| `tool_result`           | M / —  | **`agent:tool-result`**: awaited model-delivery transformation for initial responses, polls, background completion messages, and packaged synthetic results.                                                                                                                                                                                                                                                                                                                                      | ✓     | M / —        |

Provider-response sequence: `agent:message-start` → `agent:message-update`* → mutable `agent:message-end` → tool-call processing → persistence if accepted. Queued sequence: dequeue → `agent:message-start` (complete detached preview) → mutable `agent:message-end` → persist the final replacement. This includes queued user/system/custom messages and queued assistant/tool messages; it is not an assistant-only API. Empty generated responses have start/end only; streams failing before finalization have no end. Existing `AgentOptions.onUpdate` callbacks are retained. Raw CLI previews are separate from final transformation; `session:node` observes actual persistence. No separate `message:before-end` / post-end event was added.

Message events are **non-abortable plugin events**, despite awaited start/end. During collection the captured request signal is passed to the emitter to stop stale dispatch, and the caller checks cancellation after emission. No listener-veto return handling is required. Queued-message processing precedes collection and has no request signal. Tool-result batches use `#add` after delivery hooks: complete start payload → mutable end → persist and return the final replacement. Canonical task results remain separate.

### Intentional tool-event differences

Pi documents this order for a call that executes:

```text
tool_execution_start
→ tool_call
→ tool_execution_update*
→ tool_result
→ tool_execution_end
→ final tool-result message events
```

Zaly currently does:

```text
agent:tool-call
→ persist assistant call
→ validation/preflight
→ agent:task-start
→ agent:task-update*
→ agent:task-end
→ agent:tool-result
→ renderer notification
→ agent:message-start / mutable agent:message-end
→ persist final model-facing tool message
```

For a backgrounded task, its initial `agent:tool-result` with `partial: true` comes before `agent:task-end`; polling can produce additional result-hook invocations, and completion runs the hook before its system message is queued.

Specific differences worth retaining or deciding consciously:

- **Pi mutation is not revalidated. Zaly mutation is.** This is a useful safety difference, not missing parity.
- **Pi's call gate sees the assistant tool-call message already in session history. Zaly's gate is before persistence**, so modified params and `originalParams`/`aborted` can be stored honestly.
- **Pi skips `tool_result` for blocked/aborted calls** and reports them through `tool_execution_end`. Zaly's model-facing result hook also sees blocked/error results, but `agent:task-end` does not stand in for every rejected initial call.
- **Pi's execution-end observes the post-result-hook outcome. Zaly's task-done observes the canonical execution result**, before model-facing projections/hooks. Keep that distinction: lifecycle is not delivery.
- **Pi result transformations are partial patches; zaly uses mutable/replaced result objects.** Pi drops `structuredContent` when a patch replaces content without supplying structured content. Zaly does not implicitly synchronize `content` and retained `result`; a plugin owns the fields it changes.
- **Zaly result hooks can run more than once for the same execution.** `result.partial` identifies non-final originating-task snapshots. Forwarded polls carry the original `call` and optional `requester` identifying `task_poll`, and are intercepted once. The persisted polling response still identifies its own operation.
- `agent:tool-result` can mutate/replace normalized content, structured result, error/isError and meta. It cannot change the harness-owned partial state. It does not mutate canonical task results or consume freshness state.
- Pi has parent-call IDs and host-aware nested execution. Zaly has distinct provider `id` and persisted host `taskId`, but no equivalent nested-call/parent-ID execution contract.
- Synthetic calls intentionally bypass `agent:tool-call`; their packaged model-facing results still pass through `agent:tool-result`.

## 3. Request context and provider interception

| Pi event                  | Pi M/A | Zaly mapping / proposed addition                                                                                                                                            | Have? | Zaly now M/A |
| ------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------ |
| `context`                 | M / —  | **`agent:context`** edits `prompt`, `tools`, `messages`, cache/session IDs for each request. Pi's system-excluding copy/restoration contract differs.                       | ✓     | M / —        |
| `context_with_system`     | M / —  | Covered by the chosen unified **`agent:context`**: prompt and messages can both be edited. No second ordered full-transcript stage or Pi system/tool restoration semantics. | ✓     | M / —        |
| `before_provider_headers` | M / —  | Add **`provider:headers`** for outgoing header mutation, with explicit retry semantics.                                                                                     | ✗     | —            |
| `before_provider_request` | M / —  | Add **`provider:request`** for provider-specific payload inspection/replacement after serialization.                                                                        | ✗     | —            |
| `after_provider_response` | — / —  | Add **`provider:response`** for status/headers on success, failure and retry attempts, where supported by transport.                                                        | ✗     | —            |
| `provider_stream_event`   | — / —  | Add **`provider:stream-event`** before normalization. Core normalized `stream-event` is not a raw-provider equivalent.                                                      | ✗     | —            |
| `cache_warming_decision`  | M / —  | No matching cache-warming subsystem/hook. Add **`cache:warming`** only if implementing that subsystem.                                                                      | ✗     | —            |

`agent:context.messages` now uses **`structuredClone`**, including nested content/metadata. Request-only edits do not mutate existing session messages; regression tests cover this isolation.

**Keep one unified `agent:context` hook.** Zaly represents prompt and tool declarations separately from conversation messages, so Pi's system-excluding copy/restoration stage and subsequent full-transcript stage are not needed. Prompt/tools/messages remain mutable for this request; no additional context stage is planned merely for name parity.

## 4. Session lifecycle and navigation

| Pi event                 | Pi M/A | Zaly mapping / proposed addition                                                                                                                                                                                                                                                                                            | Have? | Zaly now M/A                                            |
| ------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------- |
| `session_start`          | — / —  | **`session:start`** reports `action: "new" / "resume" / "checkout"` on first start of the attached session instance. Later checkout uses `session:navigate`. **`agent:attach`** separately reports agent availability after plugin activation, including reload; it does not imply agent initialization or model readiness. | ≈     | — / —                                                   |
| `session_info_changed`   | — / —  | Add **`session:info`** alongside session naming/metadata editing.                                                                                                                                                                                                                                                           | ✗     | —                                                       |
| `session_before_switch`  | — / A  | **`session:switch`**, awaited and cancellable; zaly also exposes mutable target session/head.                                                                                                                                                                                                                               | ✓     | M / A                                                   |
| `session_before_fork`    | — / A  | Core `Session.fork()` can copy the selected branch into an empty target, preserving full ancestry through compactions. No host/plugin fork operation or fork-specific veto yet.                                                                                                                                             | ✗     | —                                                       |
| `session_before_compact` | M / A  | **`session:compact-before`**, awaited and abortable; mutate summarizer inputs or supply a summary instead. Zaly derives the cut from the edited messages; no Pi-style split-turn or usage return contract.                                                                                                                  | ✓     | M / A                                                   |
| `session_compact`        | — / —  | **`session:compact`**, committed compact node; Pi reason/retry/custom-summary attribution differs.                                                                                                                                                                                                                          | ≈     | — / —                                                   |
| `session_compact_failed` | — / —  | Add **`session:compact-error`**, including cancellation, trigger and recovery intent.                                                                                                                                                                                                                                       | ✗     | —                                                       |
| `session_before_tree`    | M / A  | **`session:switch`** can veto checkout. Add **`session:navigate-before`** for old/new head, abandoned-branch summary and options.                                                                                                                                                                                           | ≈     | M / A on the switch gate, without summary customization |
| `session_tree`           | — / —  | **`session:navigate`** reports selected head/messages; no matching old/new leaf and branch-summary payload.                                                                                                                                                                                                                 | ≈     | — / —                                                   |
| `session_shutdown`       | — / —  | **`session:close`** observes the attached session after its store closes, including on switch and CLI shutdown. CLI drains the agent first and unloads plugins afterward; `api.onDispose()` is plugin lifetime cleanup. These separate lifetimes cover teardown without a unified reason-tagged event.                      | ✓     | — / —                                                   |

Plugins can subscribe before agent creation. Neither `session:start` nor `agent:init` is replayed to late subscribers or promises that every host service is ready. Zaly normally retains plugin registrations across session switches, unlike Pi's runtime replacement.

`session:compact-before` exposes editable `messages`, `contextSize` (stored as `preTokens`), optional additive `instructions`, and optional `summary`. The default summarizer keeps its built-in prompt and appends the final output directive after any plugin instructions. `active`, `nodes`, and the default cut's file/bash stats are detached inspection data; `trigger`, `background`, and `signal` describe the attempt. The last edited message whose ID matches the active snapshot sets the cut; if none match, the original planned cut is used. An empty selection or no valid cut skips compaction. File/bash stats are recalculated from the original unmasked range through the final cut. A supplied summary skips the default model call; a veto skips the compact commit. `session:compact` observes the committed node, not failures or vetoes.

## 5. UI/input, model selection, startup and resources

| Pi event                | Pi M/A | Zaly mapping / proposed addition                                                                                                                                                 | Have? | Zaly now M/A |
| ----------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------ |
| `ui_prompt_start`       | — / —  | Add **`ui:prompt-start`**, coalescing nested/overlapping blocking prompts.                                                                                                       | ✗     | —            |
| `ui_prompt_end`         | — / —  | Add **`ui:prompt-end`**, paired with the coalesced outer prompt span.                                                                                                            | ✗     | —            |
| `user_bash`             | M / A  | Add **`input:bash`** for `!` / `!!` interception/backend or result replacement. Synthetic `agent:tool-call` is deliberately not this gate.                                       | ✗     | —            |
| `input`                 | M / A  | Add **`input`** (or `input:before`) before skill/template expansion, with transformed/handled/continue semantics. Internal composer plugins are not exposed through `PluginApi`. | ✗     | —            |
| `model_select`          | — / —  | **`agent:model`**, current/previous model. No exact Pi source field or restore suppression rule.                                                                                 | ✓     | — / —        |
| `thinking_level_select` | — / —  | **`agent:reasoning`**, current/previous effective reasoning in `{ reasoning, prev }`.                                                                                            | ✓     | — / —        |
| `project_trust`         | M / A  | No equivalent early trust gate. Add **`project:trust`** only before project-local plugins/configs run.                                                                           | ✗     | —            |
| `resources_discover`    | M / —  | Add **`resources:discover`** for skill/prompt/theme paths. Individual resource registration is not this lifecycle hook.                                                          | ✗     | —            |
| `mcp_servers_change`    | — / —  | No MCP registry/lifecycle yet; eventually **`mcp:servers`**.                                                                                                                     | ✗     | —            |

For `project_trust`, Pi's control is a required trust decision/ownership of fallback, not an ordinary event abort method. For `input`, `handled` suppresses the fallback agent path. For `user_bash`, a replacement backend/result handles execution. The A label groups these operation gates without pretending they are identical.

## 6. What our event controls actually are today

**Mutable and abortable:**

- `agent:tool-call` — params can be changed/replaced, revalidated, or blocked. Plugin listener errors fail closed.
- `session:switch` — activation target/head can be changed or the operation cancelled.
- `session:compact-before` — change summarizer inputs, supply a summary, or veto the compact commit.

**Mutable, non-abortable:**

- `agent:context` — request preparation.
- `agent:message-end` — same-role finalization of dequeued messages and provider responses, before persistence.
- `agent:tool-result` — unified model-facing result delivery. Host identity/partial-state rules still apply.

**Read-only, non-abortable notifications:**

- **Awaited lifecycle boundaries:** `agent:init`, `agent:start`, `agent:step-start`, `agent:step-end`, `agent:turn-start`, `agent:turn-end`. Awaited/serial does not imply mutable or abortable. `turn-end.continue` is live queue-derived information.
- **Message notifications:** awaited `agent:message-start` for queued/generated messages; detached `agent:message-update` provider snapshots (no stream backpressure, pending observers drained before end).
- **Non-awaited agent notifications:** `agent:status`, `agent:end`.
- `agent:task-start`, `agent:task-update`, `agent:task-end`.
- `agent:cwd`, `agent:model`, `agent:reasoning`, `session`. These are public aliases; core context event names stay `cwd`/`model`/`reasoning`. Public `agent:end` maps to the core Agent's `stop` event.
- `session:node`, `session:navigate`, `session:compact`, `session:start`, `session:close`.

Plugin task inspection/cancellation (`api.tasks.list/get/abort`) is separate from event mutation. Task inspection and task events do not consume model output. Custom `custom:*` events are a separate readonly, non-abortable extension bus, not host lifecycle hooks.

## 7. Recommended next passes

### A. Agent boundary and ownership contracts — implemented / resolved

- [x] Keep the run → turn → step terminology, with a run draining eligible queued work and a turn ending naturally or on a hard exit.
- [x] Rename one-time `agent:start` to `agent:init`; add per-run `agent:start`; retain final `agent:end`. Core method/getter are `init()` / `initialized`.
- [x] Await lifecycle boundaries serially so async step/turn end handlers can queue meaningful follow-ups with `api.agent.send()`.
- [x] Expose a read-only live `turn-end.continue`; no mutable continuation request, context-only extra round, or separate before-end/before-settle event.
- [x] Exclude passive notifications from `queued` and run continuation; retain piggyback delivery.
- [x] Deep-clone request messages and retain one unified mutable `agent:context` hook.
- [x] Keep lifecycle props minimal: no new domain props for init/start, and no speculative run ID or trigger/source contract.

Pi structural entry proposals, prompt-option objects, and a final non-reentrant settled scheduler remain semantic differences, **not an agreed implementation pass**. The simpler queued-message contract is the chosen current design.

### B. Message and session integration

- [x] Message start/end for dequeued inject/append messages and provider responses, detached streaming updates, and mutable same-role final replacement before persistence. Provider end stays inside `#collect`; queued end persists via `#add`. No assistant-only event contract or hook-veto controls.
- [x] Tool-result batches finalize through `#add` after delivery hooks; same-role replacements are both persisted and returned as `StepResult.toolMessage`.
- [x] Per-plugin `agent:attach` after successful activation and agent availability; `session:close` and `api.onDispose()` handle the separate lifetimes.
- [x] Compaction preparation hook: replace inputs or summary, or veto before commit.
- [ ] Compaction failure notifications; richer checkout-before/after data if branch summaries are introduced.
- [ ] Blocking UI prompt spans for "waiting for user" integrations.

### C. Lower-level / subsystem-specific interception

- [ ] Provider headers/payload/response/raw-stream hooks with transport/retry semantics.
- [ ] Input and user-bash interception with clear host operation gates.
- [ ] Trust/resource-discovery hooks only at the correct startup stage.
- [ ] MCP/cache-warming hooks only with their respective subsystems.

Task lifecycle/model-facing interception and awaited agent integration boundaries are now usable. The largest remaining event gaps are **host-level fork hooks and provider interception**. Separate Pi-style settle/entry-proposal/context stages are not current implementation goals.
