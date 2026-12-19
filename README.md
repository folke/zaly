<div align="center">
  <img src="https://raw.githubusercontent.com/folke/zaly/refs/heads/main/docs/public/logo/wordmark-light.svg" width="300">
</div>

<hr>

<h4 align="center">
  <a href="https://zaly.dev/guide/">Install</a>
  ·
  <a href="https://zaly.dev/config/">Config</a>
  ·
  <a href="https://zaly.dev/extend/">Extend</a>
  ·
  <a href="https://zaly.dev">Docs</a>
</h4>

<div align="center">
    <a href="https://github.com/folke/zaly/releases/latest">
      <img alt="Latest release" src="https://img.shields.io/github/v/release/folke/zaly?style=for-the-badge&logo=github&color=C9CBFF&logoColor=D9E0EE&labelColor=302D41" />
    </a>
    <a href="https://github.com/folke/zaly/actions/workflows/ci.yml">
      <img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/folke/zaly/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=D9E0EE&labelColor=302D41&label=CI" />
    </a>
    <a href="https://github.com/folke/zaly/blob/main/LICENSE">
      <img alt="License" src="https://img.shields.io/github/license/folke/zaly?style=for-the-badge&logo=starship&color=ee999f&logoColor=D9E0EE&labelColor=302D41" />
    </a>
    <a href="https://twitter.com/intent/follow?screen_name=folke">
      <img alt="X (formerly Twitter) Follow" src="https://img.shields.io/badge/Follow%20%40folke-302D41?style=for-the-badge&logo=X&logoColor=D9E0EE" />
    </a>
</div>

<br>

**Code your coding agent.** Instant resume, native terminal UI, and reactive
TypeScript plugins. Built for long-running sessions.

![quickstart](docs/public/demos/quickstart.svg)

## ✨ Features

- **Extend the agent and its UI** — TypeScript plugins can add tools, actions,
  live widgets, custom tool renderers, and overlays. Use command templates and
  skills for repeatable workflows without writing a plugin.
- **Keep working in long sessions** — Resume large conversations quickly, revisit
  earlier messages with `/tree`, and search the full session even after masking
  and background compaction make room in the model’s context.
- **Native terminal UI** — Browse the transcript with streaming Markdown,
  highlighted code and diffs, and customizable themes and footers.
- **Use MCP through Code Mode** — Discover tools on demand, combine calls in
  sandboxed JavaScript, and return only the results you need to the model’s
  context. Each tool call still follows your permission rules.
- **Keep tools running in the background** — Long-running tools can yield the
  conversation back to you while their output and results stay visible.
- **Choose your model and set permissions** — Switch models mid-session and
  control tool access with permission rules. zaly runs on Linux, macOS, and
  Windows. OS-level shell sandboxing is available on Linux and macOS only.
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
