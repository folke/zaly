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

## Shared host modules

Plugins receive the host's instances of `@zaly/plugin`, `@zaly/agent`, `@zaly/ai`,
`@zaly/shared`, `@zaly/tui`, and `typebox`, including their public subpaths. These
modules load lazily and retain their identity across plugin reloads; plugin-local
copies do not override them. Other `@zaly/*` packages, including `@zaly/config`
and `@zaly/cli`, are not exposed. Use `PluginApi` for host interactions.

TypeBox is supplied by the host through the package's peer dependency. Plugins
must target that supported range: importing a different plugin-local major version
still returns the host's version. Other third-party dependencies resolve normally
from the plugin.

Host modules must support synchronous native loading (no top-level await in their
dependency graphs). Packed-install tests check every public runtime entry point
under Node and Bun, including an isolated installation.

## License

MIT © Folke Lemaitre
