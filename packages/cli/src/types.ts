import type {
  AgentStatus,
  PermissionPresetName,
  PromptCollection,
  TaskInfo,
  TokenUsage,
  ToolCollection,
} from "@zaly/agent"
import type { Session } from "@zaly/agent/session"
import type { AuthManager, Model, ModelCollection, ReasoningEffort } from "@zaly/ai"
import type { ConfigManager, FooterConfig } from "@zaly/config"
import type { WidgetCollection } from "@zaly/plugin/widgets"
import type { Simplify } from "@zaly/shared"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { CamelCase } from "scule"
import type { mainCommand } from "./cli.ts"
import type { CliReporter } from "./core/reporter.ts"

export type CliEvents = {
  config: { config: ConfigManager }
  exit: { code: number }
}

export type CliArgs = CmdArgs<typeof mainCommand>
export type CliArgsRaw = CmdRawArgs<typeof mainCommand>

export type Flags = Simplify<
  Partial<Omit<CliArgs, "tools">> & {
    tools?: string[]
  }
>

export type AppState = {
  footer: FooterConfig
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

export type CliSlots = {
  themes: ThemeCollection
  console: CliReporter
  session: Session
  dotenv: string[]
  tools: ToolCollection
  models: ModelCollection
  prompts: PromptCollection
  widgets: WidgetCollection
  auth: AuthManager
}

export type CmdRawArgs<C> = C extends (...args: any) => { setup?: (ctx: infer Ctx) => any }
  ? Ctx extends { args: infer A }
    ? A
    : never
  : never

export type CmdArgs<C> = {
  [
    K in keyof CmdRawArgs<C> as string extends K
      ? never // drop index signature
      : K extends `no-${infer Rest}`
        ? Rest extends ""
          ? never
          : CamelCase<Rest & string> // drop `no-` prefix
        : K extends "_"
          ? K // keep positional bucket as-is
          : K extends `${string}${infer Rest}` // drop single-char keys (aliases)
            ? Rest extends ""
              ? never
              : CamelCase<K & string>
            : never
  ]: CmdRawArgs<C>[K]
}

export const REASONING_EFFORTS: ReasoningEffort[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

export const PERMISSION_PRESETS: PermissionPresetName[] = [
  "strict",
  "readonly",
  "permissive",
  "yolo",
]
