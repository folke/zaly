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
scope. In this view, toggle **Project** to change [project trust](./index.md#project-trust);
**User** is a display-only heading. Press **Tab** to toggle a row. **Enter** opens
pack or MCP server details and toggles other selectable rows. **Esc** returns to
the list from details.

`/packs` and `/mcp` open the same tree filtered to one category. Their circle-marked
**Project** and **User** rows toggle only that category in their scope, not project
trust. Empty scopes stay visible and muted as **No packs** or **No MCP servers**,
without a toggle. An untrusted project is marked **Not trusted**, rather than
reported as empty; use `/resources` to change trust.

Local project resources are off until selected. Once a project pack is enabled,
its resources are selected by default unless you narrow the selection.

User resources are enabled by default. Resource and pack selections are saved in
your user configuration. Editing selections in the UI updates only the relevant
category's rules; filtered views preserve unrelated resource selections.
Use `/reload` to rediscover resources after files change.

For diagnostics, `zaly --print-config` includes resolved resource locations. To
start without a category, use `--no-skills`, `--no-commands`, `--no-themes`,
`--no-plugins`, or `--no-packs` as appropriate. Disabling plugins and disabling
resource packs are distinct controls.

## Resource rules

Each resource entry has separate `plugins`, `skills`, `commands`, and `themes`
rule arrays. Patterns are relative to that category's directory:

```json
{
  "resources": {
    ".": {
      "plugins": ["!hello.ts"],
      "skills": ["**", "!experimental/**", "experimental/review/**"],
      "commands": ["review.md"]
    }
  }
}
```

A rule matches a resource's category-relative path or any of its parent folders.
For example, `"brainstorming"` selects `brainstorming/SKILL.md`, `"!experimental"`
excludes that skill folder and its descendants, and `"foo"` selects a plugin at
`foo/index.ts`. Explicit patterns such as `"brainstorming/**"` also work.

Rules are applied in order: `!pattern` deselects matches, and the last matching
rule wins. An omitted category uses its normal default: on for user resources
and enabled declared packs, off for loose project resources. An empty array
selects nothing. A list beginning with a positive rule starts with nothing
selected; one beginning with `!` starts with everything selected. The UI omits
rules when the normal default already gives the selection. In particular, empty
lists are unnecessary for loose project resources; they are retained when needed
to disable a default-on category.

The entry's `enabled` flag remains independent of category selections. MCP has
separate `mcp.servers` and `mcp.tools` rules; see [MCP configuration](./mcp.md).

## Update checks

Zaly automatically checks for updates to itself and enabled packs at most once
every 24 hours and notifies you when updates are available.

## Themes

Run `/theme` for the interactive picker or `zaly --list-themes` to list bundled
themes. At startup, `--theme` accepts a bundled name or theme-file path; the
persistent setting is `ui.theme`.

Theme JSON can set `"appearance": "dark"` or `"appearance": "light"` to select the
corresponding default styles. When omitted, appearance is inferred from `bg`;
if no concrete background is available, the fallback is dark. The system theme
uses the detected terminal background or reported terminal appearance.

Other appearance controls include `ui.renderer`, `ui.mode`, `ui.reasoning`, `ui.images`, and
`ui.collapsedTools`. Start with the defaults and adjust individual settings rather
than copying a full configuration snapshot. Inline graphics require a supported
[terminal](../guide/index.md#terminal-support).

## Next steps

Create [instructions](../extend/instructions.md), [commands](../extend/commands.md),
[skills](../extend/skills.md), or [plugins/packs](../extend/plugins.md). Code and shell
snippets from resources execute locally; only enable content you trust.
