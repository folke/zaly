import type {
  AgentContext,
  AgentStatus,
  PromptCollection,
  TaskInfo,
  TokenUsage,
  ToolCollection,
} from "@zaly/agent"
import type { Session, SessionNode } from "@zaly/agent/session"
import type {
  Message,
  Model,
  ModelCollection,
  ReasoningEffort,
  ToolCallPart,
  ToolResult,
} from "@zaly/ai"
import type { ConfigManager, ResolvedConfig } from "@zaly/config"
import type { LogApi, Logger } from "@zaly/shared/logger"
import type { Renderer } from "@zaly/tui"
import type { Notifier } from "@zaly/tui/services/notifier"
import type { Picker } from "@zaly/tui/services/picker"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { Props, WidgetFactory } from "@zaly/tui/widgets/widget"
import type { WidgetCollection } from "./widgets.ts"

/** Internal host capabilities used to implement PluginApi.
 *  Never exposed directly to plugin code.
 */
export type PluginHost = {
  config: ConfigManager
  /** Owns candidate cleanup, cancellable activation/checkout, and replay. */
  switchSession: (session: Session, opts?: { head?: string }) => Promise<boolean>
  ctx: AgentContext
  logger: Logger
  log: LogApi
  renderer: Renderer
  pick: Picker["pick"]
  notify: Notifier["notify"]
  prompt: (msg: string) => Promise<string | undefined>
  tools: ToolCollection
  model: ModelCollection
  prompts: PromptCollection
  themes: ThemeCollection
  widgets: WidgetCollection
}

type BaseWidget<T extends string, P extends Props> = { kind: string; type: T } & WidgetFactory<P>

export type CustomWidgets =
  | BaseWidget<"message", { message: Message }>
  | BaseWidget<"tool", { toolCallPart: ToolCallPart; toolResult: ToolResult }>
  | BaseWidget<"footer", FooterProps>
  | BaseWidget<"session:custom", { sessionNode: SessionNode<"custom"> }>
  | BaseWidget<"session:state", { sessionNode: SessionNode<"state"> }>

export type CustomWidgetType = CustomWidgets["type"]

export type CustomWidget<T extends CustomWidgetType = CustomWidgetType> = Extract<
  CustomWidgets,
  { type: T }
>

export type FooterProps = {
  config: ResolvedConfig
  cwd: string
  gitBranch?: string
  /** Whether the agent is currently processing a request. */
  busy: boolean
  /** True if the agent is busy, or the app is doing something like OAuth login. */
  loading: boolean
  /** The currently active model. */
  model?: Model
  /** The current status of the agent and app */
  status: AgentStatus | "error" | "loading" | "ready"
  /** Snapshot of active tasks, including pending work. */
  tasks?: readonly TaskInfo[]
  /** The current token usage statistics. */
  usage?: TokenUsage
  /** The current reasoning effort. */
  reasoning?: ReasoningEffort
  /** The current scroll position of the render stream */
  scroll: { offset: number; total: number; below: number }
}
