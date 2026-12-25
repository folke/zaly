# Config

zaly combines built-in defaults, user configuration, project configuration, and
CLI overrides. Higher priority wins:

1. CLI overrides.
2. Trusted project `config.json`.
3. User `config.json`.
4. Built-in defaults.

Resources have their own discovery/precedence rules; see [resources](./resources.md).
Do not assume that every array or resource list concatenates across scopes.

## Configuration files

On Linux and macOS, the default user configuration is:

```text
~/.config/zaly/config.json
```

The project configuration is `config.json` in the project's `.zaly/` directory.
zaly searches upward for the closest `.zaly/`, stopping at the Git root (or the
home-directory boundary outside a Git checkout). When none exists, the default
location is the Git root's `.zaly/config.json`, or the working directory's outside Git.

Use `/config --user` or `/config --project` to edit the intended scope. Paths can
be overridden with XDG and `ZALY_*` variables; see [paths](../reference/paths.md).

## Project trust

Trust a project only if you're comfortable with Zaly applying its settings and
instructions, including future edits. A trusted project can provide `.zaly/config.json`,
project instructions and memory, and [resources](./resources.md). An untrusted
project contributes none of these; user configuration still applies.

By default, Zaly asks when opening a project interactively if you haven't made a
choice. Your answer is saved for that project in your user configuration. To
change it, toggle **Project** in `/resources --project`. Resource selections are
remembered when you turn project trust off.

- Set `"trust": "ask"` (default), `"always"`, or `"never"` in your user config to
  control what happens for projects without a saved decision.
- Pass `--trust` or `--no-trust` to override trust for one run without saving a
  decision. Without an interactive prompt or an explicit trust decision, project
  configuration stays disabled.

Project trust and [tool permissions](./permissions.md) are separate. Trusting a
project lets its configuration apply; it does not automatically approve tool calls.

## Minimal example

```json
{
  "reasoning": "medium",
  "permissions": { "preset": "readonly" },
  "ui": {
    "theme": "tokyonight-moon",
    "images": true
  }
}
```

Set `model` to a provider/model ID selected from `/model` when you want an explicit
default. Otherwise startup can reuse the resumed session's model or saved selection.

## Syntax highlighting

`ui.shiki` selects syntax highlighting independently of the UI theme:

- `"auto"` (default): use the active theme's Shiki counterpart, or generate highlighting
  from its syntax slots when none is specified. The system theme uses generated highlighting.
- A bundled Shiki theme name, such as `"github-dark"` or `"tokyo-night"`: use that theme
  regardless of the UI theme.

Generated highlighting preserves terminal ANSI colors when RGB palette detection is unavailable.

## Vim editing

Enable Vim editing across inputs through **Vim Mode** in `/config`, or set:

```json
{
  "vim": {
    "enabled": true,
    "extras": true,
    "opt": {
      "initialmode": "insert",
      "autoindent": true,
      "clipboard": "unnamedplus",
      "wrap": true,
      "linebreak": true,
      "shiftround": true,
      "shiftwidth": 2,
      "tabwidth": 2,
      "timeoutlen": 300
    }
  }
}
```

Vim mode is disabled by default. When enabled, inputs in the composer, dialogs,
and pickers start in Insert mode with a bar cursor. Press `Esc` for Normal mode
and `i` to insert again. Each input retains its own mode; mappings and registers
are shared. Inputs with an explicit keyboard controller keep their override.

`vim.opt.clipboard` defaults to `"unnamedplus"`: ordinary yanks and cuts write to
the system clipboard, and `p`/`P` read its current content, including supported
attachments. Set it to `""` to use the internal unnamed register instead.
Explicit `"+` operations still use the system clipboard regardless of this
policy—for example, `"+p` puts clipboard content and `"+yiw` copies the inner word.

`vim.opt` mirrors the live `vim.opt` editor options available to plugins.
`wrap: false` disables wrapping; with wrapping enabled, `linebreak: true`
prefers word boundaries and `false` wraps at any character. Both default to
`true`. Tabs and indentation shifts use two columns, shifts round to a shift-width
boundary, and mapping prefixes time out after 300 ms. These are Zaly's application
defaults, defined independently of the clean Vim library defaults.

`initialmode` affects newly attached inputs only; changing it does not
change modes in existing inputs. Explicit per-input rendering options take precedence.

`vim.extras` defaults to `true` and installs the optional QOL mappings, including
aligned puts, prose undo breaks, wrapped-line movement, and line-moving shortcuts.
It can be toggled live. Config option changes update the existing Vim instance,
retaining modes, registers, and undo history. Unrelated refreshes do not overwrite
runtime-only option changes made by plugins.

Named registers `a`–`z` are independent of the clipboard (`"ayiw`, `"ap`). The
black-hole register discards cuts without changing any register (`"_dw`).
Numbered registers and uppercase append are not implemented. Clipboard puts
require a supported system clipboard reader; an unavailable or empty clipboard
leaves the draft unchanged.

Vim clipboard operations do not show a notification for each edit. Other copy
actions retain their usual notifications.

## Verify the result

```sh
zaly --print-config
```

This is more reliable than inspecting a single file when a project, CLI flag, or
resource filter may override it. Use `/reload` or restart after manual changes.

The [generated settings reference](../reference/settings.md) lists types and
current defaults. Authentication lives separately from ordinary settings:
never commit credential files or put secrets in project configuration.
