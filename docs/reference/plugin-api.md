---
outline: 2
---

# Plugin API

For examples and setup, see [Building Plugins](../extend/building-plugins.md).
For event names and behavior, see [Plugin Events](./plugin-events.md).

<!-- plugin-api:start -->
## api

### api.config

```ts
config: ResolvedConfig
```

Detached snapshot of the current resolved configuration; changes do not affect the host.

### api.trusted

```ts
trusted: boolean
```

Whether this project is trusted

### api.log

```ts
log: Logger<LogMeta>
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

### api.healthCheck

```ts
healthCheck(check: (logger: Logger) => MaybePromise): void
```

Register a health check to be run by the host's doctor command.

### api.registerMcpServer

```ts
registerMcpServer(name: string, config: McpServerConfig): () => void
```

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

### api.ui.state

```ts
state: Readonly<AppState>
```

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

### api.ui.view

```ts
view: StreamView & { name: string }
set view(value: string | (StreamView & { name: string }))
```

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

### api.ui.execAction

```ts
execAction(action: string, args?: Record<string, unknown>): boolean
```

Execute an action by ID, using the current focus as its target.
Returns whether a handler was found, not the handler's result or completion.
Requires an active plugin; returns false without a terminal renderer.

### api.ui.notify

```ts
notify(msg: TextContent, opts?: NotifProps): NotifHandle | void
```

Send a notification titled `Plugin <name>` unless a title is supplied.
Returns a closable notification handle in the UI, or nothing when logged instead.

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

## api.vim

### api.vim.opt

```ts
opt: VimOptionValues
```

### api.vim.mode

```ts
mode: VimMode | undefined
```

### api.vim.operator

```ts
operator: Readonly<{ keys: string; desc?: string }> | undefined
```

### api.vim.getRegister

```ts
getRegister(name?: string): Promise<Readonly<VimRegister> | undefined>
```

Read a register, consulting the clipboard provider for +.

### api.vim.maps

```ts
maps: readonly VimMap[]
```

### api.vim.map

```ts
map(keys: string, mapping: VimMapping, opts?: VimMapOptions): () => void
```

### api.vim.focus

```ts
focus: BufferView | undefined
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
<!-- plugin-api:end -->
