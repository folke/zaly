# Plugins and resource packs

## Local plugins

Place a plugin in `.zaly/plugins/hello.ts` (project) or the user configuration's
`plugins/` directory. Zaly discovers `.ts`, `.js`, `.mts`, and `.mjs` files, as
well as `index` files with those extensions in immediate subdirectories. Use
`.mts` or `.mjs` to explicitly mark a standalone plugin as ESM, so Node doesn't
need to detect its module type. A minimal plugin exports a function:

```ts
import type { PluginApi } from "@zaly/plugin"

export default function plugin(zaly: PluginApi) {
  zaly.events.on("agent:start", () => {
    // React to the agent starting a run.
  })
}
```

Use `/reload` after changes to `.ts` or `.mts` plugins and their local TypeScript
helpers. Restart zaly after changing a `.js` or `.mjs` entry or helper: the runtime
may reuse cached JavaScript even when the plugin entry is TypeScript.

Plugins can provide behavior through the public plugin API. They execute locally
with the application's privileges: keep them small, review their source and
dependencies, and avoid logging secrets or entire contexts.

For API details, follow the package links on the [Developer page](../developer.md)
rather than treating this user guide as the full embedding reference.

## Transcript widgets

Register a renderer with `zaly.ui.registerWidget()`. Message renderers match
`message.kind`, independently of the message's role:

```ts
zaly.ui.registerWidget({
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
through `zaly.session.addCustom()` or `zaly.session.setState()`. These renderers
match the record's `kind` and receive `{ node }`. State records render as
individual timeline entries, not one continually replaced widget per kind.
Unregistered record kinds stay hidden.

Live records and session replay use the same renderers. Replay currently uses
renderers already registered when it starts; late plugin registration does not
retroactively replace history.

## Search providers

Register a provider with `zaly.search.register(name, provider)`. A `SearchProvider`
from `@zaly/agent` supplies a `search(request, signal)` method that returns URLs,
optional titles and dates, and snippets. Zaly formats the results, removes duplicate
snippets, and limits excerpt length.

The provider appears in the **Search Backend** picker and can be selected via
`search.provider`. API keys are required by default. List supported environment
variables in `env`; Zaly passes the resolved key as `request.apiKey`. Set
`needApiKey: false` for a keyless provider. Handle provider-specific errors in
`search()`; Zaly doesn't probe providers before selection.

In `auto` mode, plugin providers can receive queries if no built-in has usable
credentials. Zaly unregisters a provider when its plugin unloads. Names must be
unique; `auto` is reserved.

## Installed plugins

`/install`, `/plugins`, and `/update` manage plugins. `/install --project` and
`/install --user` choose the scope. Plugin references are recorded in configuration;
resources can be enabled or filtered separately with `/resources`.

Supported reference forms include local paths, npm packages, and Git-based
references. zaly disables package lifecycle scripts when installing or updating
packs. If a plugin needs a build step, use a release that includes the built
files. Enabled plugins still run code locally, so review their source before
enabling them. Use `--no-plugins` or `--no-packs` to troubleshoot plugin and
resource-pack loading separately.

## Resource packs

A resource pack groups the standard `commands/`, `skills/`, `themes/`, and/or
`plugins/` directories for reuse. It can distribute prompts and themes without
requiring every user to copy files manually.

Use the same [resource layout](../configuration/resources.md) as project and user
resources. Installing a pack and enabling its resources are separate. Use
`/resources --plugin` to choose which resources to load. Selections are saved in
your user config; resources from project packs start disabled.

Start with a project-local resource directory. Package and distribute it only
once its behavior and scope are clear.
