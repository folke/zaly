# MCP servers

Add an `mcp` section to your [user `config.json` or project `.zaly/config.json`](./index.md#configuration-files). Project definitions are only available after you approve that revision of the project config in `/resources --project`. A project definition with the same name as a user definition replaces it entirely; it never inherits the user's headers or environment variables. Enabled servers connect when Zaly first needs the MCP catalog for the agent or `/mcp`, not during startup. The agent sees a short description and the enabled tool names for each server.

```json
{
  "$schema": "https://zaly.dev/schemas/config.schema.json",
  "mcp": {
    "local-docs": {
      "type": "stdio",
      "command": "docs-mcp",
      "args": ["--stdio"],
      "enabled": true,
      "tools": { "include": ["get_*"] }
    },
    "hosted-docs": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_MCP_TOKEN}" }
    }
  }
}
```

- **stdio:** Set `command` to an installed executable and pass arguments separately in `args`. Zaly launches the command without a shell, from the agent's working directory. Use `env` for additional environment variables.
- **Streamable HTTP:** Set `url` to the server's MCP endpoint and supply optional `headers`. Headers require HTTPS outside loopback. `env` and `headers` support `${VAR}` references.

Servers are disabled by default. An enabled server exposes all tools unless filtered. `tools.include` and `tools.exclude` match original tool names and support globs; exclusions win. Use `tools.enabled: false` to turn off the whole category.

Run `/mcp` to manage servers and tools. Press **Enter** on a server to open its resource picker, **Tab** to toggle a row, and **Esc** to save. Editing individual tools saves an explicit `include` list. Server and category toggles preserve the existing filter.

`/mcp` also shows servers registered by plugins. Project config overrides user config, and either overrides a plugin definition with the same ID. If multiple plugins register the same ID, the last registration wins. Overridden entries remain visible but cannot be used. Editing an active plugin definition saves a user config override.

For HTTP servers that require OAuth, open the server in `/mcp` and choose **Sign in…**. If the browser is on a different machine, open the displayed authorization URL there and paste the full callback URL into Zaly after signing in, even if the final page fails to load. Signing in does not enable a disabled server. A configured `Authorization` header takes precedence over OAuth.

Zaly currently uses dynamic client registration. Servers that require a pre-registered app, such as GitHub’s hosted MCP server, can instead use an `Authorization` header if they support personal access tokens. For GitHub, set it to `Bearer ${GITHUB_MCP_TOKEN}` and put the token in your Zaly `.env`.

When an MCP server is enabled, use `mcp_search` to find callable aliases, `mcp_inspect` for their schemas, and `mcp_run({ code })` to call them directly, e.g. `await home_assistant.ha_get_skill_guide({})`. Tools are available only in the JavaScript sandbox. [MCP action permissions](permissions.md#mcp-actions) control which tools the agent can see and which calls require approval. Only `console.log()` output reaches the model; logging a resource link does not fetch it.

`mcp_search` returns up to 3 ranked matches by default, or up to 30 when `query` is omitted or blank. Set `limit` (1–30) to override the page size and `offset` to skip matches. `total` counts all matches before pagination. The top 3 ranked matches prefer descriptions; other entries prefer titles.

Zaly negotiates MCP `2026-07-28` and `2025-11-25`.

Only connect to servers you trust. A local MCP server runs with your user's privileges and is **not** contained by Zaly's Bash sandbox or file permissions. Zaly does not install servers for you.
