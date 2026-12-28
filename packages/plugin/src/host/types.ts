import type { Agent, PromptCollection, ToolCollection } from "@zaly/agent"
import type { Session } from "@zaly/agent/session"
import type { ModelCollection } from "@zaly/ai"
import type { McpRegistration } from "@zaly/ai/mcp"
import type { ConfigManager } from "@zaly/config"
import type { Emitter, MaybePromise } from "@zaly/shared"
import type { LogApi, Logger } from "@zaly/shared/logger"
import type { Renderer } from "@zaly/tui/renderer"
import type { Dialog } from "@zaly/tui/services/dialog"
import type { NotifHandle, NotifProps } from "@zaly/tui/services/notifier"
import type { Picker } from "@zaly/tui/services/picker"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { Vim } from "@zaly/tui/vim"
import type { TextContent } from "@zaly/tui/widgets/text"
import type { AppState, StreamWidget } from "../types.ts"
import type { WidgetCollection } from "../widgets.ts"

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
  notify: (msg: TextContent, opts?: NotifProps) => NotifHandle | void
  dialog?: Dialog
  tools: ToolCollection
  model: ModelCollection
  prompts: PromptCollection
  themes: ThemeCollection
  widgets: WidgetCollection
  append: (w: StreamWidget) => MaybePromise
  state?: AppState
  registerMcpServer: (reg: McpRegistration) => () => void
  vim?: Vim
}

export type PluginHostEvents = {
  agent: { agent: Agent }
  "session:ready": { signal: AbortSignal } & (
    | { trigger: "startup"; action: "new" | "resume" }
    | { trigger: "reload"; action?: never }
  )
}
