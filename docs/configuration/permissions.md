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

| Preset       | File policy                                             |
| ------------ | ------------------------------------------------------- |
| `strict`     | Ask before file access.                                 |
| `readonly`   | Allow all workspace reads; ask before writes.           |
| `permissive` | Default: allow all workspace reads and writes.          |
| `yolo`       | Allow file access unless an explicit rule overrides it. |

`find` and `grep` check requested starting paths and resolved symlink targets.
They don't follow symlinks during recursive search. The Bash tool uses an OS
sandbox, but plugins and other in-process tools do not run inside it.

::: danger Yolo
`zaly --yolo` allows file access without prompting and disables Bash sandboxing
when no explicit denies are configured. Explicit denies still apply. Stopping
the agent does not undo side effects.
:::

## Rules

```json
{
  "permissions": {
    "preset": "readonly",
    "read": { "deny": ["secrets", ".env", "~/.ssh"] },
    "write": { "allow": ["docs"], "deny": ["docs/generated"] }
  }
}
```

Read and write rules are separate. A deny wins even if a more specific allow
matches. Paths are literal and cover their descendants: `.` covers a whole
workspace, `docs` and `./docs` are workspace-relative, `~/docs` is home-relative,
and `/docs` is absolute. Relative rules apply to each workspace root. The
primary root is the Git worktree root, or the starting directory outside a worktree.

Legacy `permissions.allow`, `permissions.deny`, and `permissions.ask` lists,
including rules like `write(/docs/**)`, are rejected. For example, migrate that
rule to `permissions.write.allow: ["docs"]`. Globs and `//` paths are not supported.

Use the [generated settings reference](../reference/settings.md#permission-presets)
for exact preset descriptions and current rule lists. Start with a preset rather
than copying a large allow list that will become stale.

## Sensitive files

Workspace grants include dotfiles. Put `.env` in `permissions.read.deny` to
block reads of that file in each workspace. A missing grant can prompt for
approval; a deny cannot. `edit` and overwriting a file with `write` require
read access too, because those tools inspect the original contents.

## Bash sandbox

On Linux and macOS, the Bash tool uses the bundled Sandbox Runtime library.
Linux requires `bubblewrap`, `socat`, and `rg`; the kernel must also permit the
namespaces the sandbox uses. macOS uses the system sandbox. There is no
unrestricted fallback if sandbox setup fails or the platform is unsupported.

Bash hides `/home` on Linux or `/Users` on macOS, and the actual home directory
if different. It reopens granted read paths and selected runtime files. This is
not a workspace-only read sandbox: paths outside those home directories remain
readable unless explicitly denied. On Linux, SRT applies read masks to paths
that exist at launch; a denied path created afterward may not be masked in
that invocation.

Writes need a grant or must target the command's scratch space. `readonly`
doesn't grant workspace writes; `permissive` does. `strict` needs an explicit
read grant for the working directory to start Bash. Network access is blocked,
and child processes receive only a small allowlist of environment variables.

## Recursive search

The agent's `find` and `grep` require ripgrep (`rg`) on `PATH`. Explicit paths
are checked before launching `rg`; denied files and directories under an allowed
root are excluded by ripgrep itself, after user-supplied globs. Recursive search
doesn't follow symlinks or use SRT. Ripgrep still reads ignore files for traversal
metadata, even when they are excluded from search results.

## Project code and extensions

Plugins and command-template shell snippets run code locally. Install or enable
only resources you trust; agent tool approval is not a general sandbox around
arbitrary extensions. See [commands](../extend/commands.md) and [plugins](../extend/plugins.md).
