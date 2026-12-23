import type { AgentStatus, TaskInfo, TokenUsage } from "@zaly/agent"
import type { SessionNode } from "@zaly/agent/session"
import type {
  Message,
  MetaOf,
  Model,
  ParamsOf,
  ReasoningEffort,
  ResultOf,
  Role,
  Tool,
  ToolResult,
} from "@zaly/ai"
import type { StreamMode, StreamView } from "@zaly/config"
import type { AnyStyle } from "@zaly/tui"
import type { VimState } from "@zaly/tui/vim"
import type { Props, WidgetFactory } from "@zaly/tui/widgets/widget"

export type { StreamMode, StreamView, WidgetMode } from "@zaly/config"

export type BubbleProp<P extends Props> = BubbleStyle | ((props: P) => BubbleStyle | undefined)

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

export type StreamWidget<P extends Props = {}> = WidgetFactory<P> & {
  bubble?: BubbleStyle | false
}

export type ToolResultSnapshot<T extends Tool = Tool> = Readonly<
  Omit<ToolResult, "meta" | "result"> & {
    meta?: MetaOf<T>
    result?: ResultOf<T>["result"]
  }
>

export type ToolProps<T extends Tool = Tool> = {
  readonly name: T["name"]
  readonly cwd: string
  readonly desc: string
  readonly pending: boolean
  readonly result?: ToolResultSnapshot<T>
  readonly params: Readonly<Partial<ParamsOf<T>>>
  readonly mode: StreamMode
}
export type ToolWidget<T extends Tool = Tool> = {
  type: "tool"
  kind: T["name"] | RegExp | ((props: { kind: T["name"] }) => boolean)
  priority?: number
  desc?: string
  call?: WidgetFactory<ToolProps<T>>
  result?: WidgetFactory<ToolProps<T>>
  bubble?: BubbleProp<ToolProps<T>>
  /** Whether the tool widget renders the call's description (it it has one) below the header. Defaults to true. */
  showDescription?: boolean
}

export type SessionNodeProps<
  T extends "state" | "custom",
  Data extends object = Record<string, unknown>,
> = {
  readonly node: Omit<SessionNode<T>, "data"> & { readonly data: Readonly<Partial<Data>> }
  readonly mode: StreamMode
}
export type SessionNodeWidget<
  T extends "state" | "custom",
  Data extends object = Record<string, unknown>,
> = {
  type: `session:${T}`
  kind: string | RegExp | ((props: SessionNodeProps<T>) => boolean)
  priority?: number
  desc?: string
  bubble?: BubbleProp<SessionNodeProps<T, Data>>
} & WidgetFactory<SessionNodeProps<T, Data>>

export type MessageProps<T extends Role = Role> = {
  readonly message: Message<T>
  readonly mode: StreamMode
}
export type MessageWidget<T extends Role = Role> = {
  type: "message"
  kind: string | RegExp | ((props: { role: T; kind: string }) => boolean)
  priority?: number
  desc?: string
  bubble?: BubbleProp<MessageProps<T>>
} & WidgetFactory<MessageProps<T>>

export type AppStartup = {
  /** ms since process start, set when each milestone is reached */
  ready: {
    ui?: number // UI rendered and ready for input
    plugins?: number // all plugins loaded
    session?: number // session loaded
    agent?: number // agent loaded
    replay?: number // replayed session messages and nodes
  }
  plugins?: { count: number; ms: number } // time spent loading plugins (a duration)
}

export type AgentState = {
  /** The current working directory of the agent. */
  cwd: string
  /** Whether the agent is currently processing a request. */
  busy: boolean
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
}

export type AppState = AgentState & {
  /** The active stream view name. */
  view: string
  /** The available stream views. */
  views: Partial<Record<string, StreamView>>
  /** The current git branch, if any. */
  gitBranch?: string
  /** True if the agent is busy, or the app is doing something like OAuth login. */
  working: boolean
  /** The current scroll position of the render stream */
  scroll: { offset: number; total: number; below: number }
  /** Startup milestones and timestamps for each milestone. */
  startup: AppStartup
  vim?: VimState
}

export type LayoutWidget<T extends string = string> = {
  type: T
  kind: string
  priority?: number
  desc?: string
} & WidgetFactory<AppState>

export type FooterWidget = LayoutWidget<"footer">
export type HeaderWidget = LayoutWidget<"header">

export type UiSlot = "ui:above" | "ui:below" | "footer:above" | "footer:below"
export type UiWidget = {
  type: "ui"
  kind: UiSlot
  priority?: number
  desc?: string
} & WidgetFactory

export type CustomWidgets =
  | MessageWidget
  | SessionNodeWidget<"custom">
  | SessionNodeWidget<"state">
  | ToolWidget
  | FooterWidget
  | HeaderWidget
  | UiWidget

export type CustomWidgetType = CustomWidgets["type"]

export type CustomWidget<T extends CustomWidgetType = CustomWidgetType> = Extract<
  CustomWidgets,
  { type: T }
>

type KindFilterProps<K> = K extends (props: infer P) => boolean ? P : never

export type WidgetKindProps<T extends CustomWidgetType> = T extends CustomWidgetType
  ? KindFilterProps<CustomWidget<T>["kind"]> extends infer P
    ? [P] extends [never]
      ? { kind: string }
      : { kind: string } & P
    : never
  : never
