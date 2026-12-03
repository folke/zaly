# @zaly/tui

Terminal UI framework used by zaly.

`@zaly/tui` is a direct-mode terminal renderer with stream, UI, and overlay
surfaces; reactive widgets; markdown/code/diff rendering; mouse selection;
clipboard helpers; themes; and terminal graphics support.

> [!WARNING]
> Alpha package. Public APIs are not frozen.

## Install

```sh
bun add @zaly/tui
```

Most users should install [`@zaly/cli`](../cli) instead.

## Highlights

- **Renderer surfaces** — scrollable stream, pinned UI/footer, and overlay layer.
- **Widgets** — text, box, markdown, code, diff, image, input, select/tree,
  picker, progress, spinner, log, and autocomplete building blocks.
- **Selection** — mouse selection in fullscreen mode, copy-friendly text
  extraction, word/line selection, and app-level selection events.
- **Terminal graphics** — Kitty Graphics Protocol support with capability
  detection, unicode placeholders where supported, direct placement fallback,
  and tmux passthrough handling.
- **Themes** — ANSI/style builder, theme registry, and syntax highlighting
  integration.
- **Runtime split** — works in Bun and Node through package exports/import maps.

## Minimal example

```ts
import { createRenderer, input, markdown } from "@zaly/tui"

const renderer = await createRenderer()

renderer.stream.append(markdown("# hello from zaly/tui"))
renderer.ui.add(
  input({ placeholder: "say something…" }).on("submit", (value, self) => {
    renderer.stream.append(markdown(`**you:** ${value}`))
    self.setState({ cursor: 0, value: "" })
  })
)

renderer.start()
```

## Diff inputs

The diff widget accepts either full modified text or a unified patch:

```ts
import { diff } from "@zaly/tui/widgets/diff"

diff({ original, modified, path: "file.ts" })
diff({ original, patch, path: "file.ts" })
```

Both inputs can be reactive. Patches are applied to the exact original before
normalizing display line endings and highlighting both complete files. Reconstruction
is memoized; malformed, multi-file, or non-applicable patches throw an error. An
empty patch means unchanged content. Pass exactly one of `modified` and `patch`.

## Notes

This package is built for zaly first. It is usable on its own, but API names and
widget behavior may change while the app evolves.

Asynchronous syntax highlighting keeps Node alive until pending results settle.
Idle highlighting workers do not prevent one-shot commands from exiting.

## License

MIT © Folke Lemaitre
