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

Project resources have higher precedence than user resources. Configured workspace
resources, when supplied, sit between them. Skills are also discovered from project
`.agents/` directories and `~/.agents/`. Use `skills/SKILL.md` layouts within those
roots; this compatibility discovery is for skills, not every zaly resource type.

## Inspect and enable resources

Project and workspace resources start disabled. Run `/resources --project` to
choose which project resources to use, or `/resources` to see all scopes. Your
choices are saved in your user configuration, not in the project. If someone
adds a new project resource later, it stays unchecked until you enable it—even
if you previously enabled everything in that group. Until you save a project
selection, zaly briefly reminds you about `/resources -p` when you open or reload
a project that provides settings or resources.

User resources are enabled by default. Use `/resources --user` to change those
selections. If you prefer editing your user config directly, see the
[`resources` setting](../reference/settings.md#resources). Use `/reload` to
rediscover resources after files change.

Under `.zaly [project]`, check `config.json` separately to apply the project’s
settings and let zaly install the packs it declares. Installing a pack does not
enable its resources. Toggling the whole group does not approve `config.json`.

Approval applies to that version of the file. If `config.json` changes, zaly
stops using it the next time settings load. Review it and re-enable it in
`/resources --project`. Your other resource selections are unchanged. This
approval does not track changes to resource files or remote packs. zaly still
loads `.env` from the working directory even if `config.json` is unchecked.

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
[terminal](../guide/installation.md#terminal-support).

## Next steps

Create [instructions](../extend/instructions.md), [commands](../extend/commands.md),
[skills](../extend/skills.md), or [plugins/packs](../extend/plugins.md). Code and shell
snippets from resources execute locally; only enable content you trust.
