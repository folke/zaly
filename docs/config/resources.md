# Resources and appearance

Resources customize zaly with commands, skills, plugins, and themes. zaly discovers
them in your user configuration directory, the project `.zaly/` directory, and
configured resource packs.

## Directory layout

```text
.zaly/
  config.json
  commands/
    review.md
  skills/
    review/
      SKILL.md
  plugins/
    hello.ts
  themes/
    my-theme.json
```

The same layout works under the user config directory, normally `~/.config/zaly/`.
Commands use top-level `*.md` files; skills are discovered recursively as `SKILL.md`;
local plugins use `*.ts`, `*.js`, or directory `index.ts`/`index.js`; themes use JSON.

Project resources have higher precedence than user resources. Skills are also discovered from project
`.agents/` directories and `~/.agents/`. Use `skills/SKILL.md` layouts within those
roots; this compatibility discovery is for skills, not every zaly resource type.

## Inspect and enable resources

Run `/resources` to see all resources, or use `--project` or `--user` to show one
scope. Toggle **Project** to change [project trust](./index.md#project-trust).
In a trusted project, select individual resources or enable a pack under **Packs**.
Local project resources are off until selected. Once a project pack is enabled,
its resources are selected by default unless you narrow the selection.

User resources are enabled by default. Resource and pack selections are saved in
your user configuration. Use `/reload` to rediscover resources after files change.

For diagnostics, `zaly --print-config` includes resolved resource locations. To
start without a category, use `--no-skills`, `--no-commands`, `--no-themes`,
`--no-plugins`, or `--no-packs` as appropriate. Disabling plugins and disabling
resource packs are distinct controls.

## Themes

Run `/theme` for the interactive picker or `zaly --list-themes` to list bundled
themes. At startup, `--theme` accepts a bundled name or theme-file path; the
persistent setting is `ui.theme`.

Theme JSON can set `"appearance": "dark"` or `"appearance": "light"` to select the
corresponding default styles. When omitted, appearance is inferred from `bg`;
if no concrete background is available, the fallback is dark. The system theme
uses the detected terminal background or reported terminal appearance.

Other appearance controls include `ui.mode`, `ui.reasoning`, `ui.images`, and
`ui.collapsedTools`. Start with the defaults and adjust individual settings rather
than copying a full configuration snapshot. Inline graphics require a supported
[terminal](../guide/index.md#terminal-support).

## Next steps

Create [instructions](../extend/instructions.md), [commands](../extend/commands.md),
[skills](../extend/skills.md), or [plugins/packs](../extend/plugins.md). Code and shell
snippets from resources execute locally; only enable content you trust.
