---
outline: 2
---

# Building Plugins

This page covers writing plugins and using the plugin API. For installing or
managing existing plugins, see [Using Plugins](../extend/plugins.md).

## Create a local plugin

Place a plugin in `.zaly/plugins/hello.ts` (project) or the user configuration's
`plugins/` directory. Zaly discovers `.ts`, `.js`, `.mts`, and `.mjs` files, as
well as `index` files with those extensions in immediate subdirectories. Use
`.mts` or `.mjs` to explicitly mark a standalone plugin as ESM, so Node doesn't
need to detect its module type. A minimal plugin exports a function:

```ts
import type { PluginApi } from "@zaly/plugin"

export default function plugin(api: PluginApi) {
  api.events.on("agent:start", () => {
    // React to the agent starting a run.
  })
}
```

Use `/reload` after changes to `.ts` or `.mts` plugins and their local TypeScript
helpers. Restart zaly after changing a `.js` or `.mjs` entry or helper: the runtime
may reuse cached JavaScript even when the plugin entry is TypeScript.

Plugins run with zaly’s privileges. Avoid logging secrets or entire conversations.

## Activation and agent lifecycle

Register tools, prompts, widgets, and event handlers in your plugin factory. It
can be async and may run before an agent or interactive UI exists.

Subscribe to `session:ready` in your factory to initialize against the active
session. It fires after plugin loading on startup and reload, and after a
successful session switch or checkout. Read `api.session` in the handler.
Readiness means the session and branch are available, not that the model has
loaded or transcript replay is complete. Startup and reload do not wait for
these handlers; explicit session changes wait for them before returning.

| When | `event.trigger` | `event.action` |
| --- | --- | --- |
| Startup | `startup` | `new` for an empty session, `resume` for a session with history |
| Plugin reload | `reload` | Not set |
| Session switch | `switch` | `new` for an empty session, `resume` for a session with history |
| Branch checkout | `switch` | `checkout` |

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

## Sessions and state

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

## Transcript widgets

Register a renderer with `api.ui.registerWidget()`. Message renderers match
`message.kind`. Untagged system messages use `system` as their lookup key;
untagged messages of other roles are not eligible for an override:

```ts
api.ui.registerWidget({
  type: "message",
  kind: "notice",
  render: ({ message }, { style }) =>
    style.info(typeof message.content === "string" ? message.content : "Notice"),
})
```

A matching renderer replaces the whole message's default presentation.
`message.meta.visible: false` still hides it. Read `props.message` inside render
callbacks to observe pending messages being replaced with their committed values.
The host handles pending/sticky state; renderers do not subscribe to token deltas.

Use `type: "session:custom"` or `type: "session:state"` to render records written
through `api.session.addCustom()` or `api.session.setState()`. These renderers
match the record's `kind` and receive `{ node }`. State records render as
individual timeline entries, not one continually replaced widget per kind.
Unregistered record kinds stay hidden.

Message and session record renderers can match an exact kind, a regular
expression, or a predicate receiving `{ message }` or `{ node }`. Tool
renderers match tool names by exact string or regular expression. Higher
`priority` wins (default `10`); the newest matching registration wins ties.

A tool renderer can override the call preview, the result body, or both. For
example, use a reactive JSON result renderer to inspect tool output:

```ts
import { memo } from "@zaly/tui"
import { code } from "@zaly/tui/widgets/code"

api.ui.registerWidget({
  type: "tool",
  kind: /.*/,
  result: (props) =>
    code({ code: memo(() => JSON.stringify(props.result, null, 2) ?? ""), lang: "json" }),
})
```

When registering your own tool, you can pass `{ call, result }` as the second
argument to `api.tools.register()` to infer renderer props from the tool definition.

Live records and session replay use the same renderers. Replay currently uses
renderers already registered when it starts; late plugin registration does not
retroactively replace history.

## UI slots

Register a widget with `type: "ui"` and choose where it belongs using `kind`:

| Kind | Placement |
| --- | --- |
| `ui:above` | Above the composer panel |
| `footer:above` | Between the composer and status line, inside the panel |
| `footer:below` | Below the status line, inside the panel |
| `ui:below` | Below the panel, outside its background and padding |

Multiple widgets can share a slot. Higher priority renders first, with newer
registrations breaking ties. For example:

```ts
api.ui.registerWidget({
  type: "ui",
  kind: "footer:above",
  render: () => "Working tree review in progress",
})
```

## Dialogs and one-off output

Use `api.ui.input()` to ask for text or `api.ui.confirm()` to ask for a yes/no
answer. Both return `undefined` if dismissed or if there is no terminal dialog
service; a confirmation answered with **No** returns `false`.

Use `api.ui.overlay()` for a custom dialog. Pass a widget factory so Zaly can
create it in the overlay's render scope. The method returns a handle in the
terminal UI and `undefined` in headless mode. Call `close()` to remove the
overlay and unmount its widget. Plugin unload closes any overlays left open.

```ts
import { text } from "@zaly/tui/widgets/text"

const dialog = api.ui.overlay(() => text("Build details"))
// Close programmatically when needed; Escape also closes the dialog.
dialog?.close()
```

Use `api.ui.append()` for one-off transcript output. Awaiting it waits for
insertion, not rendering. Entries use a bubble by default; set `bubble: false`
to omit it. They are not saved, replayed, or sent to the model. For output that
should survive replay, write a custom session record and register its renderer.

```ts
await api.ui.append({ render: () => "Build complete.", bubble: "success" })
```

Use `api.ui.terminal` to set the terminal's window or tab title or request a
notification from the terminal emulator. Both methods are no-ops in headless
mode. Terminal notifications are best-effort; use `api.ui.notify()` for an
in-app notification instead.

```ts
api.ui.terminal.setTitle("zaly · review")
api.ui.terminal.notify("Review complete")
```

Subscribe to `terminal:focus` and `terminal:blur` to react when the terminal
window or tab gains or loses focus. These events are separate from widget
focus. They report changes from the emulator, not the initial focus state,
and never fire in headless mode.

## Search providers

Register a provider with `api.search.register(name, provider)`. A `SearchProvider`
from `@zaly/agent` supplies a `search(request, signal)` method that returns URLs,
optional titles and dates, and snippets. Zaly formats the results, removes duplicate
snippets, and limits excerpt length.

The provider appears in the **Search Backend** picker and can be selected via
`search.provider`. API keys are required by default. List supported environment
variables in `env`; Zaly passes the resolved key as `request.apiKey`. Set
`needApiKey: false` for a keyless provider. Handle provider-specific errors in
`search()`; Zaly doesn't probe providers before selection.

In `auto` mode, plugin providers can receive queries if no built-in has usable
credentials. Zaly unregisters a provider when its plugin unloads. `auto` is reserved.

Check `api.ui.interactive` before opening dialogs in a plugin that also runs
headless. Use `api.log` for messages that don’t require an interactive UI.

<!-- plugin-api:start -->
## api

### api.config

```ts
config: ResolvedConfig
```

Detached snapshot of the current resolved configuration; changes do not affect the host.

### api.log

```ts
log: Logger<LogMeta<{}>>
```

The host logger scoped to this plugin.

### api.exiting

```ts
exiting: boolean
```

Becomes `true` as soon as unloading starts, before cleanup callbacks run.

### api.signal

```ts
signal: AbortSignal
```

Plugin lifetime signal. Aborts after cleanup finishes, not when unloading starts.

### api.onDispose

```ts
onDispose(fn: () => MaybePromise): void
```

Register cleanup before unloading starts. Callbacks are awaited in reverse
registration order, and all are attempted even if one fails.

## api.agent

Inspect and control the agent; check `api.session.ready` before sending messages.

### api.agent.messages

```ts
messages: readonly Message[]
```

The active conversation's model-facing messages, or an empty array before attachment.

### api.agent.model

```ts
model: Model | undefined
set model(model: Model | undefined)
```

The host's active model, if one is selected.

Change the host's active model. The selection is not rolled back on unload.

### api.agent.usage

```ts
usage: TokenUsage
```

Latest-step and cumulative token usage, or empty usage before attachment.

### api.agent.contextSize

```ts
contextSize: number
```

Estimated conversation size in tokens from the most recent response's input and output usage.

### api.agent.cwd

```ts
cwd: string
```

The agent's working directory, falling back to the configured cwd before attachment.

### api.agent.status

```ts
status: AgentStatus | undefined
```

The current agent status, or `undefined` before attachment.

### api.agent.lastStop

```ts
lastStop: AgentStop | undefined
```

The most recent run's stop outcome, if available.

### api.agent.signal

```ts
signal: AbortSignal | undefined
```

Current request cancellation signal, replaced for each request and cleared
when the run ends. Unlike `api.signal`, this is not the plugin lifetime.

### api.agent.reasoning

```ts
reasoning: ReasoningEffort
set reasoning(r: ReasoningEffort)
```

The agent's reasoning effort, or `"off"` before attachment.

Change reasoning effort for the active agent. Throws if no agent is attached.

### api.agent.tools

```ts
tools: AnyTool[]
set tools(tools: AnyTool[])
```

The tools resolved from the host's current selection.

Replace the host's tool selection. The selection is not rolled back on unload.

### api.agent.queued

```ts
queued: number
```

Queued messages that can continue a run; passive batched notifications are excluded.

### api.agent.send

```ts
send(content: Content | MessageInput | MessageInput[], opts?: { mode?: SendMode; run?: boolean }): void
```

Queue content as a user message, or send messages with explicit roles. A
kind-tagged message without a role becomes a system message. Adds plugin
provenance when `meta.source` is absent.

The default `inject` mode delivers before the next model step; `append`
waits for a natural turn end and for injections to drain. Starts or resumes
an idle or paused agent unless `run` is `false`. Requires an attached agent.

### api.agent.notify

```ts
notify(type: string, data: Content | Record<string, unknown>): void
```

Queue tagged metadata to batch into a system message at the next step.
Does not start or continue a run by itself.

### api.agent.stop

```ts
stop(opts?: { abort?: boolean; reason?: string }): void
```

Request a stop. By default, aborts in-flight work; pass `abort: false` to let it finish.

### api.agent.waitIdle

```ts
waitIdle(timeout?: number): Promise<AgentStatus>
```

Wait for the current run to exit or for `timeout` milliseconds to elapse,
then return the current status. Do not await from a hook that the run awaits.

### api.agent.compact

```ts
compact(): Promise<void>
```

Request manual context compaction and wait for it to finish, if an agent is attached.

## api.events

Subscribe to host and custom events, or broadcast a custom event.

### api.events.emit

```ts
emit(name: `custom:${string}`, data?: unknown): Promise<void>
```

Broadcast a transient `custom:` event and await all listeners, including this plugin's.
`data` defaults to `{}` and is shared by reference. Host events cannot be emitted here.

### api.events.on

```ts
on<K extends ApiEventType>(type: K, fn: Listener<K>, opts?: ListenerOpts): this
```

Subscribe to a named event. The callback receives the event and this plugin's API.
Plugin unload or `opts.signal` abort removes the listener without interrupting its callback.

### api.events.onAny

```ts
onAny(fn: Listener<ApiEventType>, opts?: ListenerOpts): this
```

Subscribe to all events, including `custom:` events. Narrow the payload using `event.type`.
Runs after this plugin's named listeners start (or finish for serial hooks).
The same lifetime rules as `on` apply.

### api.events.offAny

```ts
offAny(fn: Listener<ApiEventType>): this
```

Remove a wildcard subscription using the same callback passed to `onAny`.

### api.events.once

```ts
once<K extends ApiEventType>(type: K, fn: Listener<K>, opts?: ListenerOpts): this
```

Subscribe to the next dispatch of a named event. The listener is removed before it runs;
the same lifetime rules as `on` apply.

### api.events.off

```ts
off<K extends ApiEventType>(type: K, fn: Listener<K>): this
```

Remove a named subscription using the original event name and callback.

## api.models

Discover and load models or register a model provider.

### api.models.list

```ts
list(opts?: ModelFilter): Promise<ModelSpec[]>
```

List model specs, optionally filtering by capabilities, context size, or ID.
Set `auth: true` to filter by credential availability using the host's auth manager.

### api.models.load

```ts
load(opts: ModelOpts): Promise<Model>
```

Load a model by ID, optionally overriding its spec fields with an options object.
This does not change the active model. The promise rejects if the ID is unknown.

### api.models.register

```ts
register(provider: ModelProvider): () => void
```

Add or override a provider definition in the host model catalog.
Requires an active plugin. The returned function unregisters it early;
otherwise it is removed when the plugin unloads.

## api.prompts

Register, select, and render system prompts.

### api.prompts.active

```ts
active: string[]
set active(prompts: string[])
```

Prompt names in the order used by default when rendering.

Replace the shared prompt selection. This change is not rolled back on unload.

### api.prompts.render

```ts
render(prompts?: string[]): Promise<Prompt<string>[]>
```

Render the supplied prompt names in order, or use `active` when omitted.
Loaders receive the current working directory, model, and session. Unknown
names and empty results are omitted, and text is trimmed. Returns an empty
array if there is no active model or agent context.

### api.prompts.list

```ts
list(): Prompt[]
```

List built-in and registered definitions, including inactive prompts, without rendering.

### api.prompts.register

```ts
register(def: Prompt): () => void
```

Register a named prompt with literal text or an async loader. Requires an
active plugin. Unless `default` is `false`, append its name to the active
selection if it is not already present.

Unregistering the definition, manually or on unload, leaves the shared selection unchanged.

**Returns:** A function that unregisters the definition early.

## api.search

Register a backend for the host's search tool.

### api.search.register

```ts
register(name: string, backend: SearchProvider): () => void
```

Register a backend selectable by name in `search.provider` configuration.
Requires an active plugin. The returned function unregisters the backend
early; otherwise it is removed when the plugin unloads.

**Throws:** If the name is blank or is the reserved value `auto`.

## api.session

Inspect and navigate the current session. A cached facade follows session changes.

### api.session.id

```ts
id: string
```

The current session's unique ID.

### api.session.dir

```ts
dir: string
```

The session's directory, distinct from its associated workspace.

### api.session.path

```ts
path: string | undefined
```

The session history file path, if assigned.

### api.session.ready

```ts
ready: boolean
```

Whether an active session is available to read or update. This can already
be true during plugin activation on reload. It does not imply the model is
ready or transcript replay is complete. Listen for `session:ready` to
refresh session- or branch-specific state even when this flag stays true.

### api.session.workspace

```ts
workspace: string
```

Directory associated with the session for listing and discovery. This does
not load its configuration or resources, or change the current cwd.

### api.session.head

```ts
head: string | undefined
```

The current branch head's node ID, or `undefined` if the session has no nodes.

### api.session.nodes

```ts
nodes(opts?: SessionNodesOpts): Promise<SessionNode[]>
```

Search migrated nodes newest-first. Scope defaults to the `active`
compaction window; use `branch` for branch history or `full` for all nodes.
An explicit `head` is only supported with `branch`.

### api.session.getState

```ts
getState<T extends object = Record<string, unknown>>(kind: string): T | undefined
```

Read a detached snapshot of branch-relative state, including built-in kinds.
The optional type argument describes the expected shape; it does not validate stored data.

### api.session.setState

```ts
setState(kind: string, data: Record<string, unknown>): Promise<string>
```

Replace branch-relative state for a kind and return the new node ID.
Kinds are shared across plugins; built-in kinds cannot be overwritten.

### api.session.addCustom

```ts
addCustom(entry: CustomEntry): Promise<string>
```

Append a timeline node outside model context and return its ID. Kinds are shared.

### api.session.list

```ts
list(opts?: SessionListOpts): Promise<SessionInfo[]>
```

List metadata only; does not load session histories.

### api.session.new

```ts
new(opts?: { workspace?: string }): Promise<boolean>
```

Create and activate a session. Returns false if the host switch hook cancels.

### api.session.switch

```ts
switch(target: SessionTarget): Promise<boolean>
```

Activate an existing session by path. Returns `false` if the host switch hook cancels.

### api.session.checkout

```ts
checkout(head: string): Promise<boolean>
```

Check out a node through the host's replay path. Returns `false` if the switch hook cancels.

## api.state

Persist plugin-scoped data independently of the session's branch history.

### api.state.get

```ts
get<T extends PluginState = PluginState>(opts?: { scope?: PluginStateScope }): Partial<T>
```

Read a detached snapshot. By default, session values take precedence over
project values, then user values. An explicit scope reads only that scope.
Null values act as absent. Reading session scope requires an attached agent.

### api.state.set

```ts
set<T extends PluginState = PluginState>(value: Partial<T> | ((prev: Partial<T>) => Partial<T>), opts?: { scope?: PluginStateScope }): Promise<void>
```

Persist in the selected scope (`user` by default). Objects merge as patches;
callbacks atomically replace scope-local state. Removing fields reveals
values from lower scopes. Writing session scope requires an attached agent.

## api.tasks

Inspect current agent tasks and request their cancellation.

### api.tasks.list

```ts
list(): readonly Readonly<TaskInfo>[]
```

List detached snapshots of pending, running, and retained completed tasks
without polling or consuming output. Returns an empty array without an agent context.

### api.tasks.get

```ts
get(id: string): Readonly<TaskInfo> | undefined
```

Read a detached snapshot without polling or consuming output. Returns
`undefined` if the task is not in the current registry or there is no agent context.

### api.tasks.abort

```ts
abort(id: string, reason?: string): void
```

Cancel a pending task before it starts, or signal a running task to stop
cooperatively and settle through its normal execution path. Has no effect
on unknown or completed tasks, or when there is no agent context.

**`reason`:** Optional cancellation message; defaults to `aborted by request`.

## api.terminal

Access the terminal API to set the title, request notifications, or check focus.

### api.terminal.setTitle

```ts
setTitle(title: string): void
```

Set the terminal window or tab title. No-op in headless mode.

### api.terminal.notify

```ts
notify(message: string): void
```

Request a desktop notification from the terminal emulator, not an in-app
toast. The emulator may ignore it. No-op in headless mode.

### api.terminal.focused

```ts
focused: boolean
```

Whether the terminal window or tab has focus, independent of widget focus.
Returns `false` in headless mode. With a renderer, focus is assumed until
the terminal reports otherwise. Subscribe to `terminal:focus` and
`terminal:blur` to react to focus reports.

## api.tools

Discover, load, and register tools. Use `agent.tools` to change the selection.

### api.tools.load

```ts
load(tools?: AnyTool[]): Promise<Tool[]>
```

Load the tools named explicitly, or the resolved active tools if omitted.
Explicit names are used as-is; the promise rejects if any is unknown.

### api.tools.list

```ts
list(): AnyTool[]
```

List names of all built-in and registered tools, including inactive tools.

### api.tools.register

```ts
register<Params extends TObject, Result extends ToolReturn>(def: ToolDef<Params, Result>, widget?: NoInfer<Pick<ToolWidget<Tool<Static<Params>, Result>>, "call" | "result">>): () => void
```

Register a tool definition with a TypeBox parameter schema. Requires an
active plugin. The tool contributes to the default set unless `default`
is `false`; registration does not change the active selection.

**`def`:** The tool definition, including its parameter schema and implementation.

**`widget`:** Optional terminal rendering overrides for the tool's call preview,
result body, or bubble style. Renderer props are inferred from the tool definition.

**Returns:** A function that unregisters the tool and any associated widget early.
Both are removed automatically when the plugin unloads.

## api.ui

Interact with the host UI and register UI extensions.

### api.ui.interactive

```ts
interactive: boolean
```

Whether the host has a terminal renderer. Check before opening a picker or prompt.

### api.ui.themes

```ts
themes: ThemesApi
```

Access the theme catalog to list, load, or register themes.

### api.ui.terminal

```ts
terminal: TerminalApi
```

Set the terminal title or request a notification from the terminal emulator.

### api.ui.theme

```ts
theme: Theme
set theme(theme: Theme)
```

The current shared UI theme.

Apply a shared UI theme. Requires an active plugin and is not rolled back on unload.

### api.ui.pick

```ts
pick<T extends Option = Option>(opts: PickOpts<T>): Promise<T | undefined>
```

Open a picker and return the selected option, or `undefined` if dismissed.

### api.ui.input

```ts
input(opts: string | InputProps): Promise<string | undefined>
```

Prompt for text. Returns `undefined` if dismissed or there is no dialog service.

### api.ui.confirm

```ts
confirm(opts: string | ConfirmProps): Promise<boolean | undefined>
```

Return `true` for yes, `false` for no, or `undefined` if dismissed or unavailable.

### api.ui.overlay

```ts
overlay<T extends WidgetFactory>(w: T, opts?: Partial<OverlayState>): Overlay<[NodeOf<T>]> | undefined
```

Open a widget in a dialog overlay. Call `close()` on the returned overlay
to remove it and unmount the widget. Open overlays also close on plugin
unload. Returns `undefined` without a terminal dialog service.

### api.ui.append

```ts
append(widget: StreamWidget): Promise<void>
```

Append a one-off widget to the transcript, wrapped in a bubble by default.
Set `bubble` to a custom style or to `false` to omit the wrapper.
The entry is not saved to the session, replayed, or sent to the model.
Resolves once the widget is appended, without waiting for it to render.
Without a terminal renderer, this is a no-op.

### api.ui.notify

```ts
notify(msg: string, opts?: NotifProps): Overlay | void
```

Send a notification titled `Plugin <name>` unless a title is supplied.
Returns an overlay when displayed in the UI, or nothing when logged instead.

### api.ui.bind

```ts
bind(binding: KeyBinding): () => void
```

Register a key binding until plugin unload, returning a function to remove
it early. Requires an active plugin. Without a renderer, returns a no-op.

### api.ui.registerAction

```ts
registerAction<T extends ArgsOpts = ArgsOpts>(action: Action<T>): () => void
```

Register an action until plugin unload. The handler's arguments are inferred
from the action's `args` definition. Requires an active plugin. Without a
renderer, returns a no-op.

**Returns:** A function that unregisters the action early.

### api.ui.registerWidget

```ts
registerWidget(widget: CustomWidgets): () => void
```

## api.ui.themes

### api.ui.themes.load

```ts
load(id: string): Promise<Theme>
```

Resolve a theme by ID, preferring registered themes over configured files
and built-ins. Also accepts a `.json` file path. Does not apply the theme.

### api.ui.themes.list

```ts
list(): Promise<Theme[]>
```

List resolved themes from plugin registrations, configured files, and built-ins, once per ID.

### api.ui.themes.register

```ts
register(theme: CustomTheme): () => void
```

Make a custom theme available by ID without applying it. Requires an active
plugin. The returned function unregisters it early; otherwise it is removed
when the plugin unloads.

## api.ui.terminal

### api.ui.terminal.setTitle

```ts
setTitle(title: string): void
```

Set the terminal window or tab title. No-op in headless mode.

### api.ui.terminal.notify

```ts
notify(message: string): void
```

Request a desktop notification from the terminal emulator, not an in-app
toast. The emulator may ignore it. No-op in headless mode.

### api.ui.terminal.focused

```ts
focused: boolean
```

Whether the terminal window or tab has focus, independent of widget focus.
Returns `false` in headless mode. With a renderer, focus is assumed until
the terminal reports otherwise. Subscribe to `terminal:focus` and
`terminal:blur` to react to focus reports.

## Event reference

Use `ApiEvent<"event:name">` from `@zaly/plugin` for the event's typed payload.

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
| `session:close` | No | No | Awaited after the current session's store closes. Cannot cancel closing. |
| `session:compact` | No | No | Reports the committed compaction node after the active message view is rebuilt. Not awaited. |
| `session:compact-before` | Yes | Yes | Awaited before agent compaction generates or commits a summary. Edit `messages` or `instructions`, supply a `summary`, or abort to skip compaction. |
| `session:node` | No | No | Reports a newly committed node, not historical nodes. Not awaited. |
| `session:ready` | No | No | The active session and branch are available through `api.session`. Fires on startup, plugin reload, and successful session switches or checkouts, after listeners are bound. Does not imply model readiness or completed replay. |
| `session:switch` | No | Yes | Awaited before an explicit session switch or checkout, not initial startup. Inspect read-only session snapshots, or abort to leave the current state intact. |
| `terminal:blur` | No | No | The terminal window or tab lost focus. Not awaited. Not emitted in headless mode. |
| `terminal:focus` | No | No | The terminal window or tab gained focus. Not awaited. Not emitted in headless mode. |
<!-- plugin-api:end -->
