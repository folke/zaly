import type {
  Agent,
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
import type { ConfigManager } from "@zaly/config"
import type { Emitter } from "@zaly/shared"
import type { LogApi, Logger } from "@zaly/shared/logger"
import type { AnyStyle, Reactive, Renderer } from "@zaly/tui"
import type { NotifProps } from "@zaly/tui/services/notifier"
import type { Picker } from "@zaly/tui/services/picker"
import type { Prompt } from "@zaly/tui/services/prompt"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { Overlay } from "@zaly/tui/widgets/overlay"
import type { Props, WidgetFactory } from "@zaly/tui/widgets/widget"
import type { WidgetCollection } from "./widgets.ts"

/** Internal host capabilities used to implement PluginApi.
 *  Never exposed directly to plugin code.
 */
export type PluginHost = {
  agent?: Agent
  config: ConfigManager
  events: Emitter<PluginHostEvents>
  /** Owns candidate cleanup, cancellable activation/checkout, and replay. */
  switchSession: (session: Session, opts?: { head?: string }) => Promise<boolean>
  logger: Logger
  log: LogApi
  renderer?: Renderer
  pick: Picker["pick"]
  notify: (msg: Reactive<string>, opts?: NotifProps) => Overlay | void
  input: Prompt["input"]
  confirm: Prompt["confirm"]
  tools: ToolCollection
  model: ModelCollection
  prompts: PromptCollection
  themes: ThemeCollection
  widgets: WidgetCollection
}

export type PluginHostEvents = {
  agent: { agent: Agent }
}

type BaseWidget<T extends string, P extends Props> = {
  kind: string
  type: T
  desc?: string
} & WidgetFactory<P>

export type StreamWidget<T extends string = string, P extends Props = any> = BaseWidget<T, P> & {
  bubble?: BubbleStyle | ((props: P) => BubbleStyle | undefined)
}

export type BubbleStyle =
  | "assistant"
  | "default"
  | "user"
  | "info"
  | "error"
  | "success"
  | "warn"
  | {
      icon?: string
      color?: AnyStyle
      highlight?: boolean
    }

export type CustomWidgets =
  | StreamWidget<"message", { readonly message: Message }>
  | StreamWidget<"session:custom", { readonly node: SessionNode<"custom"> }>
  | StreamWidget<"session:state", { readonly node: SessionNode<"state"> }>
  | BaseWidget<"tool", { toolCallPart: ToolCallPart; toolResult: ToolResult }>
  | BaseWidget<"footer", FooterProps>

export type CustomWidgetType = CustomWidgets["type"]

export type CustomWidget<T extends CustomWidgetType = CustomWidgetType> = Extract<
  CustomWidgets,
  { type: T }
>

export type FooterProps = {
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
