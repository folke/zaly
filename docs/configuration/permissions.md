# Permissions

File permissions decide whether structured file operations are allowed, denied,
or need your approval. They are separate from the set of enabled tools and from
instructions such as “don't edit files.” Review the actual request before
approving it.

## Presets

Select a preset in configuration or for one invocation:

```sh
zaly --permission readonly
```

| Preset       | File policy                                                      |
| ------------ | ---------------------------------------------------------------- |
| `strict`     | Ask before file access.                                          |
| `readonly`   | Allow ordinary workspace reads; ask before writes.               |
| `permissive` | Default: allow ordinary workspace reads and non-sensitive writes. |
| `yolo`       | Allow file access unless an explicit rule overrides it.           |

These presets are **not a sandbox**. Bash runs with the host user's privileges
and is not governed by these rules. Search tools check their starting paths;
that check does not confine the recursive search to approved descendants.

::: danger Yolo
`zaly --yolo` allows file access without prompting unless an explicit rule
says otherwise. Stopping the agent does not undo side effects.
:::

## Rules

```json
{
  "permissions": {
    "preset": "readonly",
    "allow": ["write(/docs/**)"],
    "deny": ["read(/secrets/**)"]
  }
}
```

Rules address file access: `read(pattern)` or `write(pattern)`. Existing `bash(…)`
and `tool(…)` rules are no longer enforced.

Use the [generated settings reference](../reference/settings.md#permission-presets)
for exact preset descriptions and current rule lists. Start with a preset rather
than copying a large allow list that will become stale.

## Sensitive files

Paths that look potentially sensitive—such as `.env`, `.ssh/config`, `.npmrc`,
`.git/config`, or files under `secrets/`—require confirmation in `strict`,
`readonly`, and `permissive`. Being inside a workspace or covered by a preset's
ordinary write allowance does not bypass this check. The prompt distinguishes
reading from writing and offers a rule for that specific file.

Explicit user rules take precedence, including rules added through an approval
prompt. For example, `read(~/.ssh/config)` can allow reading your SSH configuration
without allowing access to private keys. Sensitive files are allowed without
prompts under `yolo`, unless an explicit user rule requires confirmation or denies
access. Without an approval callback, requests that need confirmation fail rather
than being silently allowed.

This is a path-based warning heuristic, not a sandbox or a guarantee that other
files and commands cannot expose secrets.

## Project code and extensions

Plugins and command-template shell snippets run code locally. Install or enable
only resources you trust; agent tool approval is not a general sandbox around
arbitrary extensions. See [commands](../extend/commands.md) and [plugins](../extend/plugins.md).
