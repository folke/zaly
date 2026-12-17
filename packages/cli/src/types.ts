import type { Agent, PermissionPresetName, PromptCollection, ToolCollection } from "@zaly/agent"
import type { Session } from "@zaly/agent/session"
import type { AuthManager, ModelCollection, ReasoningEffort } from "@zaly/ai"
import type { McpManager } from "@zaly/ai/mcp"
import type { Plugin } from "@zaly/plugin/host"
import type { Simplify } from "@zaly/shared"
import type { ThemeCollection } from "@zaly/tui/themes"
import type { CamelCase } from "scule"
import type { mainCommand } from "./cli.ts"
import type { CliReporter } from "./core/reporter.ts"

export type CliEvents = {
  exit: { code: number }
  plugins: { plugins: Plugin[] }
  "mcp-change": Record<never, never>
  agent: { agent: Agent }
}

export type CliArgs = CmdArgs<typeof mainCommand>
export type CliArgsRaw = CmdRawArgs<typeof mainCommand>

export type Flags = Simplify<
  Partial<Omit<CliArgs, "tools">> & {
    tools?: string[]
  }
>

export type CliSlots = {
  themes: ThemeCollection
  console: CliReporter
  session: Session
  dotenv: string[]
  mcp: McpManager
  tools: ToolCollection
  models: ModelCollection
  prompts: PromptCollection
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

export const VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "dev"
