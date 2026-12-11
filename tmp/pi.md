# Pi extension API — inventory and zaly gap checklist

Reference: [Pi extensions guide](https://github.com/earendil-works/pi/blob/5813344b713453a04fcd4e0285b49a6232b83a47/packages/coding-agent/docs/extensions.md), inspected **2026-12-03** at `5813344b713453a04fcd4e0285b49a6232b83a47`.

Zaly comparison refreshed **2026-12-09** through `06ab3e16` (`feat(agent): expose a cancellable compaction preparation hook`), against [`packages/plugin/src/api`](../packages/plugin/src/api). The Pi inventory remains pinned to the guide revision above; this update does not claim to track subsequent Pi changes.

**Newer event audit:** [Pi → zaly event/control matrix](./pi-events.md) covers all 41 events in the current guide, re-read in full on **2026-12-08** and pinned to `4d1a0f0fa4e9ecec85faea66b16ece3cda8914f9`. Use it for current event ordering, control semantics, and proposed mappings; the broader API inventory below retains its original Pi reference.

## How to read this

- [x] A comparable capability is already exposed through zaly's plugin API. Names and detailed semantics can differ; explicitly chosen alternatives count as covered, with differences retained as caveats rather than open implementation work.
- [ ] Missing, or only partially supported; partial equivalents are identified explicitly.

Unchecked does **not** mean we should implement it. This is an inventory for choosing useful integration capabilities, not a feature-parity commitment. Importable low-level zaly modules are not counted as a complete host integration API: being able to build a widget does not mean a plugin can mount it, for example.

## 1. How Pi divides the API

Pi is mostly flat on `pi.*`, but it is **not all on one object**:

```text
export default function extension(pi: ExtensionAPI) {
  pi.on("event", (event, ctx: ExtensionContext) => ...)
  pi.registerCommand("name", { handler(args, ctx: ExtensionCommandContext) { ... } })
  pi.registerTool({ execute(id, args, signal, onUpdate, ctx: ExtensionToolContext) { ... } })
}
```

- **`pi: ExtensionAPI`** — registration, subscriptions, messages, persistence, execution, providers, MCP, settings, and extension-to-extension events.
- **`ctx: ExtensionContext`** — current session/model/run state, UI, abort signal, compaction, shutdown, and prompt inspection.
- **`ctx.ui`** — dialogs, editor manipulation, status/footer/widgets, custom TUI/overlays, themes, and rendering controls.
- **`ExtensionCommandContext`** — adds idle waiting, session replacement/fork/tree operations, reload, and structured prompt inspection. These methods are command-only to avoid event/tool deadlocks.
- **`ReplacedSessionContext`** — fresh context passed to session replacement callbacks; adds session-bound async send helpers.
- **`ExtensionToolContext`** — adds tool discovery and nested execution through `ctx.tools` / `ctx.executeTool()`.
- **Imported packages** — AI/provider helpers, session manager, built-in tool factories, TUI components, schemas, and utility functions.

Zaly instead groups capabilities on `api.agent`, `api.models`, `api.tools`, `api.prompts`, `api.search`, `api.tasks`, `api.session`, `api.state`, `api.ui`, `api.events`, and `api.log`, with a detached `api.config` snapshot and lifecycle helpers on `api` itself. We can retain that structure while borrowing useful capabilities.

### Delivered since the original inventory

- [x] `api.agent.reasoning` getter/setter.
- [x] `api.agent.queued` counts inject/append messages that can continue a run. Passive notifications are excluded; they piggyback on an otherwise-required step and never cause a new turn alone.
- [x] Three-level run → turn → step lifecycle. One-time initialization is `agent:init` (`init()` / `initialized` in core); `agent:start` fires per run and `agent:end` remains the final notification. Init/start and turn/step start/end await handlers serially; async end handlers can send follow-ups before the host rechecks work. `turn-end.continue` is read-only live information, not a mutable continuation request.
- [x] Request context messages are deep-cloned, including nested parts/metadata. One unified mutable `agent:context` remains the chosen prompt/tools/messages boundary.
- [x] Generic message start/end for dequeued inject/append messages, provider responses, and tool-result batches, detached streaming updates, and awaited mutable same-role finalization before persistence. Non-abortable plugin events; provider hooks use request cancellation, while queued processing precedes collection. Tool-result batches finalize after `agent:tool-result` and return the final replacement in `StepResult.toolMessage`.
- [x] `api.ui.interactive` reports whether a renderer is present. `api.ui.input(string | InputProps)` and `.confirm(string | ConfirmProps)` use standalone centered dialogs, leaving the composer draft/attachments intact and restoring focus on close. Input supports multiline editing and prefilled `default` text, with an eight-row editor cap; confirm supports `default` selection and custom `yes` / `no` labels. Both accept a `prompt` and Markdown `details`; cancellation returns `undefined`.
- [x] `api.agent.signal` exposes the current core agent cancellation signal (`AbortSignal | undefined`), replaced per model request and cleared when the run finishes. It is distinct from plugin-lifetime `api.signal` and is not one stable signal spanning the whole run.
- [x] Awaited `agent:tool-call` and unified `agent:tool-result` hooks. Call hooks modify validated/defaulted args or block execution before assistant persistence. Result hooks transform all model-facing tool deliveries: initial/final responses, explicit polling, background completion system messages, and packaged synthetic results. Forwarded polls identify the original call and an optional `requester`; they are not intercepted twice.
- [x] `api.tasks.list()` / `.get(id)` return detached, non-consuming task snapshots, including retained completed tasks; `.abort(id, reason?)` requests cancellation, including queued tasks. Registry mutation and consuming polling are not exposed through this facade.
- [x] Read-only, non-abortable `agent:task-start`, `agent:task-update`, and `agent:task-end` notifications report actual execution lifecycle, independently of grace-window/model-delivery timing. Each plugin gets detached task snapshots; queued cancellation can settle without a start event.
- [x] Inferred `ToolReturn` / normalized `ToolResult` contracts replace output schemas. Tools return content or explicit content/JSON/error envelopes with `meta`; mutable `ctx.meta` and `Streamable` were removed. Async tools push cloned replacement snapshots with `ctx.update`, and can register one synchronous `ctx.onPoll` model-delivery producer.
- [x] Host `taskId` is persisted on call/result parts before execution, separately from provider-facing call IDs. Built-in tool views follow canonical live/final snapshots; attached completed tasks lose the background warning/log. Replay without a live task still shows the recorded model response, not a reconstructed canonical completion.
- [x] Kind-tagged model-visible messages, including plugin-only `{ kind, content, meta? }` shorthand normalized to `role: "system"`.
- [x] Shared message metadata: `meta.source`, `meta.visible`, and arbitrary metadata on every role. Plugin sends add provenance when absent and do not mutate caller messages.
- [x] Detached `api.config` and scoped durable `api.state.get()` / `.set()`.
- [x] `api.session` identity, raw migrated node queries, branch state, custom entries, metadata listing, and host-controlled new/switch/checkout.
- [x] Compaction checkpoints preserve branch state before the retained tail without emitting copied state-change records. Node-local versions make migration independent of historical settings.
- [x] `api.ui.themes.list()` enumeration.
- [x] Consolidated prompt registration under `api.prompts.register()`; removed `api.agent.registerPrompt()`.
- [x] Kind-based custom message and session-record renderers through `api.ui.registerWidget()`, including reactive bubble configuration and replay/live delivery.
- [x] Composable footer widgets with live agent/scroll props, configurable left/right groups, separator overrides, and a live-preview footer editor.
- [x] Plugins load before initial transcript replay and also load in headless mode; action/key registrations become no-ops without a renderer.
- [x] Native-first plugin loading with shared host-module hooks and lazy Jiti compatibility/reload paths; `.ts`, `.js`, `.mts`, and `.mjs` entries are discovered.

These do not imply automatic initial-session events, arbitrary mounted surfaces, tool-renderer integration, forks, or generic session metadata editing.

## 2. `pi.*` — registrations and operations

### Events, commands, shortcuts, flags

- [x] `pi.on(event, handler)` — zaly `api.events.on()`, `once()`, `off()`, `onAny()`, `offAny()`. Pi returns a per-registration unsubscribe function; zaly uses listener removal and automatic unload cleanup.
- [x] `pi.registerCommand(name, options)` — basic slash-command registration via `api.ui.registerActions({ id, cmd, desc, args, fn })`.
- [ ] Command-specific `getArgumentCompletions()` — no equivalent plugin argument-completion callback. Zaly action arguments are not the same contract.
- [ ] Duplicate command names with numeric invocation suffixes (`/review:1`, `/review:2`) — zaly intentionally uses overriding registrations instead.
- [ ] `pi.getCommands()` — no plugin command enumeration including source/scope/provenance, prompts, and skills.
- [x] `pi.registerShortcut(shortcut, options)` — `api.ui.bind()` or action `keys`; registration is cleaned up on unload. `bind()` and `registerActions()` return no-op disposers without a renderer.
- [ ] `pi.registerFlag(name, options)` and `pi.getFlag(name)` — no extension-defined CLI flags.
- [x] `pi.events.on()` / `.emit()` — shared inter-plugin bus via `api.events.emit("custom:name", data)` and `.on("custom:name", listener)`. Payloads are wrapped as `{ type, data }`; data is unknown and defaults to `{}`. Awaited, non-abortable, shallow-readonly notifications, with no replay/persistence. Wildcard/once/off and unload cleanup apply; plugins cannot emit host events.
- [x] `pi.getSettings()` — comparable effective configuration inspection through detached `api.config`; mutating the snapshot does not change host configuration. `@zaly/config` is now an explicitly supported shared host module.

### Messages and persistent extension state

- [x] `pi.sendUserMessage(content, options?)` — basic text/content delivery via `api.agent.send()`, including images supported by our content types.
- [ ] Exact Pi delivery modes and composer dispatch — Pi has `steer`, `followUp`, `nextTurn`, `triggerTurn`, and `expandPromptTemplates`. Zaly has `mode: "inject" | "append"` and `run`; these are not one-for-one equivalents, and sends bypass composer expansion.
- [x] `pi.sendMessage()` core capability — `api.agent.send({ kind, content, meta? })` accepts a plugin-only role-less shorthand and normalizes it to a full `role: "system"` message; full messages and mixed message arrays are also accepted. Top-level `kind` survives normalization/storage. Unlike Pi's user-role context projection, the default is intentionally system-role. `api.agent.notify(type, data)` remains a separate model-facing notification facility.
- [x] Custom-message UI contract — `api.ui.registerWidget({ type: "message", kind, ... })` selects a whole-message body renderer before normal role fallback, including system-role messages. The host owns bubble/pending chrome; `bubble` accepts a static style or tracked props resolver. `meta.visible: false` still suppresses UI only, not model context. Unknown system kinds remain invisible; `meta.visible: true` does not force normal role rendering.
- [x] `pi.appendEntry(customType, data?)` storage capability — `api.session.addCustom({ kind, data })` appends durable user-only timeline data. It is never model context, follows the DAG branch, and is readable through `nodes()`. Registered `session:custom` renderers display it live and during replay.
- [x] Direct branch-relative state — `api.session.getState(kind)` / `.setState(kind, data)` avoid plugin-side history reconstruction. Full per-kind replacement, unchanged writes skipped, checkout-aware projection, and pre-tail compaction checkpoints. Kinds are shared; `BUILTIN_STATE` is readable but guarded against writes through the plugin facade.
- [x] External durable plugin state — `api.state.get()` / `.set()` offer user/project/session scopes outside the DAG. Keys are plugin-path scoped; this session scope does not rewind on checkout. Reads cascade session > project > user unless scope is explicit; writes default to user scope. Object writes merge patches, callback writes atomically replace scope-local data, and null is treated as absent by cascading reads.
- [ ] `pi.appendUsage(record)` — session accounting for external/subagent model usage.
- [ ] `pi.setSessionName()` / `pi.getSessionName()` — no plugin session-name API.
- [ ] `pi.setLabel(entryId, label)` — no plugin tree-entry bookmark/label API.

### Tools

- [x] `pi.registerTool(definition)` — `api.tools.register(def)`; tools can also be added after activation.
- [x] Override built-in tools by name — supported; tools resolve the most recent matching registration.
- [x] `pi.getActiveTools()` / `pi.setActiveTools()` — `api.agent.tools` getter/setter.
- [x] Basic `pi.getAllTools()` discovery — `api.tools.list()` gives names; `api.tools.load(names)` resolves tool objects, schemas, and descriptions.
- [ ] Rich `getAllTools()` metadata — Pi also exposes `sourceInfo`, exposure, namespaces, annotations, prompt guidelines, and reachability information.
- [ ] `defaultActive` and automatic activation on registration — no equivalent registration option; zaly registration and active selection are separate.
- [ ] `pi.registerToolRenderer(resolver)` — `CustomWidgets` declares a `type: "tool"` registration shape, but CLI tool rendering does not consume that registry yet. No renderer middleware/resolver contract. CLI retains its internal tool renderer registry; `@zaly/cli` is not a shared plugin module.

### Models, providers, MCP

- [x] `pi.setModel(model)` — comparable selection via `api.agent.model`; `api.models.load()` resolves a model first. Authentication/result semantics differ.
- [x] `pi.getThinkingLevel()` / `pi.setThinkingLevel()` — `api.agent.reasoning` getter/setter, with model-capability resolution, reasoning events, and session persistence.
- [x] Basic `pi.registerProvider()` — `api.models.register(provider)` accepts zaly's own `ModelProvider` abstraction and cleans up on unload.
- [ ] Full Pi provider contract — provider-specific auth UI, native stream implementations, OAuth configuration, and refresh/persistence semantics need separate comparison. Provider `models` may be an async callback; built-in lookups without overrides avoid unrelated callbacks, while full catalog/list queries resolve them. This is a built-in fast path, not fully provider-scoped lazy resolution for every lookup.
- [ ] `pi.unregisterProvider(name)` — zaly automatically unregisters on unload, but exposes no explicit provider removal/disposer through `api.models.register()`.
- [ ] `pi.registerVirtualModel()` / `pi.unregisterVirtualModel()` — first-class selectable routing models, with logical selection versus physical-model usage attribution.
- [ ] `pi.registerMcpServer()` / `pi.unregisterMcpServer()` / `pi.getMcpServers()` — no plugin MCP server lifecycle/registry API.

### Execution and rendering

- [ ] `pi.exec(command, args, options?)` — no host-owned process execution helper on `PluginApi`. Plugins can use Node or shared process utilities directly, but that is a lower-level alternative.
- [x] `pi.registerMessageRenderer(customType, renderer)` — `api.ui.registerWidget({ type: "message", kind, render | widget, ... })`, or the function-factory form with registration metadata. Props are `{ readonly message }`; callbacks can read pending-to-committed updates without subscribing to token deltas.
- [x] `pi.registerEntryRenderer(customType, renderer)` — `type: "session:custom"` and `type: "session:state"` widget registrations match record kinds and receive `{ readonly node }`. Both use host-owned bubbles (neutral by default), optional static/derived `bubble` configuration, and initial replay/live rendering. State renderers produce individual timeline entries, not one latest-state widget.
- [ ] `pi.registerMarkdownTransformer(transformer, options?)` — display-only middleware across messages, thinking, summaries, changelog, and restored/streaming content.

## 3. `ctx.*` — current runtime context

### State, models, and cancellation

- [x] Basic `ctx.hasUI` equivalent — `api.ui.interactive` is a boolean getter based on renderer presence. Plugins load in headless mode too; action/key registration silently does nothing without a renderer, notifications use the host logger, and picker/input UI is unavailable. This does not promise that every UI service is initialized during early activation.
- [ ] `ctx.mode` — no explicit interactive/headless/RPC mode enumeration; `api.ui.interactive` only reports renderer presence.
- [x] `ctx.cwd` — `api.agent.cwd`.
- [ ] `ctx.isProjectTrusted()` — no plugin trust-state query.
- [x] Current-session facade — `api.session` resolves the current session on every call; cached facade objects follow switches.
  - [x] Identity/location — `id`, `dir`, `path`, `workspace`, and `head`; execution cwd remains `api.agent.cwd`. Workspace is a listing/discovery association, not automatic resource/config loading or a cwd change.
  - [x] Entry/branch/leaf queries — `nodes({ scope, filter, limit })` returns actual migrated nodes newest-first. `active` is the compaction window plus checkpoint state, `branch` is full selected-head ancestry across compactions, and `full` is the entire physical DAG. Default scope is `active`; lookup by UUID is a filter with `limit: 1`.
  - [ ] `getSessionName()`, `getHeader()`, `getLabel()` — no matching named/header/label facade. Built-in state can be inspected with `getState(BUILTIN_STATE.settings)` but is not a Pi header object.
  - [ ] `getTree()` — full raw nodes are exposed, not a preassembled tree API.
  - [x] Compaction-aware raw entry views — active `nodes()` includes checkpointed state and actual compact nodes, never synthetic summary-message nodes. Full scope does not duplicate nested checkpoint state.
  - [ ] Pi's full `buildSessionProjection()` contract — `api.agent.messages` exposes the active model conversation, but no separate public projection builder or complete Pi context-entry API.
- [x] `ctx.model` — `api.agent.model`.
- [x] Basic model discovery/loading — `api.models.list(filter)` and `api.models.load(opts)`.
- [x] Nested model calls — a loaded zaly `Model` has `.stream()` and uses resolved provider/auth configuration; stream progress is exposed through its options. Pi's stream object API differs.
- [ ] Provider lookup/auth facade — Pi `getProvider()`, `getProviderAuth()`, provider refresh, and typed image/classifier APIs are not exposed as such through zaly's plugin facade.
- [ ] `ctx.scopedModels` — session-scoped model selection patterns with optional pinned thinking levels.
- [x] `ctx.thinkingLevel` — current effective reasoning is available through `api.agent.reasoning`; plugins can also subscribe to `agent:reasoning` changes.
- [x] Basic `ctx.signal` capability — `api.agent.signal` exposes the current core cancellation signal to plugins. It is `undefined` before/after a run, replaced on each model request, and cleared when the run ends; callers should read it when starting work rather than cache it across requests. This is not a single stable run-lifetime signal. **`api.signal` remains plugin lifetime**, and tool callbacks receive their own execution `ctx.signal`.
- [x] Basic `ctx.isIdle()` — inspect `api.agent.status`; Pi's precise retry/settled definition differs.
- [x] `ctx.abort()` — `api.agent.stop({ abort: true, reason })`.
- [x] `ctx.hasPendingMessages()` capability — `api.agent.queued` is a numeric getter counting eligible messages accepted but not yet added to the conversation: inject messages + messages in append batches. It excludes passive notifications, running tasks, and already-processed messages. Use its truthiness for queued work; notification items only piggyback on another step.
- [ ] `ctx.shutdown()` — no graceful host shutdown request.
- [x] Basic `ctx.getContextUsage()` — `api.agent.contextSize`, `usage`, and the active model's capacity provide the basic information; no single Pi-shaped pressure result.
- [x] `ctx.compact()` — `api.agent.compact()` returns a promise; Pi uses callbacks and supports custom instructions.
- [x] Custom compaction instructions and summaries through `session:compact-before`. `api.agent.compact()` itself still takes no custom instructions.
- [ ] `ctx.getSystemPrompt()` — partial: `api.prompts.render()` renders prompt resources, and `agent:context` supplies the per-request prompt. Neither is a general getter for the current finalized Pi-style system prompt.

### Command-only context (`ExtensionCommandContext`)

- [ ] `ctx.getSystemPromptOptions()` — structured prompt construction inputs: sections, tool guidelines, context files, skills, appended/forced prompt, etc.
- [x] Basic `ctx.waitForIdle()` — `api.agent.waitIdle(timeout?)`; exposed to all zaly plugin callbacks, so reentrancy/deadlock guidance still matters.
- [x] Basic `ctx.newSession(options?)` — `api.session.new({ workspace? })` creates a managed session and requests host activation. Returns `false` on hook cancellation; workspace defaults to the current session association.
- [ ] Pi new-session setup/handoff options — no parent-session option, setup callback, or Pi-style replacement continuation context.
- [ ] `ctx.fork(entryId, options?)` — core `Session.fork(target, { head? })` now copies the selected branch's full ancestry (including pre-compaction history, excluding siblings) into an empty destination store. The destination keeps its own ID and settings defaults. No plugin facade, CLI fork/clone command, or fork-specific hook yet.
- [x] Basic tree checkout — `api.session.checkout(nodeId)` uses the same cancellable host navigation/replay path and validates node identity before changing head.
- [ ] Pi's complete `ctx.navigateTree(targetId, options?)` — no optional abandoned-branch summarization, labeling, or Pi navigation result contract.
- [x] `ctx.switchSession(path, options?)` — `api.session.switch(target)` accepts a required path plus optional `id` / `dir` / `workspace`; complete `SessionInfo` list results work directly. The host owns activation, model/reasoning restoration, replay, and unused-candidate cleanup. Cancellation returns `false`; failures throw.
- [x] Session discovery — `api.session.list(opts)` reuses manager filtering/sorting and returns `SessionInfo[]` metadata without loading histories.
- [ ] `ctx.reload()` — plugin-triggered host/resource reload.
- [ ] `withSession(freshCtx)` / `ReplacedSessionContext` — explicit post-replacement continuation and stale-context protection. Pi tears down/rebinds extensions during replacement; zaly does not promise that same lifecycle.

## 4. `ctx.ui.*` — user interaction and host surfaces

### Dialogs

- [x] `select()` — basic equivalent: `api.ui.pick()` with picker items/options.
- [x] `confirm()` — `api.ui.confirm(string | ConfirmProps)` opens a centered button dialog. Options include `prompt`, Markdown `details`, boolean `default` (defaults to `true`), and custom `yes` / `no` labels. Returns `Promise<boolean | undefined>`: affirmative/negative selection is `true`/`false`; Esc/Ctrl-C or unmount yields `undefined`.
- [x] `input()` — `api.ui.input(string | InputProps)` opens a centered dialog with its own focused input. Options include `prompt`, Markdown `details`, `placeholder`, prefilled `default` text, and `icon`. Returns `Promise<string | undefined>`; an empty submitted string is distinct from cancellation. Requires an initialized interactive host; no headless fallback for input or confirm.
- [x] Basic `editor()` capability through the same `api.ui.input()` — multiline editing, prefill, normal input submission/newline bindings, and an eight-row cursor-aware viewport. No separate editor API is needed. The composer draft and attachments are not borrowed or cleared. Callers remain responsible for keeping prompt/details content reasonably sized; the dialog does not paginate arbitrary details.
- [x] `notify()` — `api.ui.notify(message, options)`, including level/title/timeout options.
- [ ] Dialog timeouts with countdown, `AbortSignal` dismissal, and `blockedKind` (`permission` / `question` / `auth`) — no matching dialog contract.
- [ ] `ui_prompt_start` / `ui_prompt_end` aggregation — no plugin event indicating the host is waiting on a user-facing prompt.

### Persistent widgets and chrome

- [x] Basic keyed footer status — `api.ui.registerWidget({ type: "footer", kind, ... })` supplies a keyed reactive widget instead of a text setter. Visibility and placement follow the user's footer configuration.
- [ ] `setWorkingMessage()` — change busy/working text.
- [ ] `setWorkingVisible()` — show/hide the working row.
- [ ] `setWorkingIndicator()` — custom static/animated frames and interval.
- [ ] `setWidget(key, content, options)` — persistent widgets above/below composer.
- [x] `setFooter(factory)` capability through composition — register one `type: "footer"` component and configure it as the footer's only component. It can own the full footer content while receiving cwd, Git branch, model, reasoning, usage, tasks, busy/loading/status, and scroll props. Smaller widgets and built-in overrides (including `sep`) remain composable alternatives. A separate footer-replacement API is unnecessary; the user controls the composition.
- [ ] `setHeader(factory)` — custom startup header.
- [ ] `setHiddenThinkingLabel()` — collapsed thinking label customization.
- [ ] `setTitle()` — terminal-title control.
- [ ] `onTerminalInput(handler)` — raw input interception/consumption. `api.ui.bind()` is higher-level shortcut registration, not raw input.

### Composer/editor

- [ ] `getEditorText()` / `setEditorText()` — read/write composer draft.
- [ ] `pasteToEditor()` — use normal paste handling, including large-paste collapse.
- [ ] `addAutocompleteProvider()` — stackable completion sources with delegation to the built-in provider.
- [ ] `getEditorComponent()` / `setEditorComponent()` — replace/wrap the editor while preserving host keybindings.
- [ ] `getToolsExpanded()` / `setToolsExpanded()` — control tool-result expansion.

### Custom UI and themes

- [ ] `custom()` — mount an arbitrary component with a typed result and `done()` callback; temporary editor replacement.
- [ ] `custom(..., { overlay: true })` — modal overlays with responsive positioning, focus/visibility handles, and bounds inspection.
- [x] `theme` — current theme via `api.ui.theme`; zaly's theme object is not Pi's formatting object. Import zaly's style helpers for formatting.
- [x] `getTheme(name)` — comparable `api.ui.themes.load(name)`.
- [x] `setTheme(theme)` — assign `api.ui.theme`; load first when selecting by name.
- [x] `getAllThemes()` — `api.ui.themes.list()` returns the host's available themes; native `themeRegistry.keys()` remains available for lower-level registry access.
- [x] Register additional themes — zaly `api.ui.themes.register()`, automatically removed on unload.

## 5. Tool definitions and `ExtensionToolContext`

These are related to the tool API, not extra methods on the top-level `pi` object.

- [x] Typed parameter schemas — zaly `ToolDef.params` / TypeBox, inferred callback types, automatic validation.
- [x] Tool description — `ToolDef.desc`; Pi also has a distinct UI `label`.
- [x] Execute with cwd and cancellation — zaly `call(args, ctx)` receives `cwd` / `signal`.
- [x] Preflight checks for custom tools — zaly `ToolDef.preflight()`; not the same as a global interception hook.
- [x] Per-tool persisted rendering/state metadata — returned `meta` is inferred from the callback, stored with the result, and hidden from the model, analogous to Pi `details`. `ctx.meta` was removed; tools return the data explicitly, including it in early updates where needed.
- [x] Typed tool returns — bare `Content` or `{ content, meta? }`, `{ result: JsonObject, meta? }`, or `{ error: ErrorInfo | AiError, meta? }`. Normalized `ToolResult` always has model-facing content, retains structured `result`, and uses `error` as the success/error discriminant; thrown errors may lack metadata. `ParamsOf`, `ReturnOf`, and `MetaOf` use a type-only `_types` bag, while `ResultOf` derives the normalized type.
- [x] Structured JSON results — `{ result }` becomes JSON content for the model while retaining its inferred structured value. This is separate from hidden `meta`.
- [ ] Pi's `outputSchema` runtime validation / simultaneous `structuredContent` and `content` contract — zaly deliberately removed `ToolDef.result`, `StaticOf`, and output validation. Author envelopes choose content **or** structured result; parameter schemas/coercion/validation remain.
- [ ] `prepareArguments()` — compatibility transformation before schema validation.
- [ ] `promptSnippet` / `promptGuidelines` — tool-specific contributions to structured system-prompt sections. Plugins can register prompts separately in zaly.
- [ ] `renderShell` / `renderCall` / `renderResult` on tool definitions, expansion and keybinding-hint context — no plugin-owned tool-renderer attachment.
- [x] Basic `onUpdate(partialResult)` capability — `ctx.update(update)` publishes non-final replacement snapshots during ordinary async `call()`. Tasks normalizes/clones updates and adds `partial: true`; the final return settles execution with `partial: false`. Metadata-only updates are renderer-only. Updates do not automatically inject model messages, and there is no separate `Streamable` lifecycle to implement.
- [x] Optional model-delivery projection (zaly-specific) — `ctx.onPoll(() => ToolReturn)` registers one synchronous producer, last registration wins, for initial delivery, changed polls, and successful completion. Rendering/listing/freshness checks never consume it; execution errors remain authoritative. Bash uses unread stdout for model deliveries while retaining cumulative bounded live/final previews and the full-log link.
- [ ] `usage` on results and nested-call usage aggregation — not a matching custom-tool API contract.
- [ ] `terminate: true` — tool-batch completion hint to skip the next model request.
- [x] Per-tool concurrency selection — zaly `parallel`; **zaly defaults to sequential**, whereas Pi defaults to parallel (`executionMode: "sequential"` opts out).
- [ ] `ctx.tools` / `ctx.executeTool()` — nested calls through the current agent's validation, permissions, events, parent-call IDs, and usage accounting. Importing standalone `runTool()` is not an equivalent host-aware execution path.
- [ ] Built-in mutation queue (`withFileMutationQueue`) — shared per-file read/modify/write serialization, including canonicalized symlink aliases. A generic lock helper is not the same integration contract.
- [ ] Pi output truncation helpers — `truncateHead`, `truncateTail`, byte/line caps, truncation metadata, and standard rendered notices as a cohesive imported helper surface.
- [ ] Built-in tool backend injection — `createBashTool` / read/write/etc. factories with custom operation backends (e.g. SSH) and Bash spawn hooks. Zaly tools can be replaced, but do not expose the same adapter factories.

### Exposure and loadouts

- [x] Basic lazy activation — register tools, then change `api.agent.tools`; the next tool resolution sees the updated selection.
- [ ] Exposure modes: `direct`, `model-only`, `codemode`, `deferred`, `hidden` — no equivalent declared-versus-callable split.
- [ ] `namespace` (name, aliases, description, instructions).
- [ ] MCP-style annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
- [ ] `prepareLoadout()` — replace descriptions/hide declarations while preserving callability.
- [ ] `reachesTools(input)` — declare nested tool/namespace reachability.
- [ ] Built-in `tool_search` discovery for deferred tools / codemode namespace integration.

## 6. Imported modules and extension lifecycle

- [x] Shared host modules — both systems pin supported imports to the host's runtime instances. Zaly shares `@zaly/plugin`, agent, ai, config, shared, tui, and TypeBox, including public subpaths. Node resolution hooks and Bun runtime/object-module hooks provide native-first loading; Bun capability-probes bare-specifier interception and falls back to Jiti if unsupported. Jiti also uses a lazy virtual-module proxy for compatibility and reloads. Unsupported reserved host packages cannot fall back to plugin-local copies.
- [x] TypeBox helpers — direct `typebox` / public subpath imports; no need to re-export the schema library from the plugin facade.
- [x] Native AI helpers — `@zaly/ai` model/tool utilities. Not necessarily parity with Pi's provider construction APIs or transcript helpers.
- [x] TUI components and syntax highlighting — import `@zaly/tui` and its supported subpaths. Includes the standalone `Prompt` service and `@zaly/tui/widgets/button` (reactive visual button, containing control owns activation). Registered message/session/footer factories can return host-mounted nodes; arbitrary plugin-mounted dialogs/overlays and composer replacement remain separate gaps.
- [x] Async extension activation — async default factory supported.
- [x] Reloadable extension code with stable shared host dependencies — implemented and tested for zaly.
- [x] Owned registrations and custom async cleanup — zaly `api.onDispose()`, `api.exiting`, `api.signal`; different from Pi's session lifecycle events.
- [x] Basic extensions in non-TUI modes — zaly's headless command loads plugins before creating the agent, so providers, tools, and prompts can register without a TUI. Renderer-dependent action/key registration is a no-op. No claim of Pi's full RPC/JSON/UI capability contract.
- [x] Persistent branch-relative extension state — `api.session.getState()` is a direct cached projection. Checkout restores the selected branch's state; compaction stores one original state node per kind before the retained tail and applies retained updates afterward. Plugins do not scan historical ancestry to reconstruct settings.

## 7. Pi events — complete guide inventory

Each item describes **Pi semantics first**, followed by zaly coverage. A matching-looking name is not proof of matching lifecycle behavior.

### Startup and resource discovery

- [ ] `project_trust` — early trust decision (`yes` / `no` / `undecided`, optional persistence), only global/CLI extensions before project-local code loads. No zaly plugin hook; deliberately would sit before project plugin activation.
- [ ] `resources_discover` — contribute skill/prompt/theme paths after session start or on reload. Zaly supports prompt/theme registration, but not resource-path discovery or skill-path registration through this hook.
- [ ] `mcp_servers_change` — registered MCP server list changed; no equivalent.

### Session lifecycle

- [ ] `session_start` — started/loaded/reloaded with a reason. **Partial:** zaly `session:start` reports `action: "new" | "resume" | "checkout"` on first start of the attached session instance. Subsequent checkout emits `session:navigate`; neither start nor readiness is replayed to late subscribers. `agent:attach` separately reports agent availability after a successful plugin factory, including reload against an existing agent. It does not imply agent initialization or model readiness.
- [ ] `session_info_changed` — session display name changed; no equivalent plugin metadata event.
- [x] `session_before_switch` — cancellable new/resume operation. Zaly `session:switch` is a comparable explicit activation gate, with different payloads; target data is already loaded, and initial startup is excluded.
- [ ] `session_before_fork` — cancel fork/clone. Core branch copying exists, but no host-level fork operation or fork-specific plugin hook yet.
- [x] `session_before_compact` — zaly's awaited, mutable, abortable `session:compact-before` can replace the summarizer inputs, supply a custom summary, or veto the attempt. The last matching message ID sets the cut; synthetic-only inputs retain the original planned cut. No Pi-style split-turn preparation, retry intent, or custom usage accounting.
- [x] Basic `session_compact` — `session:compact` reports the committed compact node from the current session. No matching Pi retry/failure metadata contract.
- [ ] `session_compact_failed` — cancellation/failure details and retry intent; not exposed.
- [ ] `session_before_tree` — cancel navigation or customize branch summary/options. **Partial:** zaly `session:switch` includes checkout `head` and can veto, but has no Pi-style branch summary proposal.
- [ ] `session_tree` — completed navigation with old/new leaf and summary entry. **Partial:** `session:navigate` reports completed checkout with head/messages, and context `session` reports activation. No dedicated old/new head/summary contract.
- [x] `session_shutdown` capability — zaly separates session and plugin lifetimes. `session:close` observes the attached session after its store closes on switch or CLI exit; `api.onDispose()` handles plugin unload on reload or exit. No unified reason-tagged event.

### Runs, turns, messages, and tools

- [x] `before_agent_start` capability — covered by awaited `agent:start` for inspecting state/queueing persistent messages and unified mutable `agent:context` for request prompt/tools/messages. **Intentional difference:** no separate run-before hook, Pi prompt-options object, or draft-entry return protocol.
- [x] Basic `agent_start` capability — zaly `agent:start` is awaited once per run; `agent:turn-start` marks its inner multi-step turns. One-time initialization is now `agent:init`. Pi's low-level retry/run boundaries still do not map one-to-one.
- [x] Basic `agent_end` capability — awaited `agent:turn-end` marks inner turns; `agent:end` reports the final run outcome. No Pi run-message payload or identical retry boundary is claimed.
- [x] `agent_before_settle` capability — awaited `agent:turn-end` lets handlers finish async work and use `api.agent.send()` before the host rechecks continuation. The live read-only `continue` getter reports the current decision. **Intentional difference:** queued messages replace Pi's entry/continuation proposals; no mutable/context-only continuation flag or separate settle hook is needed.
- [x] `agent_settled` observation capability — `agent:end`, status, and `waitIdle()` cover final run observation. **Intentional difference:** this is not Pi's deferred/non-reentrant scheduler. Same-run follow-ups use awaited step/turn end handlers; final stop remains observational, not an actionable continuation hook.
- [ ] `ui_prompt_start` — coalesced outer span for waiting on extension UI; not exposed.
- [ ] `ui_prompt_end` — user-prompt span finished; not exposed.
- [x] `turn_start` — one model-response/tool-batch cycle begins. Zaly `agent:step-start` now awaits handlers. Pi calls this a _turn_; zaly calls it a _step_.
- [x] `turn_end` capability — awaited `agent:step-end` marks cycle completion and lets async handlers queue follow-up messages before the host proceeds. **Intentional difference:** read-only/non-abortable payload with continuation through queued work, not Pi draft-entry return values or a mutable continuation override.
- [x] Basic `message_start` capability — awaited `agent:message-start` covers dequeued inject/append messages and tool-result batches with complete payloads (any supported role/kind), plus generated assistant responses with an empty initial payload. Enqueue alone and history replay do not emit it.
- [x] Basic `message_update` capability — `agent:message-update` forwards detached assembled assistant snapshots through `#streamOpts().onUpdate`, with per-plugin isolation and existing callbacks preserved. Async observers drain before end without stream backpressure. Partial tool-call argument deltas and finish-only metadata do not emit updates.
- [x] Basic `message_end` capability — mutable/awaited `agent:message-end` covers dequeued messages and tool-result batches via `#add`, plus generated responses inside `#collect`. Final replacements persist and tool steps return the final `toolMessage`; tool batches finalize after `agent:tool-result`. Provider finalization precedes tool-call processing, accounting, overflow checks, and persistence if accepted. Preserve the role and role-specific fields; mandatory assistant metadata applies only to provider responses, not every message. This is not a commit notification; use `session:node`. Raw CLI previews remain separate.
- [x] Basic `tool_execution_start` capability — zaly `agent:task-start` carries `{ task }` in running state after validation/preflight succeeds and just before execution. Merely queued calls do not emit start; blocked/invalid calls and initial preflight failures have no execution lifecycle. Provider call IDs and host task IDs remain distinct; no Pi-style parent-call-ID contract is claimed.
- [x] Basic `tool_execution_update` capability — `agent:task-update` observes canonical non-final snapshots from `ctx.update`, including renderer-only metadata updates. It is not a model-delivery hook or an implicit request to send a message.
- [x] Basic `tool_execution_end` capability — `agent:task-end` carries the canonical final result/timing after settlement inside or outside the grace window, including errors/cancellation. Queued cancellation can produce done without start. Notifications are read-only/non-abortable and do not await asynchronous observers before execution continues; explicit `api.tasks.abort()` provides cancellation.

### Context and provider interception

- [x] `context` — per-request transformation through mutable zaly `agent:context`. Messages and nested content/metadata are now `structuredClone`d, so edits cannot rewrite existing session messages. Pi's system-message exclusion/restoration semantics still differ.
- [x] `context_with_system` capability — unified mutable `agent:context` exposes `prompt`, `messages`, and `tools` together. **Intentional difference:** our separate prompt representation needs neither Pi's second full-transcript hook nor its system/tool restoration stage.
- [ ] `before_provider_headers` — in-place add/override/remove outgoing headers; no plugin hook.
- [ ] `before_provider_request` — chained replacement of provider-specific serialized payload; no plugin hook.
- [ ] `after_provider_response` — status/headers for HTTP attempts, including errors/retries, subject to transport support; no plugin hook.
- [ ] `provider_stream_event` — parsed provider events before normalization, awaited in stream order, not persisted; no plugin hook.
- [ ] `cache_warming_decision` — override cost-informed warm/stop decision; no plugin hook.

### Models, execution gates, and input

- [x] `model_select` — zaly `agent:model` includes current/previous model; Pi also supplies selection source. Pi does not emit this on session restore; zaly model restoration can emit `agent:model`.
- [x] `thinking_level_select` — zaly `agent:reasoning` with current `reasoning` and `prev`; current value and mutation are exposed through `api.agent.reasoning`.
- [x] Basic `tool_call` gate — `api.events.on("agent:tool-call", ...)` receives `{ id, name, params, reason? }` plus `abort(reason?)` / `signal`. Core `Agent` emits `tool-call` serially from `#parseToolCalls`, after validation/defaults and before assistant-message persistence. Plugins can mutate/replace params or block the call; modified args are revalidated and cleaned for storage. `originalParams` records the pre-hook cleaned args only when effective params differ (`isDeepStrictEqual` against a cloned validated baseline); `aborted: true | string` records a block. Tasks produces an error result without preflight/execution for blocked calls. Invalid model args retain the normal validation-error path; synthetic calls bypass this hook. No Pi-style optional terminate contract.
- [x] Basic `tool_result` transformation — `api.events.on("agent:tool-result", ...)` receives `{ call, requester?, result }` and may mutate/replace the normalized result (content, structured result, error/isError, meta). Core `tool-result-before` is awaited for initial normal/error/blocked/background responses, explicit task polling, background completion system messages, and packaged synthetic results. Forwarded polls run it once with the original call and stable `taskId`; `requester` identifies the `task_poll` operation. The event's `partial` flag describes the originating task; the persisted polling response retains its own operation identity/partial state. Host-owned partial flags survive result replacement. Canonical live/final results and pre-hook freshness baselines remain unchanged. Background delivery waits for the hook before queueing its message. No abort controls or original-result tracking; this is not Pi's full structured-output/usage contract.
- [ ] `user_bash` — replace local `!` / `!!` operations or supply a result; no plugin hook.
- [ ] `input` — raw text/images/source/steer-followup handling before skills/templates; transform/handle/continue chain. CLI has an internal composer-plugin pipeline, but it is not exposed through `PluginApi`.

## 8. Zaly capabilities to keep visible alongside this comparison

These are not missing Pi methods; they are existing zaly integration surfaces that
do not map neatly onto the guide's top-level `pi.*` inventory.

- [x] `api.prompts.active`, `.list()`, `.render()`, `.register()` — prompt resource selection, rendering, and owned registration.
- [x] Single prompt registration surface — `api.prompts.register({ name, text, ... })` supports static text/loaders in the host collection with owned cleanup. `api.agent.registerPrompt()` was removed; the low-level built-in registry remains.
- [x] `api.search.register(name, backend)` — extend/override the backend used by the existing search tool.
- [x] `api.log` — transient host-integrated plugin logger, distinct from transient `api.ui.notify()` toasts (host logs in headless mode), model-facing `api.agent.notify()`, and durable user-only `api.session.addCustom()` entries. Custom-entry rendering is wired; no dedicated persistent-log convenience method.
- [x] `api.config` — detached resolved config snapshot; not a host configuration mutation API.
- [x] `api.state` — plugin-owned external scoped persistence, distinct from shared-kind branch-relative `api.session` state.
- [x] `api.session` — live identity, node queries, shared state/custom entries, listing, and host-controlled navigation. Reads remain available during disposal; mutations/navigation require the plugin to be active.
- [x] `api.onDispose()`, `api.exiting`, `api.signal` — explicit awaited LIFO cleanup and lifetime state.
- [x] Async tool/background-task protocol — ordinary async `call()`, `ctx.update`, and optional `ctx.onPoll`. Tasks owns grace windows, cancellation, canonical live/final results, model-eligible snapshots, and cloned last-delivered baselines. `task_poll` returns “No updates.” when unchanged by `isDeepStrictEqual`; completion is still delivered when only finality changes. Renderer activity and task inspection never consume model output.
- [x] `api.tasks.list()` / `.get(id)` / `.abort(id, reason?)` — detached inspection and cooperative cancellation without registry mutation or consuming polling. Completed records follow the existing registry/session lifetime. Running tools settle naturally after abort; queued tasks can be cancelled before starting. Abort reasons are preserved in pre-execution cancellation errors.
- [x] Stable task identity and task-aware built-in views — host `taskId` is allocated on model calls before persistence and copied to result parts, distinct from provider `id`. Live views keep the model-facing response separate from canonical task snapshots. While attached, completion switches to final success/error presentation and removes “Continuing in the background…”. No process reattachment or durable canonical task-completion reconstruction is provided yet.

Current exposed zaly host events:

- **Mutable request hook:** `agent:context` (prompt, tools, messages, and source context fields).
- **Message lifecycle:** awaited/read-only `agent:message-start` and awaited/mutable `agent:message-end` cover dequeued inject/append messages, tool-result batches, and provider responses; read-only detached `agent:message-update` snapshots cover provider streaming. Same-role queued replacements persist via `#add`; provider end stays inside `#collect`, before tool-call processing and persistence. Not post-commit events or listener-veto gates. The captured request signal stops stale dispatch during collection; queued processing precedes the request controller. No history replay. Tool-result batches also finalize through `#add` after `agent:tool-result`; `StepResult.toolMessage` is the final replacement.
- **Mutable/abortable tool-call hook:** `agent:tool-call` (validated/defaulted params, before assistant persistence and task preflight); plugin listener errors fail closed for this hook.
- **Mutable model-delivery hook:** `agent:tool-result` (`{ call, requester?, result }`) covers tool responses, forwarded polls, synthetic results, and background completion messages before delivery/persistence. Non-abortable; listener errors use log-and-continue. Does not transform canonical task snapshots or run merely for rendering/inspection.
- **Read-only task notifications:** `agent:task-start`, `agent:task-update`, `agent:task-end`, all with `{ task }`, independent of model deliveries/grace timing. Sources are attached to the task registry, with per-plugin detached payloads and unload cleanup.
- **Mutable/cancellable operation hooks:** `session:switch` (explicit activation/checkout only) and `session:compact-before` (editable `messages`, `contextSize`, optional additive `instructions`, and optional `summary`; detached inspection snapshots and a compaction signal). The host recomputes file/bash stats from the original history through the final cut.
- **Awaited, read-only agent boundaries:** `agent:init` (once per instance), `agent:start` (per run), `agent:step-start`, `agent:step-end`, `agent:turn-start`, `agent:turn-end`. Awaiting does not make them mutable/abortable. Init/start currently carry no domain props; no speculative run ID/source fields were added.
- **Read-only continuation information:** `agent:turn-end.continue` is a live getter over eligible queued work and interruption state. Later listeners see earlier sends; spreading the event captures a boolean snapshot. Native emitters/plugin forwarding preserve the original getter.
- **Non-awaited agent notifications:** `agent:status`, `agent:end` (final run outcome).
- **Context notifications:** `agent:cwd`, `agent:model`, `agent:reasoning`, `session`. Public `agent:end` still maps to the core Agent's `stop` event; the core context's `cwd`/`model`/`reasoning` source names remain unchanged.
- **Current-session notifications:** `session:node`, `session:navigate`, `session:compact`, `session:start`, `session:close`. Sources follow activation before public `session` listeners run, detach old sessions, and retain the same attachment on same-session checkout. Initial startup is not replayed; a checkout on an unattached target before activation is not observed.
- Source wildcard forwarding is explicitly allowlisted for both notifications and hooks. Serial source emission awaits internal typed listeners before plugin forwarding; typed plugin listeners precede plugin wildcards, with registration order within each bucket. Parallel emission does not await internal async completion before plugins.

## 9. Composition and lifetime differences to retain consciously

- Pi handlers run in extension load order then registration order. Different hook kinds use different return-value contracts; not everything is a mutable notification.
- Zaly's mutable hooks write through to the host payload; immutable notifications have shallow-readonly properties. Task lifecycle snapshots are additionally detached per plugin, so nested mutations cannot affect registry state or another plugin's payload. Listener return values do not implement Pi's transform/result protocol.
- Zaly's terminology is deliberate: a run drains eligible queued work across turns; a turn performs steps until natural stop/hard exit; a step is one provider request plus response/tool processing. Awaited end handlers can send meaningful follow-ups, but queued work does not automatically override aborts, pauses, errors, or stop-policy exits. There is no separate mutable/context-only `continue: true` control. Do not await the current run's own idle/run promise inside an awaited boundary handler.
- Task lifecycle and model delivery are separate: `agent:task-update`/`agent:task-end` expose canonical snapshots, while `agent:tool-result` transforms model-facing projections. `ctx.onPoll` may consume unread output only at delivery boundaries. Task freshness compares canonical model-eligible revisions to cloned pre-hook delivery baselines, not to a potentially incremental/transformed response.
- A persisted partial response records that execution was unfinished at that timeline point, not current liveness. Live attached views may later display canonical final output and remove background styling; restart/replay falls back to the original persisted model response. Durable bounded canonical completion records/session indexing remain a possible follow-up; model completion messages can be incremental and are not enough to reconstruct the full live preview.
- Pi tool-call and user-Bash interception errors fail closed. Zaly's generic emitter still reports listener errors and continues, but the plugin event definition for `agent:tool-call` opts into `abortOnError`, recording a reason and blocking the call. `agent:tool-result` remains non-abortable/log-and-continue. The event bridge forwards abort reasons generically; it has no tool-event-name special cases.
- Zaly explicit aborts notify once with the plugin identity/reason by default. Pi's cancellation/block results have their own caller/UI handling.
- Pi restricts dangerous session operations to command contexts and supplies fresh replacement contexts. Zaly now exposes selected navigation methods to active plugins, always through host control; callers must still avoid reentrant switches/idle waits from hooks whose completion the operation awaits. No raw mutable Session/store/close API is exposed.
- Pi reload/session replacement invalidates old instances and captured handles. Zaly owns registrations until plugin disposal; normal session switching does not automatically imply a Pi-style extension rebind.
- Zaly now waits for session loading and plugin registration before initial replay so custom renderers exist. Agent initialization can proceed independently once the session loads; normal startup overlaps these branches, while `--debug` serializes phases and prints timings. Expensive eager plugin imports/activation can therefore delay visible history. `agent:init` observes one-time initialization when subscribed in time, but there is still no automatic post-activation initial-session snapshot or replayed readiness contract for late subscribers.
- Shared registrations are removed on zaly unload; shared state mutations (active tools/model/theme) are not automatically rolled back. Durable session entries/state and external `api.state` data also survive plugin disposal.
- Zaly `meta.source` is provenance, top-level message `kind` is an application discriminator, and `meta.visible` is a UI hint; none is a model-context exclusion flag. Role-less kind messages default to system role only at the plugin input boundary; core Message/Agent/Session contracts still require roles.
- Session `nodes()` returns raw migrated DAG nodes, not message projections. Active scope expands stored checkpoint state; branch/full follow physical records. Full checkpoints carry original state-node identities, not newly appended copies. Node `v` controls migration independently of state/settings.
- `api.session.getState()` is branch-relative and kinds are shared (built-in writes guarded). `api.state.get({ scope: "session" })` is external, plugin-path-namespaced data and never rewinds on checkout. These intentionally solve different persistence needs.

## 10. Candidate gap-filling passes (not yet a committed roadmap)

### Foundations now available

- [x] Config inspection, reasoning get/set, theme enumeration, message provenance/kinds/visibility, and model-visible custom-message shorthand.
- [x] Mutable/abortable tool-call hooks, unified mutable model-delivery result hooks, read-only task lifecycle events, and minimal task inspection/cancellation API.
- [x] Inferred content/JSON/error result envelopes with returned metadata, async push updates, optional model-poll producers, stable persisted task IDs, and task-aware built-in previews.
- [x] Init/run/turn/step lifecycle distinctions, awaited integration boundaries, live read-only continuation information, and deep-cloned request messages under one context hook.
- [x] Eligible queued-message count (excluding passive notifications), current-request cancellation signal, renderer-presence inspection, and standalone input/confirm dialogs (including multiline input).
- [x] Current-session identity/location, raw node scopes, user-only timeline data, branch state/checkpoints, and external scoped plugin state.
- [x] Metadata-only session listing and cancellable host-controlled new/switch/checkout.
- [x] Kind-based message/custom/state renderers with host-owned bubbles, configurable footer composition, and basic headless plugin loading.

### Remaining candidates

- [ ] **Integration basics:** draft get/set and keyed widget surfaces outside the footer. Awaited lifecycle boundaries, one isolated request-context hook, input/confirm dialogs, renderer-presence inspection, and current-request `api.agent.signal` are available. A distinct stable run-lifetime signal is not exposed; separate Pi-style settle/proposal/context stages are not current implementation goals.
- [ ] **Tool safety and visibility:** plugin tool/task renderer registration and host-aware nested execution. Push progress, task lifecycle notifications, task inspection/cancellation, and unified result-delivery hooks are available; background completion also passes through `agent:tool-result`.
- [ ] **Task replay consistency:** durable bounded canonical completion data and a selected-history task index, if needed to reproduce final live previews after restart. Current polling/completion projections may omit already-delivered stdout; no file tailing or live-process restoration is promised.
- [ ] **Persistent presentation polish:** persistent-log convenience built on session entries, full tool-renderer integration, and any needed late-registration/history replacement policy.
- [ ] **Session polish/lifecycle:** initial post-activation session snapshot/event, session names/labels, host/plugin fork/clone on top of core branch copying, optional branch summaries, and reload. Session controls exist; command-only scoping is Pi's policy, not an automatic zaly gap.
- [ ] **Composer/UI extension points:** completion providers, input transformations, mountable custom dialogs/overlays, and header slots. Footer composition already supports both small widgets and a single component owning the entire footer; no separate replacement API is needed.
- [ ] **Advanced model integrations:** provider request/response hooks, usage attribution, routing models, MCP lifecycle.

## Local reference points

- [Plugin facade and domain APIs](../packages/plugin/src/api)
- [Standalone input/confirmation dialogs](../packages/tui/src/services/prompt.ts)
- [Button widget](../packages/tui/src/widgets/button.ts)
- [Declarative event definitions](../packages/plugin/src/api/events.ts)
- [Plugin lifetime and owned cleanup](../packages/plugin/src/plugin.ts)
- [Core agent events](../packages/agent/src/events.ts)
- [Task registry, lifecycle, polling, and delivery projections](../packages/agent/src/tasks.ts)
- [Plugin task facade](../packages/plugin/src/api/tasks.ts)
- [Tool result normalization and execution](../packages/ai/src/tools.ts)
- [Bash push snapshots and unread-output polling](../packages/agent/src/tools/bash.ts)
- [Task-aware tool view and background presentation](../packages/cli/src/app/widgets/tool.ts)
- [Core session transition hooks](../packages/agent/src/ctx.ts)
- [Tool definition / context contracts](../packages/ai/src/types.ts)
- [Action and slash-command metadata](../packages/tui/src/input/actions.ts)
- [Internal composer extension pipeline](../packages/cli/src/app/composer.ts)
- [Plugin session facade](../packages/plugin/src/api/session.ts)
- [External plugin state](../packages/plugin/src/api/state.ts)
- [Config snapshot and domain access](../packages/plugin/src/api/api.ts)
- [Session nodes, state checkpoints, and migrations](../packages/agent/src/session/session.ts)
- [Session discovery and managed locations](../packages/agent/src/session/manager.ts)
- [Host-controlled activation](../packages/cli/src/core/session.ts)
- [Plugin startup, ownership, and reload](../packages/cli/src/core/plugins.ts)
- [Transcript widget dispatch and bubble ownership](../packages/cli/src/app/message.ts)
- [Interleaved session replay](../packages/cli/src/app/replay.ts)
- [Live transcript reconciliation](../packages/cli/src/app/stream.ts)
- [Custom widget contracts](../packages/plugin/src/types.ts)
- [Footer composition](../packages/cli/src/app/widgets/footer.ts)
- [Native / compatibility plugin loader](../packages/plugin/src/loader.ts)
