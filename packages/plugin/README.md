# @zaly/plugin

Plugin-facing API and loader helpers for zaly.

`@zaly/plugin` provides the runtime API surface exposed to plugins and helpers to
load/dispose plugin modules.

> [!WARNING]
> Alpha package. The plugin API is not frozen.

## Install

```sh
bun add @zaly/plugin
```

Most users should install [`@zaly/cli`](../cli) instead.

## What it provides

- **Plugin loader** — load plugin modules and dispose registered cleanups.
- **Plugin API** — typed access to agent actions, model helpers, prompts, tools,
  UI helpers, events, and cleanup registration.
- **Host boundary** — a small interface between user plugins and the zaly app.

## Minimal shape

```ts
import type { PluginApi } from "@zaly/plugin"

export default function plugin(zaly: PluginApi) {
  zaly.events.on("agent:start", () => {
    // plugin logic
  })
}
```

Exact plugin capabilities may change during alpha.

## Session API

`api.session` always resolves the current session, even when the facade is cached.
Identity getters expose `id`, `path`, `dir`, `head`, and `workspace`. The workspace
is an association for listing/discovery, not a request to load its config/resources
or change cwd.

Use `nodes({ scope, filter, limit })` for newest-first migrated nodes; scope defaults
to `active`, with `branch` and `full` available explicitly. `getState(kind)` and
`setState(kind, data)` access branch-relative checkpointed state. Kinds are shared,
not automatically plugin-namespaced; built-in kinds exported as `BUILTIN_STATE`
may be read but cannot be overwritten through the plugin facade. `addCustom()`
appends user-only timeline data and permits any kind. This is separate from
`api.state`, whose user/project/session-scoped storage does not rewind on checkout.

`list()` returns `SessionInfo` metadata without loading histories. `new({ workspace })`,
`switch(target)`, and `checkout(nodeId)` use host-controlled, cancellable activation
and replay, returning `false` on cancellation. A switch target requires `path` and
optionally supplies `id`, `dir`, and `workspace`; complete list results work directly.
Mutations/navigation are rejected during disposal; inspection remains available to
cleanup callbacks until disposal completes.

## Agent lifecycle

`agent:attach` fires once for a plugin when its factory has completed and an agent
is available, including when a plugin loads against an existing agent on reload.
Register during activation. This notification does not imply the model is loaded,
the agent has initialized, or other plugins have finished loading.

`agent:init` is one-time Agent initialization (formerly `agent:start`). The core
method/getter are `init()` / `initialized`. `agent:start` now fires once per run;
`agent:end` remains the final run notification. Events are not replayed for late
subscribers.

A run drains queued work across turns. A turn performs steps until a natural stop
or hard exit; a step is one provider request plus its response/tool processing.
Initialization, run start, and turn/step start/end await handlers in order, so async
end handlers can use `api.agent.send()` before the next continuation decision.
Do not wait for that same run to become idle from one of its awaited handlers.

`agent:turn-end.continue` is a read-only live getter, not a continuation request.
It reflects whether a natural turn will continue with queued work; it changes when
handlers send messages or stop the run. `api.agent.queued` counts inject/append
messages, excluding passive `notify()` items that piggyback on other work. Queued
messages cannot automatically override pauses, aborts, errors, or stop-policy exits.
The final `agent:end` event remains observational, not an awaited continuation hook.
Request context messages are deep-cloned; modifying them in `agent:context` does
not rewrite existing persisted messages.

### Messages

`agent:message-start` and `agent:message-end` cover dequeued inject/append messages,
provider-generated assistant responses, and completed tool-result batches. Queued messages, including kind-tagged
custom messages, emit start/end when processed, not when merely enqueued. Their
start payload is complete; generated assistant messages start with empty content.
Historical messages are not replayed through these hooks. Tool-result batches emit
start/end after `agent:tool-result` delivery hooks and before persistence; `StepResult.toolMessage`
contains the final replacement.

`agent:message-update` carries detached assembled provider-response snapshots, with
a separate copy for each plugin. Updates do not apply stream backpressure, but
async handlers finish before end. Existing `AgentOptions.onUpdate` callbacks still
run. Updates cover text/reasoning deltas and completed tool calls, not partial
tool-call argument deltas or finish-only metadata. Complete queued messages have
no update events; empty generated responses have start/end only.

`agent:message-end` is awaited and mutable. Modify `event.message` in place or
replace it while preserving its role. Queued messages need only their role's normal
message fields; provider responses must retain their required assistant metadata.
Later handlers see earlier changes. Queued-message and tool-result replacements are persisted;
provider-response finalization runs inside collection, before tool-call hooks,
usage accounting, overflow checks, and persistence if accepted. This is not a
post-commit notification; use `session:node` to observe persistence. Failed or
cancelled streams have no successful end event. Start/update are read-only and
non-abortable; end is mutable but non-abortable. Request signals stop stale hook
dispatch during collection; queued-message processing precedes collection and has
no request signal. CLI raw-stream previews remain separate from final-message
transformation.

## Tasks and tool results

`api.tasks.list()` includes active and retained completed tasks; `get(id)` returns
one snapshot or `undefined`. Both return detached snapshots without consuming
output, invoking polling producers, or changing result freshness. Completed tasks
remain available until the registry/session is reset. `abort(id, reason?)` requests
cooperative cancellation; queued tasks can be cancelled before execution. Registry
mutation methods such as `done`, `remove`, and `reset` are not exposed.

`agent:task-start`, `agent:task-update`, and `agent:task-end` are read-only, non-abortable
notifications carrying `{ task }`. Start follows validation and preflight; update
reports canonical non-final snapshots, including renderer-only metadata; done
reports the canonical final result whether execution finished within the grace
window or in the background. Queued cancellation settles without a start event.
Blocked/invalid calls and initial preflight failures have no execution lifecycle.
Notifications do not delay execution; use `api.tasks.abort()` for cancellation.
Each plugin receives its own detached task event snapshot.

`agent:tool-call` is an awaited, mutable, abortable hook over validated/defaulted params
before the assistant call is persisted. Changed params are revalidated and stored;
blocking a call produces an error response without executing it.

`agent:tool-result` is the awaited, mutable, non-abortable model-delivery hook. It covers
initial responses, explicit polling, and background completion system messages.
`event.call` identifies the original tool and its stable `taskId`; for a forwarded
poll, `event.requester` identifies the `task_poll` call. Each delivery passes the
hook once. `event.result.partial` describes the originating task's result, while
the persisted polling response keeps the polling call's own identity and lifecycle.
Changes affect only model-facing delivery, not canonical live/final snapshots or
the pre-hook freshness baseline. Renderer-only updates and API inspection do not
invoke it. Synthetic calls remain outside `agent:tool-call`.

## Custom messages

`api.agent.send()` accepts ordinary messages/content or a kind-tagged system-message
shorthand:

```ts
api.agent.send({
  kind: "build-report",
  content: "Build completed: 42 tests passed.",
  meta: { data: { passed: 42, failed: 0 } },
})
```

Only this plugin-facing boundary permits an omitted role. It defaults to `"system"`
before delegating to the agent; internal messages and stored session messages always
have a role. Arrays can mix shorthand and ordinary messages, and explicit roles are
preserved. `kind` remains top-level; metadata stays auxiliary and plugin provenance
is added when absent. A kind does not by itself make a system message visible or
register a renderer. These messages still participate in model context.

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
assignments such as `api.tools.active = …`, `api.prompts.active = …`,
`api.model.active = …`, and `api.ui.theme = …` are not automatically rolled back on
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

Contributor note: the typed `events` table in `src/api/events.ts` defines source
names, optional payload transformations, and `mutable` / `abortable` flags.
Events are forwarded through one wildcard subscription per source, with an
explicit allowlist. Serial source emission awaits internal typed listeners before
forwarding to plugins. Within each plugin, typed listeners run before wildcard
listeners, preserving registration order within each bucket. Parallel emission
does not wait for internal asynchronous work before invoking plugin listeners.
Listener payload types and runtime behavior are derived from that table.
Abortable definitions may also set `desc` (defaults to the public event name) and
`notify` (a log level, default `"warn"`, or `false` to suppress the notification).

`session:switch` is an awaited, serial, cancellable hook for explicit session
switches and branch checkouts, before session, model, reasoning, or branch-head
changes. It does not fire during initial startup or delay initial replay. It provides the proposed `session`, the `prev`
session, an optional checkout `head`, and `abort(reason?: string)` / `signal`. Cancellation
leaves the current state and CLI replay untouched. The subsequent `session` event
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

`session:node`, `session:navigate`, `session:compact`, `session:start`, and
`session:resume` forward notifications from the current Session. Their subscriptions
follow successful activation: the old source is detached and the new source is
attached before plugin `session` listeners run. Same-session checkout retains the
attachment without duplicating listeners; cancelled switches do not rebind.
Session-local cwd/model/reasoning events are not forwarded separately from the
existing context notifications.

These are live notifications, not a replay of startup or history. `session:navigate`
reports a completed checkout with its head and model-message projection. A checkout
on another session before activation is not observed; use the context `session`
notification to observe the completed activation itself.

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

## Shared host modules

Plugins receive the host's instances of `@zaly/plugin`, `@zaly/agent`, `@zaly/ai`,
`@zaly/config`, `@zaly/shared`, `@zaly/tui`, and `typebox`, including their public
subpaths. These modules load lazily and retain their identity across plugin reloads;
plugin-local copies do not override them. Other `@zaly/*` packages, including
`@zaly/cli`, are not exposed. Use `PluginApi` for host interactions.

TypeBox is supplied by the host through the package's peer dependency. Plugins
must target that supported range: importing a different plugin-local major version
still returns the host's version. Other third-party dependencies resolve normally
from the plugin.

Host modules must support synchronous native loading (no top-level await in their
dependency graphs). Packed-install tests check every public runtime entry point
under Node and Bun, including an isolated installation.

## License

MIT © Folke Lemaitre
