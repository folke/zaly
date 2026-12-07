import type { AgentStatus, TaskInfo, TokenUsage } from "@zaly/agent"
import type { Model, ReasoningEffort } from "@zaly/ai"

export type AgentState = {
  cwd: string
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
}
