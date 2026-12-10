# @zaly/plugin

Plugin-facing API and loader helpers for zaly.

See [Using Plugins](https://zaly.dev/extend/plugins) for installation and
[Building Plugins](https://zaly.dev/reference/plugin-api) for development and API reference.
Plugin authors import `PluginApi` as a type from `@zaly/plugin`. The host uses
`@zaly/plugin/host` to load and dispose plugin modules.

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

export default function plugin(api: PluginApi) {
  api.events.on("agent:start", () => {
    // plugin logic
  })
}
```

Exact plugin capabilities may change during alpha.

## License

MIT © Folke Lemaitre
