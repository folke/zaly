# MCP servers

MCP servers give the agent access to tools from external services and local programs.

## Set up a server

Add an `mcp` entry to your [user `config.json` or project `.zaly/config.json`](./index.md#configuration-files). User servers and their tools are enabled by default. In a trusted project, enable project servers and their tools separately. Opening a disabled server does not connect it.

```json
{
  "$schema": "https://zaly.dev/schemas/config.schema.json",
  "mcp": {
    "linear": {
      "type": "http",
      "url": "https://mcp.linear.app/mcp"
    },
    "local-docs": {
      "type": "stdio",
      "command": "docs-mcp",
      "args": ["--stdio"]
    }
  },
  "resources": {
    ".": {
      "exclude": ["mcp/local-docs/tools/private_*"]
    }
  }
}
```

- **Streamable HTTP:** Set `url` to the server's MCP endpoint. Use optional `headers` for credentials or other request headers. Headers require HTTPS outside loopback.
- **stdio:** Set `command` to an installed executable and pass arguments separately in `args`. Zaly launches it without a shell, from the agent's working directory. Use `env` for extra environment variables.

Both `headers` and `env` support `$VAR` and `${VAR}` references. These values are
resolved once when connecting, not while loading config. Missing variables fail
the connection; resolved values are literal. These fields do not execute `!`
commands. Only connect to servers you trust. Local servers run with your user's privileges, outside Zaly's Bash sandbox and file permissions.

### Sign in to an HTTP server

For an OAuth server such as Linear, open `/mcp`, select the server, and choose **Sign in…**. If your browser is on a different machine, open the displayed URL there and paste the full callback URL into Zaly after signing in, even if the final page doesn't load.

Zaly uses a public OAuth client metadata document when the server supports it, or dynamic client registration otherwise. Follow the server's setup instructions for other authentication methods. A configured `Authorization` header takes precedence over OAuth.

## Manage servers and tools

Open **MCP Servers** in `/resources`, or run `/mcp` to show only servers. Press **Tab** to enable or disable a server and **Enter** to open its details. From there you can sign in or reconnect, and toggle individual tools or groups such as **Read-only**. Press **Esc** to return to the same server. Disabling a server preserves its tool selections.

In `/mcp`, the circle-marked **Project** and **User** rows toggle all servers in
that scope, not project trust. Empty scopes stay visible as **No MCP servers**,
without a toggle. An untrusted project shows **Not trusted**; enable trust in
`/resources` before choosing its servers.

Selections live alongside other resources in user config: `resources["."]` for user resources and `resources["<project .zaly path>"]` for project resources. Patterns in `include` and `exclude` match `mcp/<server>` or `mcp/<server>/tools/<original-tool-name>`; exclusions win over includes. A pattern like `mcp/*` selects servers, not tools. Special characters in names are percent-encoded as path segments. The picker takes over `include` and `exclude` for the resources being edited; `/mcp` preserves unrelated resource selections. [MCP action permissions](permissions.md#mcp-actions) still control whether a selected tool can be called and whether it requires approval.

Project definitions are available only when the [project is trusted](./index.md#project-trust). Plugin registrations appear under their plugin's scope, labeled with the plugin name. Project config overrides user config, which overrides plugin registrations; among plugins, the last registration wins. A disabled winner still shadows other definitions. Overridden entries remain visible but read-only, and selections never copy or merge server definitions.

## How the agent discovers tools

Ask Zaly for what you want done—for example, “Who am I signed in as on Linear?” You don't need to know the tool name or write a script.

The agent sees a short description and the available tool names for each server. It can search by task with `mcp_search` and get input and output types for specific tools with `mcp_inspect`. It doesn't load every tool schema into the prompt.

The agent calls tools through `mcp_run` (Code Mode), a JavaScript sandbox where it can combine calls and process results. Only what the script logs is returned to the model. Logging a resource link does not fetch it.

Zaly currently supports MCP tools, not resource browsing or reads, prompts, or subscriptions. It negotiates MCP `2026-07-28` and `2025-11-25`.
