import type { McpRules, PathRules, PermissionPresetName, SearchOptions } from "@zaly/agent"
import type { ReasoningEffort } from "@zaly/ai"
import type { McpServerConfig } from "@zaly/ai/mcp"
import type { DeepPartial, Simplify } from "@zaly/shared"
import type { JsonObject } from "@zaly/shared/json"
import type { ActionKeySpec, KeyPatterns } from "@zaly/tui"
import type { ShikiSelection } from "@zaly/tui/shiki"
import type { VimOpt } from "@zaly/tui/vim"
import type { InputHistoryEntry, InputAttachment, InputCustom } from "@zaly/tui/widgets/input"

/** Ordered globs: last matching rule wins; a leading ! excludes. */
export type ResourceRules = string[]

export type ResourceFilter = {
  /** Whether the pack is active. User packs default on; project packs default off. */
  enabled?: boolean
  plugins?: ResourceRules
  skills?: ResourceRules
  commands?: ResourceRules
  themes?: ResourceRules
  mcp?: {
    /** Match configured server IDs, independently of tool selection. */
    servers?: ResourceRules
    /** Match callable namespace.functionName actions, as in MCP permissions. */
    tools?: ResourceRules
  }
}

export type WidgetMode = "compact" | "preview" | "full"
export type StreamMode = WidgetMode | "hidden"

export type StreamView = {
  mode?: WidgetMode
  reasoning?: StreamMode
  tool?: Record<string, StreamMode>
  message?: Record<string, StreamMode>
  "session:custom"?: Record<string, StreamMode>
  "session:state"?: Record<string, StreamMode>
}

export type FooterConfig = {
  left: string[]
  right: string[]
}

export type ResolvedConfig = {
  /** Whether to trust the project config. Defaults to "ask". */
  trust?: "always" | "never" | "ask"
  /** External editor command for Ctrl+G. Set in user config; defaults to $EDITOR, then $VISUAL. */
  editor?: string
  /** Default model to use for the agent. */
  model?: string
  /** Default reasoning effort. */
  reasoning: ReasoningEffort
  tools: string[]
  /** Backend configuration for the web search tool. */
  search?: SearchOptions
  /** MCP server definitions. A higher-priority config replaces the entire definition of a server with the same name. */
  mcp?: Record<string, McpServerConfig>
  ui: {
    /** Terminal display mode. Scrollback preserves terminal history/search; fullscreen uses an alternate screen with a fixed footer. */
    renderer: "scrollback" | "fullscreen"
    /** Stream widget views */
    views: Partial<Record<string, StreamView>>
    /** Order of views cycled with Ctrl+o. The first view is the default */
    viewCycle: string[]
    copyOnSelect: boolean
    /** Render images, if supported by the terminal */
    images: boolean
    /** Maximum number of visible rows in selection lists, like pickers and autocomplete. */
    listHeight: number
    /** Theme name or path to custom theme file */
    theme: string
    /** Syntax highlighting: auto uses the theme's Shiki counterpart or generates from its syntax slots; a bundled name overrides it. */
    shiki: ShikiSelection
    /** What messages to show in the session tree. Defaults to assistant, reasoning, and tools. */
    sessionTree: ("assistant" | "reasoning" | "tools" | "system")[]
    /** Make the background transparent. Defaults to false. */
    transparent: boolean
    /** Maximum number of visible rows in the session tree. */
    treeHeight: number
    footer: {
      left: string[]
      right: string[]
    }
    header: string[]
  }
  skills: {
    /** Allow skills to be used by the agent. Defaults to true. */
    enabled: boolean
    /** Show skill actions. Defaults to true. */
    actions?: boolean
    /** Prefix for command actions. Defaults to `skill:`, e.g `/skill:SKILL_NAME` */
    actionPrefix?: string
  }
  /** Template commands. */
  commands: {
    /** Prefix for command actions. Defaults to `` */
    actionPrefix?: string
    /** Allow bash execution in commands. Defaults to true. */
    bash?: boolean
    /** Allow js expressions in command templates. Defaults to true. */
    expr?: boolean
  }
  compaction: {
    /** Start automatic compaction without pausing the foreground agent. */
    backgroundEnabled: boolean
    /** Context ratio at which background compaction starts. */
    backgroundThreshold: number
    /** Enable automatic compaction when context is full */
    enabled: boolean
    /** Existing messages up to this many tokens will be preserved in the context */
    keepTokens: number
    /** Reasoning effort for the compaction summary */
    reasoning: ReasoningEffort
    /** Maximum number of tokens to use for the generated summary */
    summaryTokens: number
    /** Context ratio at which the agent waits for compaction before continuing. */
    threshold: number
  }
  masking: {
    /** Whether to enable masking. Defaults to true. */
    enabled: boolean
    /** Don't mask tool-result parts whose original content is shorter
     *  than this (estimated tokens). Skips tiny "ok"-style success
     *  messages where the stub would be larger than the original.
     *  Doesn't apply to attachments (always worth masking). */
    minTokens: number
    /** How many turns to keep in the tail of the conversation, regardless
     *  of score. Defaults to 20. */
    keepTurns: number
    /** How far above the target ratio to trigger a new masking pass.
     *  Defaults to 0.25 (25%). */
    delta: number
    /** Target ratio of used/limit tokens to reach by masking. Defaults to 0.5 (50%). */
    target: number
  }
  permissions: {
    /** Permissions preset to use. Defaults to "permissive". */
    preset: PermissionPresetName
    bash?: PathRules
    /** Allow or deny MCP actions by their namespace.functionName. */
    mcp?: McpRules
    network?: PathRules
    read?: PathRules
    write?: PathRules
  }
  /** Resource packs declared by this config. */
  packs?: string[]
  keymap?: Record<string, KeyPatterns | ActionKeySpec>
  /** Resource configuration for zaly. */
  resources?: Record<string, ResourceFilter>
  bash: {
    /** Additional environment variables to set when running bash commands. */
    env?: Record<string, string>
  }
  /** System integrations and external commands used by zaly. */
  system: {
    /** Command used by the bash tool. */
    bash?: string[]
    /** Command used for git packs. */
    git: string[]
    /** Package manager command used for npm packs. */
    npm: string[]
  }
  vim: {
    /** Whether to enable Vim keybindings across inputs. Defaults to false. */
    enabled: boolean
    /** Enable optional QOL mappings. Defaults to true. */
    extras: boolean
    /** Live Vim editing options, shared across inputs. */
    opt: VimOpt
  }
}

export type Config = Simplify<
  DeepPartial<Omit<ResolvedConfig, "mcp">> & Pick<ResolvedConfig, "mcp">
>

export type ConfigInput = Omit<Config, "keymap"> & {
  keymap?: Record<string, string | string[] | ActionKeySpec>
}

export type ConfigScope = "user" | "project"

export type State = {
  /** Cached update checks, keyed by "zaly" or an installed pack directory. */
  updates?: Record<string, { since: number; available?: boolean; version?: string }>
  lastModel?: string
  inputHistory?: InputHistoryEntry<InputCustom | (InputAttachment & { data?: never })>[]
  custom?: Record<string, JsonObject>
}
