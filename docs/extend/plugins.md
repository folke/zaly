# Plugins and resource packs

## Local plugins

Place a plugin in `.zaly/plugins/hello.ts` (project) or the user configuration's
`plugins/` directory. A minimal plugin exports a function:

```ts
import type { PluginApi } from "@zaly/plugin"

export default function plugin(zaly: PluginApi) {
  zaly.events.on("agent:start", () => {
    // React to the agent starting a run.
  })
}
```

Use `/reload` after changes. Plugins can provide behavior through the public plugin
API. They execute locally with the application's privileges: keep them small,
review their source/dependencies, and avoid logging secrets or entire contexts.

For API details, follow the package links on the [Developer page](../developer.md)
rather than treating this user guide as the full embedding reference.

## Search backends

Register a backend with `zaly.search.register(name, backend)`. The backend is a
`SearchBackend` from `@zaly/agent`: its `search(request, signal)` method returns
sources with URLs, optional titles and dates, and snippets. Zaly handles result
formatting, deduplication, and excerpt budgets.

The backend appears in the **Search Backend** picker and can be selected via
`search.backend`. In `auto` mode, an available plugin backend can receive search
queries when no built-in backend is available. Use `envKey` to declare a required
API key or `available()` for a custom readiness check. Registration is removed
when the plugin unloads. Names must be unique; `auto` is reserved.

## Installed plugins

`/install`, `/plugins`, and `/update` manage plugins. `/install --project` and
`/install --user` choose the scope. Plugin references are recorded in configuration;
resources can be enabled or filtered separately with `/resources`.

Supported reference forms include local paths, npm packages, and Git-based
references. Review a source before installing it; installation and plugin loading
can execute third-party code. Use `--no-plugins` or `--no-packs` for diagnosis
when you need to separate behavior plugins from resource-pack loading.

## Resource packs

A resource pack groups the standard `commands/`, `skills/`, `themes/`, and/or
`plugins/` directories for reuse. It can distribute prompts and themes without
requiring every user to copy files manually.

Use the same [resource layout](../configuration/resources.md) as project/user
resources. A pack's enabled state and include/exclude filters are configured under
`resources`. A source being installed does not mean every one of its resources
must be enabled.

Start with a project-local resource directory. Package and distribute it only
once its behavior and scope are clear.
