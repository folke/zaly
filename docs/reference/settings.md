---
outline: [2, 3]
---

# Settings

Generated from the configuration schema and default settings. Types use TypeScript notation for readability; configuration files are JSON. CLI overrides trusted project settings, which override user settings and built-in defaults. See [configuration](../config/index.md).

Defaults for `system.npm` depend on the runtime: Bun under Bun, npm under Node. The default tool list includes `search`. Select a backend in the config editor under **Search Backend**, or set `search.provider` directly. The default, `auto`, checks Exa (`EXA_API_KEY`), Brave (`BRAVE_API_KEY`), Tavily (`TAVILY_API_KEY`), and Firecrawl (`FIRECRAWL_API_KEY`) in that order. Setting a provider’s environment variable is enough to enable it in `auto` mode. If no provider can be selected, `search` shows setup instructions without sending a request. Keep search API keys in environment variables or user config rather than in project files. Exa uses Lite search with cached highlights; an explicit `freshness` filter limits publication dates. Tavily uses Basic search and returns up to 20 sources. Firecrawl uses Search Highlights without scraping result pages.

<!-- settings:start -->
## `keymap`

```ts
keymap?: Record<string, string | Array<string> | ActionKeySpec>;
```

Types: [`ActionKeySpec`](#type-actionkeyspec)

## `trust`

```ts
trust?: "always" | "never" | "ask";
```

Whether to trust the project config. Defaults to "ask".

**Default:** `"ask"`

## `editor`

```ts
editor?: string;
```

External editor command for Ctrl+G. Set in user config; defaults to $EDITOR, then $VISUAL.

## `model`

```ts
model?: string;
```

Default model to use for the agent.

## `reasoning`

```ts
reasoning?: ReasoningEffort;
```

Types: [`ReasoningEffort`](#type-reasoningeffort)

Default reasoning effort.

**Default:** `"medium"`

## `tools`

```ts
tools?: Array<string>;
```

**Default:** `["*"]`

## `search`

```ts
search?: SearchOptions;
```

Types: [`SearchOptions`](#type-searchoptions)

Backend configuration for the web search tool.

### `search.provider`

```ts
provider?: string;
```

Name of a registered search provider.

**Default:** `"auto"`

### `search.apiKey`

```ts
apiKey?: string | Record<string, string>;
```

## `ui`

```ts
ui?: {
  renderer?: "scrollback" | "fullscreen";
  views?: object;
  viewCycle?: Array<string>;
  copyOnSelect?: boolean;
  images?: boolean;
  listHeight?: number;
  theme?: string;
  shiki?: ShikiSelection;
  sessionTree?: Array<"assistant" | "reasoning" | "tools" | "system">;
  transparent?: boolean;
  treeHeight?: number;
  footer?: object;
  header?: Array<string>;
};
```

Types: [`Simplify<DeepPartial<StreamView>>`](#type-simplify-deeppartial-streamview--), [`ShikiSelection`](#type-shikiselection)

### `ui.renderer`

```ts
renderer?: "scrollback" | "fullscreen";
```

Terminal display mode. Scrollback preserves terminal history/search; fullscreen uses an alternate screen with a fixed footer.

**Default:** `"fullscreen"`

### `ui.views`

```ts
views?: Record<string, never>;
```

Types: [`Simplify<DeepPartial<StreamView>>`](#type-simplify-deeppartial-streamview--)

### `ui.viewCycle`

```ts
viewCycle?: Array<string>;
```

Order of views cycled with Ctrl+o. The first view is the default

**Default:** `["preview","full","compact"]`

### `ui.copyOnSelect`

```ts
copyOnSelect?: boolean;
```

**Default:** `true`

### `ui.images`

```ts
images?: boolean;
```

Render images, if supported by the terminal

**Default:** `true`

### `ui.listHeight`

```ts
listHeight?: number;
```

Maximum number of visible rows in selection lists, like pickers and autocomplete.

**Default:** `10`

### `ui.theme`

```ts
theme?: string;
```

Theme name or path to custom theme file

**Default:** `"tokyonight-moon"`

### `ui.shiki`

```ts
shiki?: ShikiSelection;
```

Types: [`ShikiSelection`](#type-shikiselection)

Syntax highlighting: auto uses the theme's Shiki counterpart or generates from its syntax slots; a bundled name overrides it.

**Default:** `"auto"`

### `ui.sessionTree`

```ts
sessionTree?: Array<"assistant" | "reasoning" | "tools" | "system">;
```

What messages to show in the session tree. Defaults to assistant, reasoning, and tools.

**Default:** `["assistant","reasoning","tools"]`

### `ui.transparent`

```ts
transparent?: boolean;
```

Make the background transparent. Defaults to false.

**Default:** `false`

### `ui.treeHeight`

```ts
treeHeight?: number;
```

Maximum number of visible rows in the session tree.

**Default:** `30`

### `ui.footer`

```ts
footer?: {
  left?: Array<string>;
  right?: Array<string>;
};
```

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `ui.footer.left` | `Array<string>` | `["spinner vim zaly","status","scroll","tasks","cwd branch","context","usage","*"]` |  |
| `ui.footer.right` | `Array<string>` | `["model reasoning"]` |  |

### `ui.header`

```ts
header?: Array<string>;
```

**Default:** `["logo welcome","*"]`

## `skills`

```ts
skills?: {
  enabled?: boolean;
  actions?: boolean;
  actionPrefix?: string;
};
```

### `skills.enabled`

```ts
enabled?: boolean;
```

Allow skills to be used by the agent. Defaults to true.

**Default:** `true`

### `skills.actions`

```ts
actions?: boolean;
```

Show skill actions. Defaults to true.

**Default:** `true`

### `skills.actionPrefix`

```ts
actionPrefix?: string;
```

Prefix for command actions. Defaults to `skill:`, e.g `/skill:SKILL_NAME`

**Default:** `"skill:"`

## `commands`

```ts
commands?: {
  actionPrefix?: string;
  bash?: boolean;
  expr?: boolean;
};
```

### `commands.actionPrefix`

```ts
actionPrefix?: string;
```

Prefix for command actions. Defaults to ``

**Default:** `""`

### `commands.bash`

```ts
bash?: boolean;
```

Allow bash execution in commands. Defaults to true.

**Default:** `true`

### `commands.expr`

```ts
expr?: boolean;
```

Allow js expressions in command templates. Defaults to true.

**Default:** `true`

## `compaction`

```ts
compaction?: {
  backgroundEnabled?: boolean;
  backgroundThreshold?: number;
  enabled?: boolean;
  keepTokens?: number;
  reasoning?: ReasoningEffort;
  summaryTokens?: number;
  threshold?: number;
};
```

Types: [`ReasoningEffort`](#type-reasoningeffort)

### `compaction.backgroundEnabled`

```ts
backgroundEnabled?: boolean;
```

Start automatic compaction without pausing the foreground agent.

**Default:** `true`

### `compaction.backgroundThreshold`

```ts
backgroundThreshold?: number;
```

Context ratio at which background compaction starts.

**Default:** `0.9`

### `compaction.enabled`

```ts
enabled?: boolean;
```

Enable automatic compaction when context is full

**Default:** `true`

### `compaction.keepTokens`

```ts
keepTokens?: number;
```

Existing messages up to this many tokens will be preserved in the context

**Default:** `20000`

### `compaction.reasoning`

```ts
reasoning?: ReasoningEffort;
```

Types: [`ReasoningEffort`](#type-reasoningeffort)

Reasoning effort for the compaction summary

**Default:** `"medium"`

### `compaction.summaryTokens`

```ts
summaryTokens?: number;
```

Maximum number of tokens to use for the generated summary

**Default:** `10000`

### `compaction.threshold`

```ts
threshold?: number;
```

Context ratio at which the agent waits for compaction before continuing.

**Default:** `0.95`

## `masking`

```ts
masking?: {
  enabled?: boolean;
  minTokens?: number;
  keepTurns?: number;
  delta?: number;
  target?: number;
};
```

### `masking.enabled`

```ts
enabled?: boolean;
```

Whether to enable masking. Defaults to true.

**Default:** `true`

### `masking.minTokens`

```ts
minTokens?: number;
```

Don't mask tool-result parts whose original content is shorter than this (estimated tokens). Skips tiny "ok"-style success messages where the stub would be larger than the original. Doesn't apply to attachments (always worth masking).

**Default:** `50`

### `masking.keepTurns`

```ts
keepTurns?: number;
```

How many turns to keep in the tail of the conversation, regardless of score. Defaults to 20.

**Default:** `40`

### `masking.delta`

```ts
delta?: number;
```

How far above the target ratio to trigger a new masking pass. Defaults to 0.25 (25%).

**Default:** `0.25`

### `masking.target`

```ts
target?: number;
```

Target ratio of used/limit tokens to reach by masking. Defaults to 0.5 (50%).

**Default:** `0.5`

## `permissions`

```ts
permissions?: {
  preset?: PermissionPresetName;
  bash?: PathRules;
  mcp?: McpRules;
  network?: PathRules;
  read?: PathRules;
  write?: PathRules;
};
```

Types: [`PermissionPresetName`](#type-permissionpresetname), [`PathRules`](#type-pathrules), [`McpRules`](#type-mcprules)

### `permissions.preset`

```ts
preset?: PermissionPresetName;
```

Types: [`PermissionPresetName`](#type-permissionpresetname)

Permissions preset to use. Defaults to "permissive".

**Default:** `"permissive"`

### `permissions.bash`

```ts
bash?: PathRules;
```

Types: [`PathRules`](#type-pathrules)

### `permissions.mcp`

```ts
mcp?: McpRules;
```

Types: [`McpRules`](#type-mcprules)

Allow or deny MCP actions by their namespace.functionName.

### `permissions.network`

```ts
network?: PathRules;
```

Types: [`PathRules`](#type-pathrules)

### `permissions.read`

```ts
read?: PathRules;
```

Types: [`PathRules`](#type-pathrules)

### `permissions.write`

```ts
write?: PathRules;
```

Types: [`PathRules`](#type-pathrules)

## `packs`

```ts
packs?: Array<string>;
```

Resource packs declared by this config.

## `resources`

```ts
resources?: Record<string, ResourceFilter>;
```

Types: [`ResourceFilter`](#type-resourcefilter)

Resource configuration for zaly.

## `bash`

```ts
bash?: {
  env?: Record<string, string>;
};
```

### `bash.env`

```ts
env?: Record<string, string>;
```

Additional environment variables to set when running bash commands.

**Default:** `{}`

## `system`

```ts
system?: {
  bash?: Array<string>;
  git?: Array<string>;
  npm?: Array<string>;
};
```

### `system.bash`

```ts
bash?: Array<string>;
```

Command used by the bash tool.

### `system.git`

```ts
git?: Array<string>;
```

Command used for git packs.

**Default:** `["git"]`

### `system.npm`

```ts
npm?: Array<string>;
```

Package manager command used for npm packs.

**Default:** runtime-dependent

## `vim`

```ts
vim?: {
  enabled?: boolean;
  extras?: boolean;
  opt?: object;
};
```

### `vim.enabled`

```ts
enabled?: boolean;
```

Whether to enable Vim keybindings across inputs. Defaults to false.

**Default:** `false`

### `vim.extras`

```ts
extras?: boolean;
```

Enable optional QOL mappings. Defaults to true.

**Default:** `true`

### `vim.opt`

```ts
opt?: {
  autoindent?: boolean;
  leader?: string;
  clipboard?: "" | "unnamedplus";
  initialmode?: "normal" | "insert";
  wrap?: boolean;
  linebreak?: boolean;
  tabwidth?: number;
  shiftwidth?: number;
  expandtab?: boolean;
  shiftround?: boolean;
  joinspaces?: boolean;
  timeoutlen?: number;
};
```

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `vim.opt.autoindent` | `boolean` | `true` | Copy leading indentation for newlines and opened lines. |
| `vim.opt.leader` | `string` | `" "` |  |
| `vim.opt.clipboard` | `"" \| "unnamedplus"` | `"unnamedplus"` | Route unqualified register operations to the internal unnamed register or +. |
| `vim.opt.initialmode` | `"normal" \| "insert"` | `"insert"` | Initial mode for newly attached views; changing this does not change existing modes. |
| `vim.opt.wrap` | `boolean` | `true` |  |
| `vim.opt.linebreak` | `boolean` | `true` | Prefer word boundaries when wrapping is enabled. |
| `vim.opt.tabwidth` | `number` | `2` |  |
| `vim.opt.shiftwidth` | `number` | `2` | Indentation columns; zero uses the target view's tab width. |
| `vim.opt.expandtab` | `boolean` | `false` |  |
| `vim.opt.shiftround` | `boolean` | `true` |  |
| `vim.opt.joinspaces` | `boolean` | `false` |  |
| `vim.opt.timeoutlen` | `number` | `300` |  |

## `mcp`

```ts
mcp?: Record<string, McpServerConfig>;
```

Types: [`McpServerConfig`](#type-mcpserverconfig)

MCP server definitions. A higher-priority config replaces the entire definition of a server with the same name.

## Shared types

### `ActionKeySpec` {#type-actionkeyspec}

```ts
type ActionKeySpec = {
  normal?: Array<string>;
  insert?: Array<string>;
  visual?: Array<string>;
  operator?: Array<string>;
  keys?: Array<string>;
};
```

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `normal` | `Array<string>` | — |  |
| `insert` | `Array<string>` | — |  |
| `visual` | `Array<string>` | — |  |
| `operator` | `Array<string>` | — |  |
| `keys` | `Array<string>` | — |  |

### `ReasoningEffort` {#type-reasoningeffort}

```ts
type ReasoningEffort = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
```

### `SearchOptions` {#type-searchoptions}

```ts
type SearchOptions = {
  provider: string;
  apiKey?: string | Record<string, string>;
};
```

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `provider` | `string` | — | Name of a registered search provider. |
| `apiKey` | `string \| Record<string, string>` | — |  |

### `Simplify<DeepPartial<StreamView>>` {#type-simplify-deeppartial-streamview--}

Simplify a type by flattening its properties.

```ts
type Simplify<DeepPartial<StreamView>> = {
  mode?: WidgetMode;
  reasoning?: StreamMode;
  tool?: Record<string, StreamMode>;
  message?: Record<string, StreamMode>;
  "session:custom"?: Record<string, StreamMode>;
  "session:state"?: Record<string, StreamMode>;
};
```

Types: [`WidgetMode`](#type-widgetmode), [`StreamMode`](#type-streammode)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `mode` | [`WidgetMode`](#type-widgetmode) | — |  |
| `reasoning` | [`StreamMode`](#type-streammode) | — |  |
| `tool` | `Record<string, StreamMode>` | — |  |
| `message` | `Record<string, StreamMode>` | — |  |
| `session:custom` | `Record<string, StreamMode>` | — |  |
| `session:state` | `Record<string, StreamMode>` | — |  |

### `WidgetMode` {#type-widgetmode}

```ts
type WidgetMode = "compact" | "preview" | "full";
```

### `StreamMode` {#type-streammode}

```ts
type StreamMode = WidgetMode | "hidden";
```

Types: [`WidgetMode`](#type-widgetmode)

### `ShikiSelection` {#type-shikiselection}

```ts
type ShikiSelection = "auto" | ShikiTheme;
```

Types: [`ShikiTheme`](#type-shikitheme)

### `ShikiTheme` {#type-shikitheme}

```ts
type ShikiTheme = "andromeeda" | "aurora-x" | "ayu-dark" | "ayu-light" | "ayu-mirage" | "catppuccin-frappe" | "catppuccin-latte" | "catppuccin-macchiato" | "catppuccin-mocha" | "dark-plus" | "dracula" | "dracula-soft" | "everforest-dark" | "everforest-light" | "github-dark" | "github-dark-default" | "github-dark-dimmed" | "github-dark-high-contrast" | "github-light" | "github-light-default" | "github-light-high-contrast" | "gruvbox-dark-hard" | "gruvbox-dark-medium" | "gruvbox-dark-soft" | "gruvbox-light-hard" | "gruvbox-light-medium" | "gruvbox-light-soft" | "horizon" | "horizon-bright" | "houston" | "kanagawa-dragon" | "kanagawa-lotus" | "kanagawa-wave" | "laserwave" | "light-plus" | "material-theme" | "material-theme-darker" | "material-theme-lighter" | "material-theme-ocean" | "material-theme-palenight" | "min-dark" | "min-light" | "monokai" | "night-owl" | "night-owl-light" | "nord" | "one-dark-pro" | "one-light" | "plastic" | "poimandres" | "red" | "rose-pine" | "rose-pine-dawn" | "rose-pine-moon" | "slack-dark" | "slack-ochin" | "snazzy-light" | "solarized-dark" | "solarized-light" | "synthwave-84" | "tokyo-night" | "vesper" | "vitesse-black" | "vitesse-dark" | "vitesse-light";
```

### `PermissionPresetName` {#type-permissionpresetname}

```ts
type PermissionPresetName = "readonly" | "permissive" | "yolo";
```

### `PathRules` {#type-pathrules}

```ts
type PathRules = {
  allow?: Array<string>;
  deny?: Array<string>;
};
```

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `allow` | `Array<string>` | — |  |
| `deny` | `Array<string>` | — |  |

### `McpRules` {#type-mcprules}

```ts
type McpRules = {
  tools?: PathRules;
};
```

Types: [`PathRules`](#type-pathrules)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `tools` | [`PathRules`](#type-pathrules) | — |  |

### `ResourceFilter` {#type-resourcefilter}

```ts
type ResourceFilter = {
  enabled?: boolean;
  plugins?: ResourceRules;
  skills?: ResourceRules;
  commands?: ResourceRules;
  themes?: ResourceRules;
  mcp?: object;
};
```

Types: [`ResourceRules`](#type-resourcerules)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `enabled` | `boolean` | — | Whether the pack is active. User packs default on; project packs default off. |
| `plugins` | [`ResourceRules`](#type-resourcerules) | — | Ordered globs: last matching rule wins; a leading ! excludes. |
| `skills` | [`ResourceRules`](#type-resourcerules) | — | Ordered globs: last matching rule wins; a leading ! excludes. |
| `commands` | [`ResourceRules`](#type-resourcerules) | — | Ordered globs: last matching rule wins; a leading ! excludes. |
| `themes` | [`ResourceRules`](#type-resourcerules) | — | Ordered globs: last matching rule wins; a leading ! excludes. |
| `mcp` | `{   servers?: ResourceRules;   tools?: ResourceRules; }` | — |  |

### `ResourceRules` {#type-resourcerules}

Ordered globs: last matching rule wins; a leading ! excludes.

```ts
type ResourceRules = Array<string>;
```

### `McpServerConfig` {#type-mcpserverconfig}

```ts
type McpServerConfig = {
  type: "stdio";
  command: string;
  args?: Array<string>;
  env?: Record<string, string>;
  description?: string;
} | {
  type: "http";
  url: string;
  headers?: Record<string, string>;
  description?: string;
};
```

## Permission presets

### readonly

Allow reads except protected credentials. Ask before writes and unapproved network access.

```json
{}
```

### permissive

Allow reads except protected credentials and allow writes to the workspace, temporary directories, and common cache/state directories. Ask before other writes and unapproved network access.

```json
{
  "write": {
    "allow": [
      ".",
      "~/.bun/install/cache",
      "~/.cache",
      "~/.cargo/registry",
      "~/.cargo/git",
      "~/go/pkg/mod",
      "~/.gradle/caches",
      "~/.gradle/wrapper/dists",
      "~/.ivy2/cache",
      "~/.m2/repository",
      "~/.npm",
      "~/.nuget/packages",
      "~/.local/share/pnpm/store",
      "~/.bundle/cache",
      "~/.gem/specs",
      "~/.local/state",
      "/tmp",
      "~/.yarn/berry/cache"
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
  "write": {
    "allow": [
      "*"
    ]
  }
}
```
<!-- settings:end -->
