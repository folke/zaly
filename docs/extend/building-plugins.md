---
outline: 2
---

# Building Plugins

Start here to write a plugin. To install or manage existing plugins, see [Using Plugins](./plugins.md).

- [Lifecycle & events](./plugin-lifecycle.md) for hooks and cleanup.
- [Sessions & state](./plugin-state.md) for branch-aware data.
- [Building terminal UI](./plugin-ui.md) for widgets, slots, and dialogs.
- [Plugin API](../reference/plugin-api.md) and [Plugin Events](../reference/plugin-events.md) for signatures and event lookup.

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

## MCP servers

Use `api.registerMcpServer(id, config)` to supply an MCP server definition. It accepts the same server options as [MCP configuration](../config/mcp.md), returns an unregister function, and removes the registration automatically when the plugin unloads. Registered servers appear in `/resources` and `/mcp` under the plugin's User or Project scope, including for plugins loaded from packs. User and project config definitions with the same ID override the registration, even when disabled.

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
