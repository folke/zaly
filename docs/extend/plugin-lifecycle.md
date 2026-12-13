# Lifecycle & events

## Activation and agent lifecycle

Register tools, prompts, widgets, and event handlers in your plugin factory. It
can be async and may run before an agent or interactive UI exists.

Subscribe to `session:ready` in your factory to initialize against the active
session. It fires after plugin loading on startup and reload, and after a
successful session switch or checkout. Read `api.session` in the handler.
Readiness means the session and branch are available, not that the model has
loaded or transcript replay is complete. Startup and reload do not wait for
these handlers; explicit session changes wait for them before returning.

| When            | `event.trigger` | `event.action`                                                  |
| --------------- | --------------- | --------------------------------------------------------------- |
| Startup         | `startup`       | `new` for an empty session, `resume` for a session with history |
| Plugin reload   | `reload`        | Not set                                                         |
| Session switch  | `switch`        | `new` for an empty session, `resume` for a session with history |
| Branch checkout | `switch`        | `checkout`                                                      |

```ts
import type { PluginApi } from "@zaly/plugin"

export default function plugin(api: PluginApi) {
  api.events.on("session:ready", () => {
    api.log.info(`Active session: ${api.session.id}`)
  })
}
```

Use `agent:start` for awaited work at the start of every run and `agent:end`
to observe a completed run. Register listeners before the events you need;
zaly does not replay them for late subscribers.

A run drains queued work across turns. A turn performs steps until it finishes
naturally or is interrupted. A step is one model request and its response and
tool processing. Run start and turn/step boundaries await their
handlers. Don’t wait for the current run to become idle from one of those
handlers. `agent:end` does not wait for handlers or extend the run.

In an `agent:turn-end` handler, read `event.continue` to see whether another turn
is currently expected. It’s read-only, and its value can change if the handler
queues a message or stops the run:

```ts
api.events.on("agent:turn-end", (event) => {
  api.log.info(`Another turn expected: ${event.continue}`)
})
```

To request follow-up work, call `api.agent.send()`. To check how many messages
are waiting, use `api.agent.queued`. That count excludes passive notifications
sent through `api.agent.notify()`. Queued messages do not override pauses,
abort requests, errors, or stop policies.

Changes to messages in `agent:context` affect the request, not stored history.

### Messages

`agent:message-start` and `agent:message-end` cover dequeued inject/append messages,
provider-generated assistant responses, and completed tool-result batches. Queued messages, including kind-tagged
custom messages, emit start/end when processed, not when merely enqueued. Their
start payload is complete; generated assistant messages start with empty content.
Historical messages are not replayed through these hooks. For tool-result batches,
start/end run after `agent:tool-result` and before persistence.

`agent:message-update` carries detached assembled provider-response snapshots, with
a separate copy for each plugin. Updates do not apply stream backpressure, but
async handlers finish before `agent:message-end`. Updates cover text/reasoning
deltas and completed tool calls, not partial
tool-call argument deltas or finish-only metadata. Complete queued messages have
no update events; empty generated responses have start/end only.

`agent:message-end` is awaited and mutable. Modify `event.message` in place or
replace it while preserving its role. Queued messages need only their role's normal
message fields; provider responses must retain their required assistant metadata.
Later handlers see earlier changes. Queued-message and tool-result replacements are persisted;
provider responses are finalized before tool-call hooks,
usage accounting, overflow checks, and persistence if accepted. This is not a
post-commit notification; use `session:node` to observe persistence. Failed or
cancelled streams have no successful end event. Start/update are read-only and
non-abortable; end is mutable but non-abortable. Request signals stop stale hook
dispatch during collection; queued-message processing precedes collection and has
no request signal. CLI raw-stream previews remain separate from final-message
transformation.

## Lifetime and ownership

Registrations made through the API belong to the plugin: tools, prompts, model
providers, search backends, themes, actions, key bindings, and event subscriptions
are removed when it unloads. The last live named registration wins; unloading an
older override does not remove a newer one or resurrect an already-unloaded plugin.
Action registrations merge fields from the remaining live layers.

Use `api.onDispose(() => cleanup())` for your own resources. Callbacks run in reverse
registration order, are awaited, and all are attempted even if one fails. Disposal
is idempotent. `api.exiting` becomes true immediately when unloading starts; new
registrations (including subscriptions and cleanup callbacks) are then rejected.
Existing cleanup callbacks can still read state and use the API. `api.signal`
aborts after cleanup finishes, at which point API access is no longer available.
Async registration methods recheck the lifetime after awaiting, so they cannot
leave registrations behind if unloading starts while they are pending.

Changing shared state is also allowed, but is **not** a plugin-owned registration:
assignments such as `api.agent.tools = …`, `api.prompts.active = …`,
`api.agent.model = …`, and `api.ui.theme = …` are not automatically rolled back on
unload. Restoring them could overwrite a later user or plugin choice. Other
side effects, including sent messages and notifications, are not undone either.

## Events and mutable context

`on(type, fn, { signal })`, `once(type, fn, { signal })`, and
`onAny(fn, { signal })` accept an optional subscription signal. Either that signal
or the plugin lifetime signal removes the subscription; omitting it keeps the
usual plugin-owned lifetime. This does not cancel an already-running callback.

`agent:context` is an awaited, serial hook. You can mutate arrays in place or replace
`event.prompt`, `event.tools`, and `event.messages`; later listeners and the model
request see the final values. Event `type` and cancellation controls are read-only
metadata, not mutable context fields. Other notification payload properties are
shallow-readonly: property writes are rejected, but referenced objects are not
recursively frozen.

`session:switch` is an awaited, serial, cancellable hook for explicit session
switches and branch checkouts, before session, model, reasoning, or branch-head
changes. It does not fire during initial startup. `session` and `prev` are
read-only snapshots with `id`, `dir`, `path`, `workspace`, and `head`; they are not
live session handles. The event’s top-level `head` is the requested checkout point.
Use `abort(reason?: string)` to veto the request. Cancellation
leaves the current state and CLI replay untouched. The subsequent `session:ready` event
is a post-change notification and cannot cancel the completed transition.
Other notifications such as `agent:model`, `agent:cwd`, `agent:reasoning`, and
`agent:status` report changes that already happened; `agent:reasoning` carries
`{ reasoning, prev }`. Do not rely on asynchronous listeners delaying those operations.
Wildcard listeners receive the same mutation and cancellation capabilities as
listeners for a specific event. Cancellation requires the emitting caller to await
the hook and honor its result; it is not an implicit rollback mechanism.

The first effective explicit plugin abort notifies the user, for example:

```text
Switch session aborted by hello:
Unsaved edits are pending.
```

The reason is optional; without one, only the first sentence is shown. Repeated
aborts and inherited host cancellation do not generate duplicate or misleading
notifications. String reasons are preserved when forwarding cancellation to the
host emitter; the core emitter still accepts arbitrary reason values.

### Current-session notifications

`session:node`, `session:compact`, and `session:close` report
activity from the current session. To observe a newly written start marker,
subscribe to `session:node` and filter for `node.type === "session-start"`.
`session:close` observes an already-closed store; do not write session state from
this handler.

**Subscribe to session events once in your plugin factory.** Zaly forwards them from
the active session for the lifetime of the plugin. Use `session:ready`
to refresh session- or branch-specific state, not to register more listeners.
Subscribing with a new callback in each `session:ready` handler can register the
same logic multiple times. On a successful switch, zaly rebinds the event source
before `session:ready` runs. Checkout within the same session keeps the existing
binding, and a cancelled switch leaves it untouched.

Session-local cwd/model/reasoning events are not forwarded separately from the
existing context notifications.

These are live notifications, not a replay of startup or history. To react to
a completed checkout, listen for `session:ready` and check `event.action ===
"checkout"`. Read `api.session.head` for the selected head.

## Custom events

Plugins can broadcast transient notifications on a shared in-process bus. Both
emission and subscription use the same `custom:`-prefixed name; plugins cannot
emit host events.

```ts
api.events.on("custom:build:finished", (event) => {
  // event.data is unknown; validate it according to your shared contract.
})

await api.events.emit("custom:build:finished", { passed: 42 })
```

Payloads are wrapped as `{ type, data }`, so arbitrary data cannot overwrite event
metadata. `data` defaults to `{}`; it is passed by reference, not cloned. The
envelope is shallow-readonly and has no cancellation controls. Names are shared,
not automatically plugin-namespaced; use a descriptive prefix to avoid collisions.

`emit()` awaits all listeners, including the emitting plugin's own subscriptions.
Listener errors are logged by the receiving plugin without blocking other
listeners. `onAny()`, `once()`, `off()`, and automatic unload cleanup work as for
host events. There is no replay or persistence. Emitting requires an active
plugin and is rejected during disposal. Avoid recursive awaited emission cycles.

## Customizing compaction

`session:compact-before` is an awaited hook. Add `instructions` to the built-in
summarizer prompt, replace its input `messages`, supply a `summary` to skip model
generation, or abort to skip the attempt.

```ts
api.events.on("session:compact-before", (event) => {
  event.instructions = "Preserve unresolved decisions and their file paths."
})
```

The last input message whose ID matches the active snapshot sets the cut. Inputs
with only synthetic messages keep the default cut; an empty selection skips
compaction. `session:compact` observes the committed node.
