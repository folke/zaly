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

| Preset       | File policy                                                                                |
| ------------ | ------------------------------------------------------------------------------------------ |
| `readonly`   | Read except protected credentials; ask before writes.                                      |
| `permissive` | Default: read except protected credentials; allow workspace, temp, and cache/state writes. |
| `yolo`       | Allow file access unless an explicit rule overrides it.                                    |

All presets allow reads except for explicit read denies; `readonly` and
`permissive` also protect known credential stores. Customize read restrictions
with `permissions.read.deny`—a narrower `read.allow` list does not restrict reads.

Permissive also allows writes to common cache/state locations, including
`~/.cache`, `~/.local/state`, and package caches for Bun, npm, Cargo, Go,
Gradle, Maven, pnpm, Yarn, NuGet, Ivy, and Ruby. Standard XDG and tool-specific
environment overrides are respected. This does not grant writes to whole tool
installations or their configuration files; explicit denies still win.

Permissive also allows writes to `/tmp` on Unix and the platform's normal temp
directory, respecting `TMPDIR`/`TMP`/`TEMP` as appropriate. Bash preserves the
normal temporary directory when policy permits it, so files there can be reused
by later Bash commands. These are shared host directories, not session-isolated
mounts, and Zaly does not remove their contents after each command. Restricted
policies retain a disposable per-command scratch directory when the normal temp
directory is not writable under their rules.

Restricted presets deny reads and writes of the local auth files for Zaly, Claude Code,
Codex, and OpenCode. Other credentials, such as SSH keys, GitHub CLI tokens,
AWS credentials, and `~/.netrc`, are not denied by default. Add explicit read
denies for any other credential paths you want to protect.

`find` and `grep` check requested starting paths and resolved symlink targets.
They don't follow symlinks during recursive search. The Bash tool uses an OS
sandbox, but plugins and other in-process tools do not run inside it.

::: danger Yolo
`zaly --yolo` allows file access without prompting and disables Bash sandboxing
when no explicit file denies or network rules are configured. Explicit denies still apply. Stopping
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
matches. Paths are literal and cover their descendants. Relative paths in both
user and project settings start at the parent of the nearest `.zaly` directory.
With `/repo/apps/web/.zaly/config.json`, `.` means `/repo/apps/web`, `docs` means
`/repo/apps/web/docs`, and `../shared` means `/repo/apps/shared`. A user rule
such as `read.deny: [".env"]` protects `.env` at that base in each project.
Without a `.zaly` directory, the base is the Git worktree root or the starting
directory outside Git. `~/docs` is home-relative, and `/docs` is absolute.
User and project allow and deny lists are combined, so a project grant cannot
override a user deny. Parent `.zaly` configs are not inherited. Reads are allowed
by default, so `read.allow` lists are unnecessary and cannot override read denies.
The built-in `yolo` preset uses `*` to allow writes anywhere.

On Linux, Bash write-deny rules protect paths that exist when the sandbox is
prepared. Missing denied paths are not created as mount-point placeholders and
can be created and modified during that invocation if their parent is writable.
A later invocation protects them once they exist; already-running sandboxes do
not gain that protection retroactively. This applies to automatic protections
and explicit write denies, not to the file tools' permission checks. Existing
read-denied paths remain masked.

Use `permissions.read.deny` for read restrictions and
`permissions.write.allow`/`permissions.write.deny` for write rules. Paths are
literal; globs and `//` paths are not supported.

Use the [generated settings reference](../reference/settings.md#permission-presets)
for exact preset descriptions and current rule lists. Start with a preset rather
than copying a large allow list that will become stale.

## Session output

Saved Bash output lives under `bash/` and fetched content under `fetch/` in the
session directory. These files follow the normal read policy: all presets can
read them unless an explicit read deny applies. There is no session-specific
exception that overrides a user deny.

## Project configuration

Restricted presets ask before writing to the project's `.zaly` directory, even
when the surrounding workspace is writable. Approval covers the whole directory
for the current turn, so Zaly can update configuration and project plugins without
asking for each file. The same approval applies to Bash.

To allow this persistently, explicitly add `.zaly` to `permissions.write.allow`.
A broader workspace grant does not bypass this protection, and explicit write
denies still win. The Linux Bash exception for nonexistent paths described above
also applies to a missing `.zaly` directory. Ordinary config reads follow the
preset's normal read rules.

## Sensitive files

Known credential stores, including Zaly's `auth.json` and `mcp-auth.json`, are
read- and write-protected under restricted presets. Other home directory files can be read
under `readonly` and `permissive` unless you explicitly deny them. Put paths such
as `~/.ssh` or `.env` in `permissions.read.deny` to block those reads. A missing
grant can prompt for approval; a deny cannot. `edit` and overwriting a file with
`write` require read access too, because those tools inspect the original contents.

## Network rules

`permissions.network` applies to both `fetch` and sandboxed Bash. Use a host,
a subdomain pattern such as `*.example.com`, or `*`. Append `:port` to restrict
a rule to that destination port; without a port, it matches all ports. For
`fetch`, omitted URL ports mean 80 for HTTP and 443 for HTTPS. Each new destination in a redirect chain is checked before the request is sent.
Rules don’t match URL paths or HTTP methods.

Denies win, then allows, and otherwise Zaly asks. Without an approval handler,
unmatched destinations are blocked. Only `yolo` allows all destinations by
default. Set `network.deny: ["*"]` to block all destinations without prompting.
Bash uses SRT's proxy, which also applies its own restrictions on resolved
addresses. Configured web search providers are not subject to these rules.

Unix-domain sockets are allowed without extra configuration. Creating a filesystem
socket still requires write access to its directory; connecting to an existing
socket does not necessarily require directory-write permission. Unix sockets are
not filtered by host/port rules and can expose local services such as SSH/GPG
agents or Docker. With the current Linux backend, allowing Unix sockets also
disables structured sandbox-violation reports; filesystem restrictions still
apply and denied operations return normal command errors.

## MCP actions

```json
{
  "permissions": {
    "mcp": {
      "tools": {
        "allow": ["home_assistant.ha_get_state"],
        "deny": ["home_assistant.ha_restart"]
      }
    }
  }
}
```

Rules match callable action names (`namespace.functionName`) and support globs such as `home_assistant.ha_get_*`. Denies win over allows, including under `yolo`. Denied actions are hidden from the agent and cannot run. Unmatched actions require approval under `readonly` and `permissive`; `yolo` allows them. These rules do not override the server's tool filters or enablement.

## Approvals

**Allow for this turn** grants the requested access until the turn ends. For MCP, the grant covers only the exact action. Outside a turn, **Allow once** approves only the pending operation. **Always allow** saves a rule in
the project’s `.zaly/config.json`, typically for the containing directory or
network destination. For an external Git worktree, the dialog can also suggest its root.
Saving a project rule requires [project trust](./index.md#project-trust).

The agent can use `request_permission` to ask for a file path or a concrete
network destination such as `registry.npmjs.org:443`. A temporary approval
lasts through the current turn. A network grant applies to matching `fetch`
calls and Bash commands launched during that turn, not to already-running
commands. Explicit denies still win. Approval never retries a command automatically.

Restricted presets protect project settings, shell startup files, editor and
agent configuration directories, and Git hooks and config from writes. These
protections apply to both file tools and sandboxed Bash, even if a write grant
otherwise covers the path. Preset writes use the Git worktree root (or the
starting directory outside Git), but the selected `.zaly` stays protected even
when it is nested inside that root. Bash can have additional SRT protections.

## Bash sandbox

On Linux and macOS, the Bash tool uses the bundled Sandbox Runtime library.
Linux requires `bubblewrap`, `socat`, and `rg`; the kernel must also permit the
namespaces the sandbox uses. macOS uses the system sandbox. If sandbox setup
fails on either platform, the command does not run.

::: info Sandbox placeholder files
On Linux, commands such as `ls` or `git status` may show unexpected entries like
`.bashrc`, `.gitconfig`, `.vscode`, or `.mcp.json` inside the sandbox. These are
mounts/placeholders used by the upstream Sandbox Runtime to protect those paths,
not project files created by the agent. A directory name can even appear as a file.

Don't commit these entries or manually delete their mount points while sandboxed
commands are running. Temporary backing files are cleaned up after the relevant
sandboxes stop. If unsure, check from your normal terminal once those commands
have finished. This behavior is shared with other Sandbox Runtime clients.
:::

On Windows, zaly asks before running Bash without isolation under a restricted
preset. You can allow Bash for the current turn or always allow it in the project.
The persistent choice is saved as `permissions.bash.allow` in project config.
Headless runs require an existing grant or the unrestricted preset.
File and network rules cannot be enforced inside an unsandboxed Bash process;
permissions for other tools are unchanged.

Sandboxed Bash can read anywhere except protected credential paths and explicit
read denies. A read deny on the working directory prevents Bash from starting.
On Linux, SRT applies read masks to paths that exist at launch; a denied path
created afterward may not be masked in that invocation.

Writes need a grant or must target the command's scratch space. `readonly`
doesn't grant workspace writes; `permissive` does.

Bash starts with the environment inherited when Zaly launched, then applies
`bash.env` from user and trusted project settings. Variables loaded from
Zaly’s user configuration `.env` are not passed to Bash unless explicitly
forwarded through `bash.env` (see [API key configuration](models.md#api-key)). The sandbox
preserves the normal temp directory when the write policy allows it, otherwise
sets `TMPDIR` to disposable command scratch space. `GIT_OPTIONAL_LOCKS` is set to `0`.
File read rules do not hide secrets already present in the environment.

When Bash can write to the project root, its `.git` directory is also an
explicit write root so Git can update the index. Git hooks and config remain
protected. This does not follow `.git` symlinks or worktree pointer files.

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
