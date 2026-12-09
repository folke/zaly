import type { AgentStatus, TaskInfo, TokenUsage } from "@zaly/agent"
import type { SessionNode } from "@zaly/agent/session"
import type { Message, Model, ReasoningEffort, ToolCallPart, ToolResult } from "@zaly/ai"
import type { AnyStyle } from "@zaly/tui"
import type { Props, WidgetFactory } from "@zaly/tui/widgets/widget"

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
