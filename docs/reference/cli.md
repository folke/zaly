# CLI

Run `zaly --help` or `zaly models --help` for installed-version help. See [installation](../guide/index.md#install) and [authentication](../config/models.md).

<!-- cli:start -->
## zaly

| Argument | Type | Description |
| --- | --- | --- |
| `--prompt`, `-p` | `string` | Prompt to send to the agent in non-interactive mode |
| `--format` | `string` | Ask the agent to reply in the given format (json, yaml, html, etc.) |
| `--json` | `boolean` | Ask the agent to reply in JSON format (shorthand for `--format json`) |
| `--debug` | `boolean` | Enable debug logging |
| `--model`, `-m` | `string` | Model id (provider/model). When omitted: uses the resumed session's model, else the last model saved in the user state directory, else a built-in fallback. |
| `--new`, `-n` | `boolean` | Start a new session instead of resuming the most recent one |
| `--session` | `string` | Session id, file path, cwd or glob pattern to resume |
| `--no-skills` | `boolean` | Don't load any skills |
| `--no-plugins` | `boolean` | Don't load any plugins |
| `--no-themes` | `boolean` | Don't load any themes |
| `--no-commands` | `boolean` | Don't load any commands |
| `--no-packs` | `boolean` | Don't load any resource packs |
| `--tools` | `string` | Tools to enable (comma-separated). Defaults to the standard tool list. |
| `--plugin` | `string` | Load an extra plugin file (mainly for development) |
| `--reasoning`, `--thinking` | `off, minimal, low, medium, high, xhigh, max` | Reasoning / thinking effort level |
| `--theme` | `string` | Theme name (bundled) or path to a theme file |
| `--trust` | `boolean` | Trust the project config, or --no-trust to ignore it |
| `--yolo`, `-y` | `boolean` | Use the yolo permissions preset (allow everything) |
| `--permission` | `strict, readonly, permissive, yolo` | Permission preset (strict=ask for file access, readonly=allow reads anywhere, permissive=allow reads anywhere and workspace writes, yolo=allow all file access). Overrides `yolo` if both are present. |
| `--print-config` | `boolean` | Print the resolved config and exit |
| `--mode` | `scrollback, fullscreen` | Terminal mode |

## zaly models

| Argument | Type | Description |
| --- | --- | --- |
| `pattern` | `positional` | Substring filter for model ids |
| `--context-size` | `string` | Filter for models with at least this context size. Suffixes K, M, B accepted. |
| `--input` | `text, image, audio, video` | Filter for models accepting this input modality |
| `--all` | `boolean` | Show all catalog models, including those without local auth |
| `--json` | `boolean` | Emit raw catalog rows as JSON |
| `--limit` | `string` | Limit the number of models listed |
<!-- cli:end -->
