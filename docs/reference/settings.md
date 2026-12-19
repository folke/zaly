# Settings

Generated from the configuration schema and default settings. CLI overrides trusted project settings, which override user settings and built-in defaults. See [configuration](../config/index.md).

Defaults for `system.npm` depend on the runtime: Bun under Bun, npm under Node. The default tool list includes `search`. Select a backend in the config editor under **Search Backend**, or set `search.provider` directly. The default, `auto`, checks Exa (`EXA_API_KEY`), Brave (`BRAVE_API_KEY`), Tavily (`TAVILY_API_KEY`), and Firecrawl (`FIRECRAWL_API_KEY`) in that order. Setting a provider’s environment variable is enough to enable it in `auto` mode. If no provider can be selected, `search` shows setup instructions without sending a request. Keep API keys in environment variables or the user credential store rather than in project files. Exa uses Lite search with cached highlights; an explicit `freshness` filter limits publication dates. Tavily uses Basic search and returns up to 20 sources. Firecrawl uses Search Highlights without scraping result pages.

<!-- settings:start -->
## `keymap`

**Type:** `object`

Values:

```json
{
  "anyOf": [
    {
      "type": "string"
    },
    {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  ]
}
```

## `trust`

**Type:** `"always" | "never" | "ask"`

Whether to trust the project config. Defaults to "ask".

**Default:** `"ask"`

## `editor`

**Type:** `string`

External editor command for Ctrl+G. Set in user config; defaults to $EDITOR, then $VISUAL.

## `model`

**Type:** `string`

Default model to use for the agent.

## `reasoning`

**Type:** `"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"`

Default reasoning effort.

**Default:** `"medium"`

## `tools`

**Type:** `Array<string>`

**Default:** `["*"]`

## `search`

**Type:** `object`

Backend configuration for the web search tool.

## `search.provider`

**Type:** `string`

Name of a registered search provider.

**Default:** `"auto"`

## `search.apiKey`

**Type:** `string | object`

## `ui`

**Type:** `object`

## `ui.mode`

**Type:** `"scrollback" | "fullscreen"`

Terminal display mode. Scrollback preserves terminal history/search; fullscreen uses an alternate screen with a fixed footer.

**Default:** `"fullscreen"`

## `ui.copyOnSelect`

**Type:** `boolean`

**Default:** `true`

## `ui.collapsedTools`

**Type:** `Array<string>`

Tools whose result body should be hidden in the UI.

**Default:** `["read"]`

## `ui.images`

**Type:** `boolean`

Render images, if supported by the terminal

**Default:** `true`

## `ui.listHeight`

**Type:** `number`

Maximum number of visible rows in selection lists, like pickers and autocomplete.

**Default:** `10`

## `ui.reasoning`

**Type:** `boolean`

Whether to show the reasoning trace in the UI.

**Default:** `true`

## `ui.theme`

**Type:** `string`

Theme name or path to custom theme file

**Default:** `"tokyonight-moon"`

## `ui.shiki`

**Type:** `"auto" | "andromeeda" | "aurora-x" | "ayu-dark" | "ayu-light" | "ayu-mirage" | "catppuccin-frappe" | "catppuccin-latte" | "catppuccin-macchiato" | "catppuccin-mocha" | "dark-plus" | "dracula" | "dracula-soft" | "everforest-dark" | "everforest-light" | "github-dark" | "github-dark-default" | "github-dark-dimmed" | "github-dark-high-contrast" | "github-light" | "github-light-default" | "github-light-high-contrast" | "gruvbox-dark-hard" | "gruvbox-dark-medium" | "gruvbox-dark-soft" | "gruvbox-light-hard" | "gruvbox-light-medium" | "gruvbox-light-soft" | "horizon" | "horizon-bright" | "houston" | "kanagawa-dragon" | "kanagawa-lotus" | "kanagawa-wave" | "laserwave" | "light-plus" | "material-theme" | "material-theme-darker" | "material-theme-lighter" | "material-theme-ocean" | "material-theme-palenight" | "min-dark" | "min-light" | "monokai" | "night-owl" | "night-owl-light" | "nord" | "one-dark-pro" | "one-light" | "plastic" | "poimandres" | "red" | "rose-pine" | "rose-pine-dawn" | "rose-pine-moon" | "slack-dark" | "slack-ochin" | "snazzy-light" | "solarized-dark" | "solarized-light" | "synthwave-84" | "tokyo-night" | "vesper" | "vitesse-black" | "vitesse-dark" | "vitesse-light"`

Syntax highlighting: auto uses the theme's Shiki counterpart or generates from its syntax slots; a bundled name overrides it.

**Default:** `"auto"`

## `ui.sessionTree`

**Type:** `Array<"assistant" | "reasoning" | "tools" | "system">`

What messages to show in the session tree. Defaults to assistant, reasoning, and tools.

**Default:** `["assistant","reasoning","tools"]`

## `ui.transparent`

**Type:** `boolean`

Make the background transparent. Defaults to false.

**Default:** `false`

## `ui.treeHeight`

**Type:** `number`

Maximum number of visible rows in the session tree.

**Default:** `30`

## `ui.footer`

**Type:** `object`

## `ui.footer.left`

**Type:** `Array<string>`

**Default:** `["spinner zaly","status","scroll","tasks","cwd branch","context","usage","*"]`

## `ui.footer.right`

**Type:** `Array<string>`

**Default:** `["model reasoning"]`

## `ui.header`

**Type:** `Array<string>`

**Default:** `["logo welcome","*"]`

## `skills`

**Type:** `object`

## `skills.enabled`

**Type:** `boolean`

Allow skills to be used by the agent. Defaults to true.

**Default:** `true`

## `skills.actions`

**Type:** `boolean`

Show skill actions. Defaults to true.

**Default:** `true`

## `skills.actionPrefix`

**Type:** `string`

Prefix for command actions. Defaults to `skill:`, e.g `/skill:SKILL_NAME`

**Default:** `"skill:"`

## `commands`

**Type:** `object`

## `commands.actionPrefix`

**Type:** `string`

Prefix for command actions. Defaults to ``

**Default:** `""`

## `commands.bash`

**Type:** `boolean`

Allow bash execution in commands. Defaults to true.

**Default:** `true`

## `commands.expr`

**Type:** `boolean`

Allow js expressions in command templates. Defaults to true.

**Default:** `true`

## `compaction`

**Type:** `object`

## `compaction.backgroundEnabled`

**Type:** `boolean`

Start automatic compaction without pausing the foreground agent.

**Default:** `true`

## `compaction.backgroundThreshold`

**Type:** `number`

Context ratio at which background compaction starts.

**Default:** `0.9`

## `compaction.enabled`

**Type:** `boolean`

Enable automatic compaction when context is full

**Default:** `true`

## `compaction.keepTokens`

**Type:** `number`

Existing messages up to this many tokens will be preserved in the context

**Default:** `20000`

## `compaction.reasoning`

**Type:** `"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"`

Reasoning effort for the compaction summary

**Default:** `"medium"`

## `compaction.summaryTokens`

**Type:** `number`

Maximum number of tokens to use for the generated summary

**Default:** `10000`

## `compaction.threshold`

**Type:** `number`

Context ratio at which the agent waits for compaction before continuing.

**Default:** `0.95`

## `masking`

**Type:** `object`

## `masking.enabled`

**Type:** `boolean`

Whether to enable masking. Defaults to true.

**Default:** `true`

## `masking.minTokens`

**Type:** `number`

Don't mask tool-result parts whose original content is shorter than this (estimated tokens). Skips tiny "ok"-style success messages where the stub would be larger than the original. Doesn't apply to attachments (always worth masking).

**Default:** `50`

## `masking.keepTurns`

**Type:** `number`

How many turns to keep in the tail of the conversation, regardless of score. Defaults to 20.

**Default:** `40`

## `masking.delta`

**Type:** `number`

How far above the target ratio to trigger a new masking pass. Defaults to 0.25 (25%).

**Default:** `0.25`

## `masking.target`

**Type:** `number`

Target ratio of used/limit tokens to reach by masking. Defaults to 0.5 (50%).

**Default:** `0.5`

## `permissions`

**Type:** `object`

## `permissions.preset`

**Type:** `"strict" | "readonly" | "permissive" | "yolo"`

Permissions preset to use. Defaults to "permissive".

**Default:** `"permissive"`

## `permissions.bash`

**Type:** `object`

## `permissions.bash.allow`

**Type:** `Array<string>`

## `permissions.bash.deny`

**Type:** `Array<string>`

## `permissions.mcp`

**Type:** `object`

Allow or deny MCP actions by their namespace.functionName.

## `permissions.mcp.tools`

**Type:** `object`

## `permissions.mcp.tools.allow`

**Type:** `Array<string>`

## `permissions.mcp.tools.deny`

**Type:** `Array<string>`

## `permissions.network`

**Type:** `object`

## `permissions.network.allow`

**Type:** `Array<string>`

## `permissions.network.deny`

**Type:** `Array<string>`

## `permissions.read`

**Type:** `object`

## `permissions.read.allow`

**Type:** `Array<string>`

## `permissions.read.deny`

**Type:** `Array<string>`

## `permissions.write`

**Type:** `object`

## `permissions.write.allow`

**Type:** `Array<string>`

## `permissions.write.deny`

**Type:** `Array<string>`

## `packs`

**Type:** `Array<string>`

Resource packs declared by this config.

## `resources`

**Type:** `object`

Resource configuration for zaly.

Values:

```json
{
  "type": "object",
  "properties": {
    "enabled": {
      "type": "boolean",
      "description": "Whether the pack is active. User packs default on; project packs default off."
    },
    "include": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "When set, only include the resources, matching these paths/globs from the plugin."
    },
    "exclude": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "When set, exclude the resources, matching these paths/globs from the plugin. Add a resource type to the exclude list to disable that resource type. For example, `[\"skills\"]` will disable all skills from the plugin. Exclude is applied after include."
    },
    "default": {
      "type": "boolean",
      "description": "When no include list is set, whether to load resources that are not excluded. Defaults to true for declared packs and user resources. Loose project resources require an include list."
    }
  },
  "additionalProperties": false
}
```

## `bash`

**Type:** `object`

## `bash.env`

**Type:** `object`

Additional environment variables to set when running bash commands.

**Default:** `{}`

Values:

```json
{
  "type": "string"
}
```

## `system`

**Type:** `object`

## `system.bash`

**Type:** `Array<string>`

Command used by the bash tool.

## `system.git`

**Type:** `Array<string>`

Command used for git packs.

**Default:** `["git"]`

## `system.npm`

**Type:** `Array<string>`

Package manager command used for npm packs.

**Default:** runtime-dependent

## `mcp`

**Type:** `object`

MCP server definitions. A higher-priority config replaces the entire definition of a server with the same name.

Values:

```json
{
  "anyOf": [
    {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "stdio"
        },
        "command": {
          "type": "string"
        },
        "args": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "description": {
          "type": "string",
          "description": "One sentence description of what this server is for. If not set, the server's instructions is used instead."
        },
        "enabled": {
          "type": "boolean",
          "description": "Enable this server. Defaults to true."
        },
        "tools": {
          "$ref": "#/definitions/McpResourceFilter",
          "description": "Filter advertised tool names. Defaults to all tools on an enabled server."
        }
      },
      "required": [
        "command",
        "type"
      ]
    },
    {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "http"
        },
        "url": {
          "type": "string"
        },
        "headers": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "description": {
          "type": "string",
          "description": "One sentence description of what this server is for. If not set, the server's instructions is used instead."
        },
        "enabled": {
          "type": "boolean",
          "description": "Enable this server. Defaults to true."
        },
        "tools": {
          "$ref": "#/definitions/McpResourceFilter",
          "description": "Filter advertised tool names. Defaults to all tools on an enabled server."
        }
      },
      "required": [
        "type",
        "url"
      ]
    }
  ]
}
```

## `$schema`

**Type:** `string`

## Permission presets

### strict

Ask before reading or writing files.


```json
{}
```

### readonly

Allow reads except protected credentials. Ask before writes and unapproved network access.


```json
{
  "read": {
    "allow": [
      "*"
    ]
  }
}
```

### permissive

Allow reads except protected credentials and allow workspace writes. Ask before other writes and unapproved network access.


```json
{
  "read": {
    "allow": [
      "*"
    ]
  },
  "write": {
    "allow": [
      "."
    ]
  }
}
```

### yolo

Allow any file access unless overridden by an explicit rule.


```json
{
  "mcp": {
    "tools": {
      "allow": [
        "*"
      ]
    }
  },
  "network": {
    "allow": [
      "*"
    ]
  },
  "read": {
    "allow": [
      "*"
    ]
  },
  "write": {
    "allow": [
      "*"
    ]
  }
}
```
<!-- settings:end -->
