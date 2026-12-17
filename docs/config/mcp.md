# MCP servers

MCP servers give the agent access to tools from external services and local programs.

## Set up a server

Add an `mcp` entry to your [user `config.json` or project `.zaly/config.json`](./index.md#configuration-files). Servers are **enabled by default**; set `"enabled": false` to keep a definition without activating it. Zaly connects when the agent or `/mcp` first needs the server, not during startup.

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
      "args": ["--stdio"],
      "tools": { "include": ["get_*"] }
    }
  }
}
```

- **Streamable HTTP:** Set `url` to the server's MCP endpoint. Use optional `headers` for credentials or other request headers. Headers require HTTPS outside loopback.
- **stdio:** Set `command` to an installed executable and pass arguments separately in `args`. Zaly launches it without a shell, from the agent's working directory. Use `env` for extra environment variables.

Both `headers` and `env` support `${VAR}` references. Only connect to servers you trust. Local servers run with your user's privileges, outside Zaly's Bash sandbox and file permissions.

### Sign in to an HTTP server

For an OAuth server such as Linear, open `/mcp`, select the server, and choose **Sign in…**. If your browser is on a different machine, open the displayed URL there and paste the full callback URL into Zaly after signing in, even if the final page doesn't load.

Zaly uses a public OAuth client metadata document when the server supports it, or dynamic client registration otherwise. Follow the server's setup instructions for other authentication methods. A configured `Authorization` header takes precedence over OAuth.

## Manage servers and tools

In `/mcp`, press **Enter** to open a server, **Tab** to toggle a row, and **Esc** to save. You can turn off the whole Tools category without losing your selection. Under **Tools**, rows such as **Read-only** toggle all tools with that server-provided hint. The picker saves only the resulting tool selection as an `include` list, not the hints.

In config, `tools.include` and `tools.exclude` match original tool names and support globs; exclusions win. Use `tools.enabled: false` to turn off all tools for a server. [MCP action permissions](permissions.md#mcp-actions) separately control which exposed tools the agent can see and which calls require approval.

Project definitions are available after you approve that revision of the project config in `/resources --project`. Project config overrides user config, which overrides plugin definitions. The winning entry replaces the entire definition, even when disabled; it never inherits headers or environment variables from another entry. When plugins share an ID, the last registration wins. `/mcp` shows overridden entries as read-only. Editing an active plugin definition saves a user config override.

## How the agent discovers tools

Ask Zaly for what you want done—for example, “Who am I signed in as on Linear?” You don't need to know the tool name or write a script.

The agent sees a short description and the available tool names for each server. It can search by task with `mcp_search` and get input and output types for specific tools with `mcp_inspect`. It doesn't load every tool schema into the prompt.

The agent calls tools through `mcp_run` (Code Mode), a JavaScript sandbox where it can combine calls and process results. Only what the script logs is returned to the model. Logging a resource link does not fetch it.

Zaly currently supports MCP tools, not resource browsing or reads, prompts, or subscriptions. It negotiates MCP `2026-07-28` and `2025-11-25`.
