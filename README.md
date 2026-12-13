# zaly

**Code your coding agent.**

Instant resume. Native terminal UI. TypeScript plugins.

zaly is an AI coding agent built for long-running sessions. Pick up where you
left off, try another direction without losing the original conversation, and
extend the agent and its interface with TypeScript.

![quickstart](docs/public/demos/quickstart.svg)

## ✨ Features

- **Extend the agent and its UI** — TypeScript plugins can add tools, actions,
  live widgets, custom tool renderers, and overlays. Use command templates and
  skills for repeatable workflows without writing a plugin.
- **Keep working in long sessions** — Resume large conversations quickly, revisit
  earlier messages with `/tree`, and search the full session even after masking
  and background compaction make room in the model’s context.
- **Use your terminal’s native scrollback** — Browse the transcript like any other
  terminal output, with streaming Markdown, highlighted code and diffs, and
  customizable themes and footers.
- **Keep tools running in the background** — Long-running tools can yield the
  conversation back to you while their output and results stay visible.
- **Choose your model and set permissions** — Switch models mid-session and
  control tool access with permission rules. Shell sandboxing is available on
  Linux and macOS.
- **Run it from a script** — Use `zaly -p` for non-interactive prompts and
  `--format` to request a specific output format.

## 🚀 Getting started

See the [getting started guide](https://zaly.dev/guide/) to install zaly,
connect a model, and start your first session.

## 📦 Packages

| Package                                    | Description                                                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| [`@zaly/cli`](./packages/cli#readme)       | The `zaly` terminal app: composer, actions, sessions, providers, permissions, and TUI wiring.                    |
| [`@zaly/agent`](./packages/agent#readme)   | Agent runtime: session loop, tools, permissions, compaction, masking, tasks, and subagents.                      |
| [`@zaly/ai`](./packages/ai#readme)         | Provider/model abstraction: auth, streaming, content, tools, validation, and model metadata.                     |
| [`@zaly/tui`](./packages/tui#readme)       | Terminal UI framework: stream/UI/overlay surfaces, widgets, themes, selection, clipboard, and terminal graphics. |
| [`@zaly/config`](./packages/config#readme) | Settings, resources, packs, plugins, and configuration schemas.                                                  |
| [`@zaly/plugin`](./packages/plugin#readme) | Plugin-facing API and loader helpers.                                                                            |
| [`@zaly/shared`](./packages/shared#readme) | Shared utilities for paths, processes, detection, images, ANSI text, templates, and more.                        |
| [`@zaly/dev`](./packages/dev#readme)       | Internal development CLI for building, testing, linting, formatting, and publishing this monorepo.               |

## 🔥 Contributing

See the [developer guide](https://zaly.dev/developer) for workspace setup,
testing, and contribution resources.

## License

[MIT](./LICENSE) © Folke Lemaitre
