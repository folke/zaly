# @zaly/shared

Shared utilities used across zaly packages.

`@zaly/shared` contains small runtime helpers for paths, processes, text/ANSI,
file detection, images, templates, JSON, shell quoting, logging, collections,
and other cross-package plumbing.

## Install

```sh
bun add @zaly/shared
```

Most users should install [`@zaly/cli`](../cli) instead.

## Common areas

- **Process helpers** — spawn/system wrappers and stream handling.
- **Text and ANSI** — width, slicing, stripping, wrapping, ANSI-aware helpers.
- **Detection** — file, text, image, and PDF detection utilities.
- **Images** — image info/conversion helpers.
- **Templates** — small VM-backed template renderer used by zaly commands.
- **QuickJS** (`@zaly/shared/quickjs`) — run async JavaScript in a fresh worker and VM, with captured logs and explicitly supplied host functions.
- **Filesystem** — path, glob, find, JSON, and atomic write utilities.
- **Secrets** (`@zaly/shared/secrets`) — private, literal credential storage with `Secrets`, synchronous env interpolation with `resolveEnv()`, and async env/bash resolution with `resolveSecret()`. Resolution never looks up stored entries or recursively interprets resolved values.

## License

MIT © Folke Lemaitre
