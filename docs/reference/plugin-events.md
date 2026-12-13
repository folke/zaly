# Plugin Events

See [Lifecycle & events](../extend/plugin-lifecycle.md) for when to subscribe and how hooks differ from notifications.

<!-- plugin-events:start -->
Use `ApiEvent<"event:name">` from `@zaly/plugin` for the event's typed payload.

## agent

| Event | Mutable | Abortable | Description |
| --- | --- | --- | --- |
| `agent:context` | Yes | No | Awaited before the model request. Mutate or replace `prompt`, `tools`, or `messages` for this request; stored messages are unaffected. |
| `agent:cwd` | No | No | Reports the new and previous working directories. Not awaited. |
| `agent:end` | No | No | Reports the stop kind, usage, and final status after a run ends. Not awaited and cannot extend the run. |
| `agent:message-end` | Yes | No | Awaited before queued messages and tool-result batches are persisted. For a successful provider response, runs before tool-call hooks and any persistence. Edit or replace `message`, preserving its role and required metadata. Not abortable. |
| `agent:message-start` | No | No | Awaited before processing a queued message, tool-result batch, or provider response. Carries a detached snapshot; provider responses start empty. |
| `agent:message-update` | No | No | Detached assembled response snapshots during streaming. Listeners do not hold up the stream, but finish before successful message finalization. |
| `agent:model` | No | No | Reports the new and previous model after the agent context changes. Not awaited. |
| `agent:reasoning` | No | No | Reports changes to effective reasoning effort, including on model switches. Not awaited. |
| `agent:start` | No | No | Awaited once per run after initialization and before the first turn. |
| `agent:status` | No | No | Reports the new agent status after a transition. Not awaited. |
| `agent:step-end` | No | No | Awaited after a step returns its outcome, before the turn decides what to do next. |
| `agent:step-start` | No | No | Awaited before the turn attempts a step (one model request and any tool processing). |
| `agent:task-end` | No | No | Detached final task snapshot on settlement, including queued cancellation without a start event. Not awaited. |
| `agent:task-start` | No | No | Detached task snapshot when execution starts after validation and preflight. Not awaited. |
| `agent:task-update` | No | No | Detached non-final task snapshot on progress, including renderer-only updates. Not awaited. |
| `agent:tool-call` | Yes | Yes | Awaited before a validated tool call is persisted. Changed `params` are revalidated; aborting or throwing blocks execution. |
| `agent:tool-result` | Yes | No | Awaited before each model-facing result delivery, including polls and background completions. Changes to `result` affect only delivery; the original `partial` flag is preserved. Not abortable. |
| `agent:turn-end` | No | No | Awaited after a turn finishes, before the run decides whether to continue. `continue` is a live read-only prediction, not a way to request continuation. |
| `agent:turn-start` | No | No | Awaited at the start of each turn, before it attempts any steps. |

## session

| Event | Mutable | Abortable | Description |
| --- | --- | --- | --- |
| `session:close` | No | No | Awaited after the current session's store closes. Cannot cancel closing. |
| `session:compact` | No | No | Reports the committed compaction node after the active message view is rebuilt. Not awaited. |
| `session:compact-before` | Yes | Yes | Awaited before agent compaction generates or commits a summary. Edit `messages` or `instructions`, supply a `summary`, or abort to skip compaction. |
| `session:node` | No | No | Reports a newly committed node, not historical nodes. Not awaited. |
| `session:ready` | No | No | The active session and branch are available through `api.session`. Fires on startup, plugin reload, and successful session switches or checkouts, after listeners are bound. Does not imply model readiness or completed replay. |
| `session:switch` | No | Yes | Awaited before an explicit session switch or checkout, not initial startup. Inspect read-only session snapshots, or abort to leave the current state intact. |

## terminal

| Event | Mutable | Abortable | Description |
| --- | --- | --- | --- |
| `terminal:blur` | No | No | The terminal window or tab lost focus. Not awaited. Not emitted in headless mode. |
| `terminal:focus` | No | No | The terminal window or tab gained focus. Not awaited. Not emitted in headless mode. |
<!-- plugin-events:end -->
